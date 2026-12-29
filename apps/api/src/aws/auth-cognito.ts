import {
  AdminAddUserToGroupCommand, AdminCreateUserCommand, AdminInitiateAuthCommand, AdminRespondToAuthChallengeCommand, CognitoIdentityProviderClient, type AuthenticationResultType,
} from "@aws-sdk/client-cognito-identity-provider";
import { decodeJwt } from "jose";
import type { AuthProvider } from "../ports";
import { HttpError, userFromClaims } from "../lib/http";

const named = (e: unknown, ...names: string[]) => names.includes((e as Error)?.name);

/** Email codes from Cognito, with no passwords. The role group is given only after the code proved that the email is theirs. */
export function createCognitoAuth({ poolId, clientId, client = new CognitoIdentityProviderClient({}) }: { poolId: string; clientId: string; client?: Pick<CognitoIdentityProviderClient, "send"> }): AuthProvider {
  const pool = { UserPoolId: poolId, ClientId: clientId };
  const askForCode = async (email: string) => {
    let r = await client.send(new AdminInitiateAuthCommand({ ...pool, AuthFlow: "USER_AUTH", AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: "EMAIL_OTP" } }));
    if (r.ChallengeName === "SELECT_CHALLENGE") r = await client.send(new AdminRespondToAuthChallengeCommand({ ...pool, ChallengeName: "SELECT_CHALLENGE", ChallengeResponses: { USERNAME: email, ANSWER: "EMAIL_OTP" }, Session: r.Session }));
    if (r.ChallengeName !== "EMAIL_OTP" || !r.Session) throw new Error(`Cognito did not offer an email code: ${r.ChallengeName}`);
    return { session: r.Session };
  };
  const read = (r: AuthenticationResultType | undefined) => {
    if (!r?.IdToken) throw new Error("Cognito sent no token");
    const claims = decodeJwt(r.IdToken); // Straight from Cognito over TLS. API Gateway checks the signature on every later request.
    return { token: r.IdToken, expiresAt: new Date(claims.exp! * 1000).toISOString(), me: userFromClaims(claims) };
  };
  return {
    async start({ email }) {
      try {
        return await askForCode(email);
      } catch (e) {
        if (!named(e, "UserNotFoundException")) {
          if (named(e, "TooManyRequestsException", "LimitExceededException")) throw new HttpError(429, "too_many", "Too many codes were sent. Wait a few minutes");
          throw e;
        }
      }
      try {
        await client.send(new AdminCreateUserCommand({ UserPoolId: poolId, Username: email, MessageAction: "SUPPRESS", UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }] }));
      } catch (e) {
        if (!named(e, "UsernameExistsException")) throw e; // Two quick clicks. The first one made the account.
      }
      return askForCode(email);
    },
    async verify({ email, code, session, role }) {
      let result: AuthenticationResultType | undefined;
      try {
        const r = await client.send(new AdminRespondToAuthChallengeCommand({ ...pool, ChallengeName: "EMAIL_OTP", ChallengeResponses: { USERNAME: email, EMAIL_OTP_CODE: code }, Session: session }));
        result = r.AuthenticationResult;
        if (!result) throw new HttpError(401, "bad_code", "That code is wrong or too old. Ask for a new one");
      } catch (e) {
        if (named(e, "CodeMismatchException", "ExpiredCodeException", "NotAuthorizedException", "UserNotFoundException", "InvalidParameterException")) throw new HttpError(401, "bad_code", "That code is wrong or too old. Ask for a new one");
        throw e;
      }
      let login = read(result);
      if (!login.me) {
        // First login. The new group is only inside a new token, so the token is refreshed once.
        await client.send(new AdminAddUserToGroupCommand({ UserPoolId: poolId, Username: email, GroupName: role }));
        const again = await client.send(new AdminInitiateAuthCommand({ ...pool, AuthFlow: "REFRESH_TOKEN_AUTH", AuthParameters: { REFRESH_TOKEN: result.RefreshToken! } }));
        login = read(again.AuthenticationResult);
      }
      if (!login.me) throw new Error("The token has no role after the group was added");
      return { token: login.token, expiresAt: login.expiresAt, me: login.me };
    },
  };
}
