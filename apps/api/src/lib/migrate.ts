import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Db } from "../ports";

/** Runs every migrations/*.sql file once, in name order. The lock stops two runs from overlapping. */
export async function migrate(db: Db, dir: string): Promise<string[]> {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  return db.tx(async (q) => {
    await q.query("select pg_advisory_xact_lock(727274)", []);
    await q.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())", []);
    const done = new Set((await q.query<{ name: string }>("select name from schema_migrations", [])).map((r) => r.name));
    const fresh = files.filter((f) => !done.has(f));
    for (const f of fresh) {
      await q.query(readFileSync(path.join(dir, f), "utf8"));
      await q.query("insert into schema_migrations (name) values ($1)", [f]);
    }
    return fresh;
  });
}
