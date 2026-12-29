import { effectiveBudget, formatINR, formatLakh, scoreFlat, type BuyerProfile, type FlatForm } from "@homefinder/core";
import type { Mail, Queryable, Services } from "../ports";
import type { DomainEvents } from "./events";
import { pricesForBuyer } from "./flats";

/**
 * From a saved event to an email:
 *   expand  - turns each 'domain' row into 'email' rows, in one transaction, so nobody is missed or told twice
 *   claim   - hands out unsent rows with a two minute lease. If the sender dies, the lease ends and they go out again
 *   done    - marks rows as sent
 * A row can go out twice after a crash, so the mailer ignores ids it has already seen.
 */
export const ALERT_SCORE = 70;
const LEASE_SECONDS = 120;

type Draft = Omit<Mail, "id">;
type EventRow = { [K in keyof DomainEvents]: { id: string; type: K; payload: DomainEvents[K] } }[keyof DomainEvents];

// A project name can hold any character, and a line break in a subject could add email headers.
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 150);
const when = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(d);
const both = (r: { buyer_email: string; builder_email: string }, subject: string, text: string): Draft[] => [r.buyer_email, r.builder_email].map((to) => ({ to, subject, text }));

async function flatInfo(q: Queryable, flatId: string) {
  const [f] = await q.query<{ status: string; unit_label: string; project_name: string; locality: string; lat: number; lng: number; trust: number; builder_email: string; form: FlatForm | null }>(
    `select f.status, f.unit_label, p.name as project_name, p.locality, p.lat, p.lng, b.trust, u.email as builder_email, v.form
     from flats f join projects p on p.id = f.project_id join builders b on b.user_id = p.builder_id join users u on u.id = b.user_id
     left join flat_versions v on v.flat_id = f.id and v.version = f.live_version where f.id = $1`, [flatId]);
  return f ? { ...f, name: `${f.unit_label}, ${f.project_name}` } : null;
}

async function newMatchMails(q: Queryable, flatId: string, now: Date): Promise<Draft[]> {
  const f = await flatInfo(q, flatId);
  if (!f?.form || f.status !== "live") return [];
  const buyers = await q.query<{ user_id: string; email: string; profile: BuyerProfile }>("select b.user_id, u.email, b.profile from buyer_profiles b join users u on u.id = b.user_id where u.role = 'buyer'", []);
  const mails: Draft[] = [];
  for (const b of buyers) {
    // Skips the price query for buyers who cannot match at all.
    if (!b.profile.bhk.includes(f.form.layout.bhk) || effectiveBudget(b.profile).amount <= 0) continue;
    const price = (await pricesForBuyer(q, [flatId], b.user_id, now)).get(flatId)!;
    const m = scoreFlat(b.profile, { form: price.form, allIn: price.breakdown.allIn, locality: f.locality, position: { lat: f.lat, lng: f.lng }, trust: f.trust });
    if (!m.match || m.result.score < ALERT_SCORE) continue;
    mails.push({
      to: b.email, subject: `New match: ${f.name} scores ${m.result.score} out of 100`,
      text: [`${f.form.layout.bhk} BHK in ${f.locality}, full cost ${formatLakh(price.breakdown.allIn)}.`, "", ...m.result.reasons.map((r) => `${r.good ? "+" : "-"} ${r.text}`), "", "Log in and open Matches to see it."].join("\n"),
    });
  }
  return mails;
}

