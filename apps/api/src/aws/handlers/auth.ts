import { auth } from "../../functions/auth";
import { createHandler } from "../../lib/http";
import { createCognitoAuth } from "../auth-cognito";
import { env, once } from "../env";

export const handler = createHandler(auth, once(async () => ({ auth: createCognitoAuth({ poolId: env("USER_POOL_ID"), clientId: env("USER_POOL_CLIENT_ID") }) })));
