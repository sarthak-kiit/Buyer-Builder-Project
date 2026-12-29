import { Signer } from "@aws-sdk/rds-signer";
import { createPgDb } from "../lib/db-pg";
import type { Services } from "../ports";
import { env, once } from "./env";
import { createS3Files } from "./files-s3";
import { createDynamoKv } from "./kv-dynamo";

/** For functions inside the private network. The database password is a 15 minute token made from the function's own role, so none is stored. */
export const vpcServices = once<Services>(async () => {
  const at = { hostname: env("DB_HOST"), port: 5432, username: env("DB_USER") };
  const signer = new Signer({ ...at, region: env("AWS_REGION") });
  return {
    db: createPgDb({ host: at.hostname, port: at.port, user: at.username, database: env("DB_NAME"), password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: true }, statement_timeout: 20_000 }),
    kv: createDynamoKv(env("TABLE_NAME")),
    files: createS3Files(env("BUCKET_NAME")),
    now: () => new Date(),
  };
});