async function mailsFor(q: Queryable, { kv }: Pick<Services, "kv">, e: EventRow, now: Date): Promise<Draft[]> {
  switch (e.type) {
    case "flat.live": return newMatchMails(q, e.payload.flatId, now);
    case "builder.decided": {
      const [b] = await q.query<{ email: string; company_name: string; review_note: string | null }>("select u.email, b.company_name, b.review_note from builders b join users u on u.id = b.user_id where b.user_id = $1", [e.payload.builderId]);
      if (!b) return [];
      return [e.payload.approved
        ? { to: b.email, subject: `${b.company_name} is verified`, text: "You can now submit flats for approval." }
        : { to: b.email, subject: `${b.company_name} was not verified`, text: `The admin wrote: ${b.review_note ?? ""}\n\nCorrect your company details and save them to try again.` }];
    }
    case "flat.decided": {
      const f = await flatInfo(q, e.payload.flatId);
      const [v] = await q.query<{ review_note: string | null }>("select review_note from flat_versions where flat_id = $1 and version = $2", [e.payload.flatId, e.payload.version]);
      if (!f) return [];
      return [e.payload.approved
        ? { to: f.builder_email, subject: `Approved: ${f.name}`, text: "Buyers now see the version you submitted." }
        : { to: f.builder_email, subject: `Please fix: ${f.name}`, text: `The admin wrote: ${v?.review_note ?? ""}\n\nEdit the flat and submit it again.` }];
    }
    case "flat.price_dropped": {
      const f = await flatInfo(q, e.payload.flatId);
      const savers = f?.status === "live" ? await kv.saversOf(e.payload.flatId) : [];
      if (!f || savers.length === 0) return [];
      const to = await q.query<{ email: string }>("select email from users where id = any($1::uuid[])", [savers]);
      return to.map((u) => ({ to: u.email, subject: `Price dropped: ${f.name}`, text: `A flat you saved went from ${formatINR(e.payload.from)} to ${formatINR(e.payload.to)}.` }));
    }
    case "deal.unlocked": {
      const rows = await q.query<{ email: string; name: string; discount_pct: number; price_valid_until: Date }>(
        `select u.email, p.name, d.discount_pct, d.price_valid_until from group_deals d join projects p on p.id = d.project_id
         join deal_members m on m.deal_id = d.id and m.left_at is null join users u on u.id = m.buyer_id where d.id = $1`, [e.payload.dealId]);
      return rows.map((r) => ({ to: r.email, subject: `Group deal unlocked at ${r.name}`, text: `Your price is now ${r.discount_pct}% lower. Reserve before ${when(r.price_valid_until)}. The number of flats is limited.` }));
    }
    case "visit.booked":
    case "visit.updated": {
      const [v] = await q.query<{ slot_at: Date; buyer_email: string; builder_email: string; name: string }>(
        `select s.slot_at, bu.email as buyer_email, bd.email as builder_email, f.unit_label || ', ' || p.name as name from site_visits s join users bu on bu.id = s.buyer_id
         join users bd on bd.id = s.builder_id join flats f on f.id = s.flat_id join projects p on p.id = f.project_id where s.id = $1`, [e.payload.visitId]);
      if (!v) return [];
      const at = when(v.slot_at);
      if (e.type === "visit.booked") return [{ to: v.builder_email, subject: `New site visit: ${v.name}`, text: `${v.buyer_email} wants to visit on ${at}. Log in to confirm.` }];
      if (e.payload.status === "confirmed") return [{ to: v.buyer_email, subject: `Site visit confirmed: ${v.name}`, text: `The builder expects you on ${at}. You can now reserve this flat.` }];
      return e.payload.status === "cancelled" ? both(v, `Site visit cancelled: ${v.name}`, `The visit on ${at} will not take place.`) : [];
    }
    case "reservation.held":
    case "reservation.updated": {
      const [r] = await q.query<{ price: number; held_until: Date; buyer_email: string; builder_email: string; name: string }>(
        `select r.price, r.held_until, bu.email as buyer_email, bd.email as builder_email, f.unit_label || ', ' || p.name as name from reservations r join users bu on bu.id = r.buyer_id
         join flats f on f.id = r.flat_id join projects p on p.id = f.project_id join users bd on bd.id = p.builder_id where r.id = $1`, [e.payload.reservationId]);
      if (!r) return [];
      if (e.type === "reservation.held") return both(r, `Flat reserved: ${r.name}`, `Held at ${formatINR(r.price)} until ${when(r.held_until)}. The builder must confirm before then. This is practice, no money is paid.`);
      const said: Record<string, string> = { confirmed: "The builder confirmed the reservation.", cancelled: "The reservation was cancelled.", expired: "Nobody confirmed within 48 hours, so the hold ended.", handed_over: "The flat was handed over. The buyer can now check it against the form." };
      const text = said[e.payload.status];
      return text ? both(r, `Reservation ${e.payload.status.replace("_", " ")}: ${r.name}`, text) : [];
    }
    case "issue.updated": {
      const [i] = await q.query<{ label: string; promised: string; received: string; buyer_email: string; builder_email: string }>(
        `select i.label, i.promised, i.received, bu.email as buyer_email, bd.email as builder_email from handover_issues i join reservations r on r.id = i.reservation_id
         join users bu on bu.id = r.buyer_id join users bd on bd.id = i.builder_id where i.id = $1`, [e.payload.issueId]);
      if (!i) return [];
      const what = `${i.label}: promised "${i.promised}", received "${i.received}".`;
      if (e.payload.status === "open") return [{ to: i.builder_email, subject: "A buyer reported a broken promise", text: `${what}\n\nLog in to accept or dispute it.` }];
      if (e.payload.status === "accepted" || e.payload.status === "disputed") return [{ to: i.buyer_email, subject: `The builder ${e.payload.status} your report`, text: what }];
      return both(i, `The admin ${e.payload.status} a handover report`, what);
    }
  }
}

/** Returns how many events were expanded. */
export async function expandEvents(services: Pick<Services, "db" | "kv" | "now">, limit = 20): Promise<number> {
  return services.db.tx(async (q) => {
    const rows = await q.query<EventRow>("select id, type, payload from outbox where kind = 'domain' and expanded_at is null order by created_at limit $1 for update skip locked", [limit]);
    for (const e of rows) {
      for (const m of await mailsFor(q, services, e, services.now())) {
        await q.query("insert into outbox (kind, type, payload) values ('email', 'email.send', $1)", [JSON.stringify({ to: m.to, subject: oneLine(m.subject), text: m.text })]);
      }
      await q.query("update outbox set expanded_at = now() where id = $1", [e.id]);
    }
    return rows.length;
  });
}

export interface OutboxItem { id: string; kind: "domain" | "email"; type: string; payload: Record<string, unknown>; attempts: number }

export async function claimUnsent({ db, now }: Pick<Services, "db" | "now">, limit = 50): Promise<OutboxItem[]> {
  const at = now().toISOString();
  return db.query<OutboxItem>(
    `update outbox set claimed_until = $1::timestamptz + make_interval(secs => $2), attempts = attempts + 1
     where id in (select id from outbox where sent_at is null and (kind = 'email' or expanded_at is not null) and (claimed_until is null or claimed_until < $1::timestamptz)
                  order by created_at limit $3 for update skip locked)
     returning id, kind, type, payload, attempts`, [at, LEASE_SECONDS, limit]);
}

export async function markSent({ db, now }: Pick<Services, "db" | "now">, ids: string[]): Promise<void> {
  if (ids.length) await db.query("update outbox set sent_at = $2 where id = any($1::uuid[])", [ids, now().toISOString()]);
}
