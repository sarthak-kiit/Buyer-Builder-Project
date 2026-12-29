import type { Queryable } from "../ports";

/** Ids only: domain events also go to analytics, so no names, emails or budgets. */
export interface DomainEvents {
  "builder.decided": { builderId: string; approved: boolean };
  "flat.decided": { flatId: string; version: number; approved: boolean };
  "flat.live": { flatId: string };
  "flat.price_dropped": { flatId: string; from: number; to: number };
  "deal.unlocked": { dealId: string };
  "visit.booked": { visitId: string };
  "visit.updated": { visitId: string; status: string };
  "reservation.held": { reservationId: string };
  "reservation.updated": { reservationId: string; status: string };
  "issue.updated": { issueId: string; status: string };
}

/** Call inside the same transaction as the change. */
export async function emit<K extends keyof DomainEvents>(q: Queryable, type: K, payload: DomainEvents[K]): Promise<void> {
  await q.query("insert into outbox (kind, type, payload) values ('domain', $1, $2)", [type, JSON.stringify(payload)]);
}

export async function audit(q: Queryable, actorId: string | null, action: string, entity: string, entityId: string, detail: Record<string, unknown> = {}): Promise<void> {
  await q.query("insert into audit_log (actor_id, action, entity, entity_id, detail) values ($1, $2, $3, $4, $5)", [actorId, action, entity, entityId, JSON.stringify(detail)]);
}
