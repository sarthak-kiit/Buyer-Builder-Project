import { trustScore, type BuilderProfile, type Me } from "@homefinder/core";
import type { Queryable, Services } from "../ports";
import { forbidden } from "./http";

/** Runs before every signed-in request, so the rest of the code can rely on the users row. */
export async function ensureUser(user: Me, { db }: Pick<Services, "db">): Promise<void> {
  await db.query(
    `insert into users (id, email, role) values ($1, $2, $3)
     on conflict (id) do update set email = excluded.email, role = excluded.role where (users.email, users.role) is distinct from (excluded.email, excluded.role)`,
    [user.id, user.email, user.role]);
}

interface BuilderRow { user_id: string; company_name: string; rera_promoter_no: string; new_company_name: string | null; new_rera_promoter_no: string | null; status: BuilderProfile["status"]; review_note: string | null; trust: number }
/** For the builder and the admin: details that wait for a check are shown instead of the public ones. */
export const toBuilderProfile = (b: BuilderRow): BuilderProfile => ({ id: b.user_id, companyName: b.new_company_name ?? b.company_name, reraPromoterNo: b.new_rera_promoter_no ?? b.rera_promoter_no, status: b.status, reviewNote: b.review_note, trust: b.trust });
export async function builderProfiles(q: Queryable, where: string, params: unknown[]): Promise<BuilderProfile[]> {
  return (await q.query<BuilderRow>(`select * from builders where ${where} order by created_at`, params)).map(toBuilderProfile);
}

export async function requireVerifiedBuilder(q: Queryable, builderId: string): Promise<void> {
  const [b] = await q.query<{ status: string }>("select status from builders where user_id = $1", [builderId]);
  if (b?.status !== "verified") throw forbidden("The admin must verify your company first");
}

/** Works the score out again from all reviews and broken promises. The row lock keeps two changes from overwriting each other. */
export async function updateTrust(q: Queryable, builderId: string): Promise<number> {
  await q.query("select 1 from builders where user_id = $1 for update", [builderId]);
  const ratings = (await q.query<{ stars: number }>("select stars from reviews where builder_id = $1", [builderId])).map((r) => r.stars);
  const [broken] = await q.query<{ n: number }>("select count(*) as n from handover_issues where builder_id = $1 and status in ('accepted', 'upheld')", [builderId]);
  const trust = trustScore({ ratings, brokenPromises: broken!.n });
  await q.query("update builders set trust = $2 where user_id = $1", [builderId, trust]);
  return trust;
}
