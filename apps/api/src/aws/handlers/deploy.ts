import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { env } from "../env";
import { invoke } from "../invoke";

/** CloudFormation calls this on every deploy that has new migrations. It may read the secret but cannot reach the database, so it asks "migrate". */
export async function handler(event: { RequestType: "Create" | "Update" | "Delete" }): Promise<{ PhysicalResourceId: string }> {
  if (event.RequestType !== "Delete") {
    const secret = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: env("DB_SECRET_ARN") }));
    const { username, password } = JSON.parse(secret.SecretString!) as { username: string; password: string };
    const { applied } = await invoke<{ applied: string[] }>(env("MIGRATE_FUNCTION"), { username, password });
    console.log(JSON.stringify({ level: "info", message: `Migrations applied: ${applied.join(", ") || "none"}` }));
  }
  return { PhysicalResourceId: "homefinder-migrations" };
}
