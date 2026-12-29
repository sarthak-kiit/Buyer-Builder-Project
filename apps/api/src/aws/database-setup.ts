import { migrate } from "../lib/migrate";
import type { Db } from "../ports";

/** Runs as the database owner. Creates the login used by the website's functions: it can use the tables but not change them. */
export async function setUpDatabase(db: Db, dir: string, appUser: string): Promise<string[]> {
  if (!/^[a-z_]{3,30}$/.test(appUser)) throw new Error("Bad database user name");
  const applied = await migrate(db, dir);
  await db.query(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = '${appUser}') then create role ${appUser} login; end if;
    end $$;
    grant rds_iam to ${appUser};
    grant usage on schema public to ${appUser};
    grant select, insert, update, delete on all tables in schema public to ${appUser};
    grant usage on all sequences in schema public to ${appUser};
    -- History can be added to and read, never changed.
    revoke update, delete on audit_log from ${appUser};
    revoke all on schema_migrations from ${appUser};
  `);
  return applied;
}
