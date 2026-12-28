import pg from "pg";
import type { Db, Queryable } from "../ports";

/** Postgres sends bigint (20) and numeric (1700) as text. Our values are rupees and percentages, all safe as numbers. */
const NUMBER_OIDS = new Set([20, 1700]);
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    NUMBER_OIDS.has(oid) && format !== "binary" ? Number : pg.types.getTypeParser(oid, format as "text")) as pg.CustomTypesConfig["getTypeParser"],
};

async function run<T>(on: pg.Pool | pg.PoolClient, sql: string, params?: unknown[]): Promise<T[]> {
  // Without parameters the text may hold several statements (migrations), and pg then returns one result for each.
  const res = (params ? await on.query(sql, params) : await on.query(sql)) as pg.QueryResult | pg.QueryResult[];
  const last = Array.isArray(res) ? res[res.length - 1] : res;
  return (last?.rows ?? []) as T[];
}

/** One Lambda instance serves one request at a time, so a tiny pool is enough and protects a small database. */
export function createPgDb(config: pg.PoolConfig): Db {
  const pool = new pg.Pool({ max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ...config, types });
  // A dropped idle connection must not crash the process. The pool replaces it.
  pool.on("error", (e) => console.error(JSON.stringify({ level: "error", message: `idle database connection: ${e.message}` })));
  return {
    query: <T>(sql: string, params?: unknown[]) => run<T>(pool, sql, params),
    async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("begin");
        const out = await fn({ query: <R>(sql: string, params?: unknown[]) => run<R>(client, sql, params) });
        await client.query("commit");
        return out;
      } catch (e) {
        try { await client.query("rollback"); } catch (r) { broken = r as Error; }
        throw e;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

/** True for a unique constraint error, from real Postgres and from PGlite. */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const x = e as { code?: string; constraint?: string } | null;
  return x?.code === "23505" && (constraint === undefined || x.constraint === constraint);
}
