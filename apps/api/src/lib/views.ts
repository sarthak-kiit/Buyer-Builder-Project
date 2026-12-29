import { promisedItems, type FlatForm, type FlatRef, type IssueView, type Me, type ReservationView, type VisitView } from "@homefinder/core";
import type { Queryable } from "../ports";

/** Visits and reservations as one person sees them. A builder sees the buyer's email, a buyer sees the company name. */

const iso = (d: Date | string): string => new Date(d).toISOString();
type Viewer = Pick<Me, "id" | "role">;

interface RefRow { flat_id: string; unit_label: string; project_name: string; locality: string; bhk: number; buyer_email: string; company_name: string }
const REF_COLUMNS = "f.id as flat_id, f.unit_label, p.name as project_name, p.locality, u.email as buyer_email, b.company_name";
const flatRef = (r: RefRow): FlatRef => ({ id: r.flat_id, unitLabel: r.unit_label, projectName: r.project_name, locality: r.locality, bhk: r.bhk });
const contact = (r: RefRow, viewer: Viewer) => (viewer.role === "buyer" ? r.company_name : r.buyer_email);

export async function visitViews(q: Queryable, viewer: Viewer, where: string, params: unknown[]): Promise<VisitView[]> {
  const rows = await q.query<RefRow & { id: string; slot_at: Date; status: VisitView["status"] }>(
    `select s.id, s.slot_at, s.status, v.bhk, ${REF_COLUMNS}
     from site_visits s join flats f on f.id = s.flat_id join projects p on p.id = f.project_id join builders b on b.user_id = s.builder_id
     join users u on u.id = s.buyer_id join flat_versions v on v.flat_id = f.id and v.version = f.live_version
     where ${where} order by s.slot_at desc, s.id limit 200`, params);
  return rows.map((r) => ({ id: r.id, flat: flatRef(r), slotAt: iso(r.slot_at), status: r.status, contact: contact(r, viewer) }));
}

interface IssueRow { id: string; reservation_id: string; item_key: string; label: string; promised: string; received: string; note: string; status: IssueView["status"]; builder_reply: string | null; decision_note: string | null }
export const toIssueView = (r: IssueRow): IssueView => ({
  id: r.id, itemKey: r.item_key, label: r.label, promised: r.promised, received: r.received, note: r.note, status: r.status, builderReply: r.builder_reply, decisionNote: r.decision_note,
});

interface ReservationRow extends RefRow {
  id: string; status: ReservationView["status"]; price: number; price_source: ReservationView["priceSource"]; all_in: number; held_until: Date; created_at: Date; checked_at: Date | null;
  form: FlatForm; stars: number | null; comment: string | null;
}
export async function reservationViews(q: Queryable, viewer: Viewer, where: string, params: unknown[]): Promise<ReservationView[]> {
  const rows = await q.query<ReservationRow>(
    `select r.id, r.status, r.price, r.price_source, r.all_in, r.held_until, r.created_at, r.checked_at, v.form, v.bhk, rv.stars, rv.comment, ${REF_COLUMNS}
     from reservations r join flats f on f.id = r.flat_id join projects p on p.id = f.project_id join builders b on b.user_id = p.builder_id
     join users u on u.id = r.buyer_id join flat_versions v on v.flat_id = r.flat_id and v.version = r.version
     left join reviews rv on rv.reservation_id = r.id
     where ${where} order by r.created_at desc, r.id limit 200`, params);
  if (rows.length === 0) return [];
  const issues = await q.query<IssueRow>("select * from handover_issues where reservation_id = any($1::uuid[]) order by created_at, item_key", [rows.map((r) => r.id)]);
  return rows.map((r) => ({
    id: r.id, flat: flatRef(r), status: r.status, price: r.price, priceSource: r.price_source, allIn: r.all_in,
    heldUntil: r.status === "held" ? iso(r.held_until) : null, createdAt: iso(r.created_at), contact: contact(r, viewer),
    promised: promisedItems(r.form), checkedAt: r.checked_at ? iso(r.checked_at) : null,
    issues: issues.filter((i) => i.reservation_id === r.id).map(toIssueView),
    review: r.stars === null ? null : { stars: r.stars, comment: r.comment ?? "" },
  }));
}

/** Why this buyer cannot reserve this flat now, or null when they can. Used by the page and by the reserve route itself. */
export async function reserveBlock(q: Queryable, flatId: string, buyerId: string, now: Date): Promise<{ code: string; message: string } | null> {
  const [f] = await q.query<{ status: string; visited: boolean; other: boolean }>(
    `select f.status,
       exists (select 1 from site_visits s where s.flat_id = f.id and s.buyer_id = $2 and s.status in ('confirmed', 'done')) as visited,
       exists (select 1 from reservations r where r.buyer_id = $2 and (r.status = 'confirmed' or (r.status = 'held' and r.held_until > $3::timestamptz))) as other
     from flats f where f.id = $1`, [flatId, buyerId, now.toISOString()]);
  if (!f || f.status === "draft" || f.status === "hidden") return { code: "not_available", message: "This flat is not on the website now" };
  if (f.status !== "live") return { code: "flat_taken", message: "This flat is already taken" };
  if (f.other) return { code: "one_at_a_time", message: "You already hold another flat. Cancel that one first" };
  if (!f.visited) return { code: "visit_needed", message: "Book a site visit first. You can reserve once the builder confirms it" };
  return null;
}
