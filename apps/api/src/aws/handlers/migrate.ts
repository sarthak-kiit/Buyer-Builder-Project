import path from "node:path";
import { createPgDb } from "../../lib/db-pg";
import { setUpDatabase } from "../database-setup";
import { env } from "../env";

/** Inside the private network. Gets the owner's login in the request from the deploy function and never writes it to the log. */
export async function handler({ username, password }: { username: string; password: string }): Promise<{ applied: string[] }> {
  const db = createPgDb({ host: env("DB_HOST"), port: 5432, user: username, password, database: env("DB_NAME"), ssl: { rejectUnauthorized: true }, max: 1 });
  try {
    return { applied: await setUpDatabase(db, path.join(process.env.LAMBDA_TASK_ROOT ?? __dirname, "migrations"), env("DB_USER")) };
  } finally {
    await db.close();
  }
}
