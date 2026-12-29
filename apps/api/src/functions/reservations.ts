import { z } from "zod";
import { promisedItems, type FlatForm, type Me, type ReservationStatus } from "@homefinder/core";
import type { Queryable, Services } from "../ports";
import { isUniqueViolation } from "../lib/db-pg";
import { audit, emit } from "../lib/events";
import { priceForBuyer } from "../lib/flats";
import { HttpError, conflict, forbidden, notFound, type RouteTable } from "../lib/http";
import { updateTrust } from "../lib/people";
import { expireHolds } from "../lib/sweep";
import { reservationViews, reserveBlock } from "../lib/views";

export const HOLD_HOURS = 48;

const one = async (services: Services, user: Me, id: string) => ({ reservation: (await reservationViews(services.db, user, "r.id = $1", [id]))[0] });

/** Locks the flat first and then the reservation. Every change takes the locks in this order, so two changes cannot block each other forever. */
async function lockReservation(q: Queryable, id: string, user: Me) {
  const [ref] = await q.query<{ flat_id: string; builder_id: string }>(
    "select r.flat_id, p.builder_id from reservations r join flats f on f.id = r.flat_id join projects p on p.id = f.project_id where r.id = $1 and (r.buyer_id = $2 or p.builder_id = $2)", [id, user.id]);
  if (!ref) throw notFound("That reservation");
  await q.query("select 1 from flats where id = $1 for update", [ref.flat_id]);
  const [r] = await q.query<{ status: ReservationStatus; held_until: Date; checked_at: Date | null; version: number }>("select status, held_until, checked_at, version from reservations where id = $1 for update", [id]);
  return { ...r!, flatId: ref.flat_id, builderId: ref.builder_id };
}

