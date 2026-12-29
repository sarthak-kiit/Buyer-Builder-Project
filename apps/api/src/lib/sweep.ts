import type { Queryable, Services } from "../ports";
import { audit, emit } from "./events";

/** Ends holds that ran past 48 hours and puts their flats back on the website. Pass a flat or buyer to limit the work. */
export async function expireHolds(q: Queryable, now: Date, only: { flatId?: string; buyerId?: string } = {}): Promise<number> {
  const rows = await q.query<{ id: string; flat_id: string }>(
    `select r.id, r.flat_id from reservations r join flats f on f.id = r.flat_id
     where r.status = 'held' and r.held_until <= $1::timestamptz and ($2::uuid is null or r.flat_id = $2) and ($3::uuid is null or r.buyer_id = $3)
     order by r.flat_id for update of f, r skip locked limit 100`, [now.toISOString(), only.flatId ?? null, only.buyerId ?? null]);
  for (const r of rows) {
    await q.query("update reservations set status = 'expired' where id = $1", [r.id]);
    await q.query("update flats set status = 'live', updated_at = now() where id = $1 and status = 'reserved'", [r.flat_id]);
    await audit(q, null, "reservation.expired", "reservation", r.id);
    await emit(q, "reservation.updated", { reservationId: r.id, status: "expired" });
  }
  return rows.length;
}

export async function expireDeals(q: Queryable, now: Date): Promise<void> {
  await q.query(
    `update group_deals set status = 'expired'
     where (status = 'open' and closes_at <= $1::timestamptz) or (status = 'unlocked' and price_valid_until <= $1::timestamptz)`, [now.toISOString()]);
}

/** Runs every minute. Emails hold addresses, so sent rows are deleted after a week. */
export async function sweep({ db, now }: Pick<Services, "db" | "now">): Promise<void> {
  const at = now();
  await db.tx(async (q) => { await expireHolds(q, at); await expireDeals(q, at); });
  await db.query("delete from outbox where sent_at < $1::timestamptz - interval '7 days'", [at.toISOString()]);
}
