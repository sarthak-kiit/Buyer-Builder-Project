import { mkdirSync } from "node:fs";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Db, Queryable } from "../ports";

/** Same number handling as db-pg.ts: bigint (20) and numeric (1700) become JavaScript numbers. */
const parsers = { 20: Number, 1700: Number };

async function run<T>(on: PGlite | Transaction, sql: string, params?: unknown[]): Promise<T[]> {
  if (params) return (await on.query<T>(sql, params)).rows;
  // Without parameters the text may hold several statements (migrations).
  const all = await on.exec(sql);
  return (all[all.length - 1]?.rows ?? []) as T[];
}

/** PostgreSQL inside Node.js. Pass a folder to keep the data, or nothing for a fresh database in memory. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pg = await PGlite.create({ dataDir, parsers });
  return {
    query: <T>(sql: string, params?: unknown[]) => run<T>(pg, sql, params),
    tx: <T>(fn: (q: Queryable) => Promise<T>) =>
      pg.transaction((t) => fn({ query: <R>(sql: string, params?: unknown[]) => run<R>(t, sql, params) })) as Promise<T>,
    close: () => pg.close(),
  };
}
