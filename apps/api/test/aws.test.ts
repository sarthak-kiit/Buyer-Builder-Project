import { S3Client } from "@aws-sdk/client-s3";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBedrockAssistant } from "../src/aws/assistant-bedrock";
import { createCognitoAuth } from "../src/aws/auth-cognito";
import { setUpDatabase } from "../src/aws/database-setup";
import { createS3Files } from "../src/aws/files-s3";
import { createPgDb } from "../src/lib/db-pg";
import { MIGRATIONS } from "../src/local/app";
import type { Db } from "../src/ports";
import { realPostgres, type RealPostgres } from "./postgres";

const awsError = (name: string) => Object.assign(new Error(name), { name });

describe("Cognito login", () => {
  /** Remembers users and groups, like a very small Cognito. */
  function fakeCognito() {
    const users = new Map<string, string[]>();
    const calls: string[] = [];
    const token = async (email: string) => ({ IdToken: await new SignJWT({ email, ...(users.get(email)!.length ? { "cognito:groups": users.get(email) } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject("11111111-1111-4111-8111-111111111111").setExpirationTime("1h").sign(new Uint8Array(32)), RefreshToken: email });
    const send = async (command: any): Promise<any> => {
      const { constructor: { name }, input: i } = command;
      calls.push(`${name}${i.AuthFlow ? `:${i.AuthFlow}` : ""}`);
      if (name === "AdminCreateUserCommand") { users.set(i.Username, []); return {}; }
      if (name === "AdminAddUserToGroupCommand") { users.get(i.Username)!.push(i.GroupName); return {}; }
      if (i.AuthFlow === "REFRESH_TOKEN_AUTH") return { AuthenticationResult: await token(i.AuthParameters.REFRESH_TOKEN) };
      if (name === "AdminInitiateAuthCommand") { if (!users.has(i.AuthParameters.USERNAME)) throw awsError("UserNotFoundException"); return { ChallengeName: "EMAIL_OTP", Session: "s" }; }
      if (i.ChallengeResponses.EMAIL_OTP_CODE !== "123456") throw awsError("CodeMismatchException");
      return { AuthenticationResult: await token(i.ChallengeResponses.USERNAME) };
    };
    return { users, calls, auth: createCognitoAuth({ poolId: "p", clientId: "c", client: { send } as never }) };
  }
  const who = { email: "a@b.example", role: "builder" as const };
  it("gives the role only after the right code, and only on the first login", async () => {
    const { users, calls, auth } = fakeCognito();
    const { session } = await auth.start(who);
    expect(users.get(who.email)).toEqual([]);
    await expect(auth.verify({ ...who, session, code: "000000" })).rejects.toMatchObject({ status: 401, code: "bad_code" });
    expect(users.get(who.email)).toEqual([]);
    expect((await auth.verify({ ...who, session, code: "123456" })).me).toMatchObject({ role: "builder", email: who.email });
    calls.length = 0;
    expect((await auth.verify({ ...who, role: "buyer", session, code: "123456" })).me.role).toBe("builder");
    expect(calls).toEqual(["AdminRespondToAuthChallengeCommand"]);
  });
});

describe("Bedrock helper", () => {
  const answer = (input: unknown) => createBedrockAssistant("some-model", { send: async () => ({ output: { message: { content: [{ toolUse: { input } }] } } }) } as never).understand("q");
  it("accepts only filters that fit, and falls back to null otherwise", async () => {
    expect(await answer({ bhk: [2], maxPrice: 5_000_000 })).toEqual({ bhk: [2], maxPrice: 5_000_000 });
    expect(await answer({ localities: ["Mars"] })).toBeNull();
    expect(await answer(undefined)).toBeNull();
    expect(await createBedrockAssistant("m", { send: async () => { throw new Error("slow"); } } as never).understand("q")).toBeNull();
    expect(await createBedrockAssistant(undefined).understand("q")).toBeNull();
  });
});

it("an S3 upload form fixes the key, the type and the size", async () => {
  const files = createS3Files("bucket", new S3Client({ region: "ap-south-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } }));
  const { fields } = await files.uploadForm("flats/a/b.png", "image/png", 1000);
  const policy = JSON.parse(Buffer.from(fields.Policy!, "base64").toString());
  expect(policy.conditions).toEqual(expect.arrayContaining([["content-length-range", 1, 1000], ["eq", "$Content-Type", "image/png"], { key: "flats/a/b.png" }, { bucket: "bucket" }]));
  expect(Date.parse(policy.expiration) - Date.now()).toBeLessThanOrEqual(301_000);
  expect(await files.link("flats/a/b.png")).toMatch(/X-Amz-Expires=3600/);
});

describe("database login of the website", () => {
  let pg: RealPostgres;
  let owner: Db;
  let app: Db;
  beforeAll(async () => {
    pg = await realPostgres();
    owner = createPgDb(pg.config);
    await owner.query("create role rds_iam"); // RDS has this role already.
  });
  afterAll(async () => { await app?.close(); await owner?.close(); await pg?.stop(); });
  it("can use the tables, and cannot change them or rewrite history", async () => {
    expect(await setUpDatabase(owner, MIGRATIONS, "homefinder_app")).toEqual(["001_init.sql", "002_builder_changes.sql"]);
    expect(await setUpDatabase(owner, MIGRATIONS, "homefinder_app")).toEqual([]);
    await owner.query("alter role homefinder_app password 'app'");
    app = createPgDb({ ...pg.config, user: "homefinder_app", password: "app" });
    await app.query("insert into users (id, email, role) values (gen_random_uuid(), 'a@b.c', 'buyer')", []);
    await app.query("insert into audit_log (action, entity, entity_id) values ('x', 'y', 'z')", []);
    expect(await app.query("select action from audit_log", [])).toEqual([{ action: "x" }]);
    for (const sql of ["update audit_log set action = 'other'", "delete from audit_log", "drop table users", "create table t (a int)", "select * from schema_migrations", "alter table flats disable trigger all"]) {
      await expect(app.query(sql, []), sql).rejects.toThrow(/permission denied|must be owner/);
    }
    await expect(setUpDatabase(owner, MIGRATIONS, "x; drop table users")).rejects.toThrow("Bad database user name");
  });
});