export const reservations: RouteTable = {
  reservations: async ({ services, user }) => {
    if (user.role === "admin") throw forbidden("Reservations are between the buyer and the builder");
    await services.db.tx((q) => expireHolds(q, services.now(), user.role === "buyer" ? { buyerId: user.id } : {}));
    return { reservations: await reservationViews(services.db, user, user.role === "buyer" ? "r.buyer_id = $1" : "p.builder_id = $1", [user.id]) };
  },

  reserve: async ({ services, user, body }) => {
    const { flatId } = body(z.object({ flatId: z.uuid() }));
    const now = services.now();
    // Its own transaction: an old hold must end even when this buyer is then refused.
    await services.db.tx(async (q) => { await expireHolds(q, now, { flatId }); await expireHolds(q, now, { buyerId: user.id }); });
    try {
      const id = await services.db.tx(async (q) => {
        const [f] = await q.query("select 1 from flats where id = $1 for update", [flatId]);
        if (!f) throw notFound("That flat");
        const block = await reserveBlock(q, flatId, user.id, now);
        if (block) throw conflict(block.code, block.message);
        const price = await priceForBuyer(q, flatId, user.id, now);
        const [r] = await q.query<{ id: string }>(
          "insert into reservations (flat_id, version, buyer_id, price, price_source, all_in, held_until, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
          [flatId, price.version, user.id, price.best.total, price.best.source, price.breakdown.allIn, new Date(now.getTime() + HOLD_HOURS * 3_600_000).toISOString(), now.toISOString()]);
        await q.query("update flats set status = 'reserved', updated_at = now() where id = $1", [flatId]);
        await audit(q, user.id, "reservation.held", "reservation", r!.id, { flatId, version: price.version, price: price.best.total, source: price.best.source });
        await emit(q, "reservation.held", { reservationId: r!.id });
        return r!.id;
      });
      return one(services, user, id);
    } catch (e) {
      if (isUniqueViolation(e, "reservations_one_per_flat")) throw conflict("flat_taken", "This flat is already taken");
      if (isUniqueViolation(e, "reservations_one_per_buyer")) throw conflict("one_at_a_time", "You already hold another flat. Cancel that one first");
      throw e;
    }
  },

  reservationUpdate: async ({ services, user, params, body }) => {
    const { action } = body(z.object({ action: z.enum(["cancel", "confirm", "handover"]) }));
    const now = services.now();
    await services.db.tx((q) => expireHolds(q, now));
    await services.db.tx(async (q) => {
      const r = await lockReservation(q, params.id!, user);
      const builder = user.id === r.builderId;
      if (action !== "cancel" && !builder) throw forbidden("Only the builder can do that");
      const wrong = () => conflict("reservation_state", `This reservation is ${r.status.replace("_", " ")}`);
      let status: ReservationStatus;
      if (action === "cancel") {
        // After confirming, the builder is bound. The buyer may still step back.
        if (builder && r.status === "confirmed") throw conflict("reservation_state", "You confirmed this reservation, so only the buyer can cancel it");
        if (r.status !== "held" && r.status !== "confirmed") throw wrong();
        status = "cancelled";
        await q.query("update reservations set status = 'cancelled' where id = $1", [params.id]);
        await q.query("update flats set status = 'live', updated_at = now() where id = $1 and status = 'reserved'", [r.flatId]);
      } else if (action === "confirm") {
        if (r.status !== "held") throw wrong();
        if (r.held_until <= now) throw conflict("reservation_state", "This hold has ended");
        status = "confirmed";
        await q.query("update reservations set status = 'confirmed', confirmed_at = $2 where id = $1", [params.id, now.toISOString()]);
      } else {
        if (r.status !== "confirmed") throw wrong();
        status = "handed_over";
        await q.query("update reservations set status = 'handed_over', handed_over_at = $2 where id = $1", [params.id, now.toISOString()]);
        await q.query("update flats set status = 'handed_over', updated_at = now() where id = $1", [r.flatId]);
      }
      await audit(q, user.id, `reservation.${status}`, "reservation", params.id!);
      await emit(q, "reservation.updated", { reservationId: params.id!, status });
    });
    return one(services, user, params.id!);
  },

  handoverCheck: async ({ services, user, params, body }) => {
    const { broken } = body(z.object({ broken: z.array(z.object({ itemKey: z.string().max(60), received: z.string().trim().min(1, "Write what you received").max(200), note: z.string().trim().max(1000) })).max(60) }));
    if (new Set(broken.map((b) => b.itemKey)).size !== broken.length) throw new HttpError(400, "bad_input", "Report each item once");
    await services.db.tx(async (q) => {
      const r = await lockReservation(q, params.id!, user);
      if (r.status !== "handed_over") throw conflict("reservation_state", "You can check the flat after the handover");
      if (r.checked_at) throw conflict("already_checked", "You already sent this check");
      const [v] = await q.query<{ form: FlatForm }>("select form from flat_versions where flat_id = $1 and version = $2", [r.flatId, r.version]);
      const promised = new Map(promisedItems(v!.form).map((i) => [i.itemKey, i]));
      for (const b of broken) {
        const item = promised.get(b.itemKey);
        if (!item) throw new HttpError(400, "bad_input", "That item is not in the approved form");
        const [i] = await q.query<{ id: string }>("insert into handover_issues (reservation_id, builder_id, item_key, label, promised, received, note) values ($1, $2, $3, $4, $5, $6, $7) returning id",
          [params.id, r.builderId, item.itemKey, item.label, item.value, b.received, b.note]);
        await emit(q, "issue.updated", { issueId: i!.id, status: "open" });
      }
      await q.query("update reservations set checked_at = $2 where id = $1", [params.id, services.now().toISOString()]);
      await audit(q, user.id, "handover.checked", "reservation", params.id!, { broken: broken.map((b) => b.itemKey) });
    });
    return one(services, user, params.id!);
  },

  issueReply: async ({ services, user, params, body }) => {
    const { accept, reply } = body(z.object({ accept: z.boolean(), reply: z.string().trim().max(1000) }));
    const reservationId = await services.db.tx(async (q) => {
      const [i] = await q.query<{ status: string; reservation_id: string }>("select status, reservation_id from handover_issues where id = $1 and builder_id = $2 for update", [params.id, user.id]);
      if (!i) throw notFound("That report");
      if (i.status !== "open") throw conflict("issue_state", `This report is already ${i.status}`);
      const status = accept ? "accepted" : "disputed";
      await q.query("update handover_issues set status = $2, builder_reply = $3, decided_at = case when $2 = 'accepted' then $4::timestamptz end where id = $1", [params.id, status, reply, services.now().toISOString()]);
      if (accept) await updateTrust(q, user.id);
      await audit(q, user.id, `issue.${status}`, "issue", params.id!);
      await emit(q, "issue.updated", { issueId: params.id!, status });
      return i.reservation_id;
    });
    return one(services, user, reservationId);
  },

  review: async ({ services, user, params, body }) => {
    const { stars, comment } = body(z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(2000) }));
    try {
      await services.db.tx(async (q) => {
        const r = await lockReservation(q, params.id!, user);
        if (r.status !== "handed_over") throw conflict("reservation_state", "You can write a review after the handover");
        await q.query("insert into reviews (reservation_id, builder_id, stars, comment) values ($1, $2, $3, $4)", [params.id, r.builderId, stars, comment]);
        await updateTrust(q, r.builderId);
        await audit(q, user.id, "review.added", "reservation", params.id!, { stars });
      });
    } catch (e) {
      if (isUniqueViolation(e, "reviews_reservation_id_key")) throw conflict("already_reviewed", "You already reviewed this handover");
      throw e;
    }
    return one(services, user, params.id!);
  },
};
