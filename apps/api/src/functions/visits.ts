import { z } from "zod";
import type { VisitStatus } from "@homefinder/core";
import { isUniqueViolation } from "../lib/db-pg";
import { audit, emit } from "../lib/events";
import { HttpError, conflict, forbidden, notFound, type RouteTable } from "../lib/http";
import { visitViews } from "../lib/views";

const FIRST_HOUR = 10;
const LAST_HOUR = 17;
const DAYS_AHEAD = 30;
const IST_MS = 5.5 * 3_600_000;

/** Slots start on the hour, 10 am to 5 pm India time, from two hours from now up to 30 days ahead. */
export function slotProblem(slot: Date, now: Date): string | null {
  const ist = new Date(slot.getTime() + IST_MS);
  if (ist.getUTCMinutes() || ist.getUTCSeconds() || ist.getUTCMilliseconds()) return "Visits start on the hour";
  if (ist.getUTCHours() < FIRST_HOUR || ist.getUTCHours() > LAST_HOUR) return "Choose a time between 10 am and 5 pm";
  if (slot.getTime() < now.getTime() + 2 * 3_600_000) return "Choose a time at least two hours from now";
  if (slot.getTime() > now.getTime() + DAYS_AHEAD * 86_400_000) return `Choose a day in the next ${DAYS_AHEAD} days`;
  return null;
}

export const visits: RouteTable = {
  visits: async ({ services, user }) => {
    if (user.role === "admin") throw forbidden("Visits are between the buyer and the builder");
    return { visits: await visitViews(services.db, user, user.role === "buyer" ? "s.buyer_id = $1" : "s.builder_id = $1", [user.id]) };
  },

  visitBook: async ({ services, user, body }) => {
    const { flatId, slotAt } = body(z.object({ flatId: z.uuid(), slotAt: z.iso.datetime({ offset: true }) }));
    const slot = new Date(slotAt);
    const problem = slotProblem(slot, services.now());
    if (problem) throw new HttpError(400, "bad_slot", problem);
    try {
      const id = await services.db.tx(async (q) => {
        const [f] = await q.query<{ status: string; builder_id: string }>("select f.status, p.builder_id from flats f join projects p on p.id = f.project_id where f.id = $1 for share of f", [flatId]);
        if (!f || f.status === "draft" || f.status === "hidden") throw notFound("That flat");
        if (f.status !== "live") throw conflict("flat_taken", "This flat is already taken");
        const [v] = await q.query<{ id: string }>("insert into site_visits (flat_id, builder_id, buyer_id, slot_at) values ($1, $2, $3, $4) returning id", [flatId, f.builder_id, user.id, slot.toISOString()]);
        await emit(q, "visit.booked", { visitId: v!.id });
        return v!.id;
      });
      return { visit: (await visitViews(services.db, user, "s.id = $1", [id]))[0] };
    } catch (e) {
      if (isUniqueViolation(e, "site_visits_builder_slot")) throw conflict("slot_taken", "The builder is busy at that time. Choose another slot");
      if (isUniqueViolation(e, "site_visits_buyer_slot")) throw conflict("slot_taken", "You already have a visit at that time");
      if (isUniqueViolation(e, "site_visits_one_open")) throw conflict("visit_exists", "You already have a visit booked for this flat");
      throw e;
    }
  },

  visitUpdate: async ({ services, user, params, body }) => {
    const { status } = body(z.object({ status: z.enum(["confirmed", "done", "cancelled"]) }));
    await services.db.tx(async (q) => {
      const [v] = await q.query<{ status: VisitStatus; slot_at: Date }>("select status, slot_at from site_visits where id = $1 and (buyer_id = $2 or builder_id = $2) for update", [params.id, user.id]);
      if (!v) throw notFound("That visit");
      if (user.role !== "builder" && status !== "cancelled") throw forbidden("Only the builder can do that");
      const from: Record<typeof status, VisitStatus[]> = { confirmed: ["requested"], done: ["confirmed"], cancelled: ["requested", "confirmed"] };
      if (!from[status].includes(v.status)) throw conflict("visit_state", `This visit is already ${v.status}`);
      if (status === "done" && v.slot_at > services.now()) throw conflict("visit_state", "The visit has not taken place yet");
      await q.query("update site_visits set status = $2 where id = $1", [params.id, status]);
      await audit(q, user.id, `visit.${status}`, "visit", params.id!);
      await emit(q, "visit.updated", { visitId: params.id!, status });
    });
    return { visit: (await visitViews(services.db, user, "s.id = $1", [params.id]))[0] };
  },
};
