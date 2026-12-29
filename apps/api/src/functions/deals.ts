import { z } from "zod";
import type { DealView } from "@homefinder/core";
import type { Queryable } from "../ports";
import { isUniqueViolation } from "../lib/db-pg";
import { audit, emit } from "../lib/events";
import { activeDeals, dealView } from "../lib/flats";
import { conflict, notFound, type RouteTable } from "../lib/http";
import { requireVerifiedBuilder } from "../lib/people";
import { expireDeals } from "../lib/sweep";

/** How long members have to reserve at the lower price after the deal unlocks. */
export const PRICE_VALID_DAYS = 14;
const DAY = 86_400_000;

async function lockDeal(q: Queryable, id: string) {
  const [d] = await q.query<{ status: DealView["status"]; min_buyers: number; closes_at: Date; price_valid_until: Date | null }>("select status, min_buyers, closes_at, price_valid_until from group_deals where id = $1 for update", [id]);
  if (!d) throw notFound("That group deal");
  return d;
}

export const deals: RouteTable = {
  projectDeal: async ({ services, params }) => ({ deal: (await activeDeals(services.db, [params.id!], null, services.now())).get(params.id!) ?? null }),

  builderDealOpen: async ({ services, user, params, body }) => {
    const input = body(z.object({ discountPct: z.number().min(1).max(30).multipleOf(0.1), minBuyers: z.number().int().min(10, "A group deal needs at least 10 buyers").max(200), days: z.number().int().min(1).max(60) }));
    const now = services.now();
    try {
      const id = await services.db.tx(async (q) => {
        const [p] = await q.query("select 1 from projects where id = $1 and builder_id = $2 for update", [params.id, user.id]);
        if (!p) throw notFound("That project");
        await requireVerifiedBuilder(q, user.id);
        await expireDeals(q, now);
        const [d] = await q.query<{ id: string }>("insert into group_deals (project_id, min_buyers, discount_pct, opened_at, closes_at) values ($1, $2, $3, $4, $5) returning id",
          [params.id, input.minBuyers, input.discountPct, now.toISOString(), new Date(now.getTime() + input.days * DAY).toISOString()]);
        const frozen = await q.query(
          `insert into deal_flats (deal_id, flat_id, frozen_total) select $1, f.id, v.list_total from flats f join flat_versions v on v.flat_id = f.id and v.version = f.live_version
           where f.project_id = $2 and f.status = 'live' returning flat_id`, [d!.id, params.id]);
        if (frozen.length === 0) throw conflict("no_live_flats", "This project has no flats on the website yet");
        await audit(q, user.id, "deal.opened", "deal", d!.id, input);
        return d!.id;
      });
      return { deal: await dealView(services.db, id, null) };
    } catch (e) {
      if (isUniqueViolation(e, "group_deals_one_active")) throw conflict("deal_exists", "This project already has a group deal");
      throw e;
    }
  },

  myDeals: async ({ services, user }) => {
    const ids = await services.db.query<{ deal_id: string }>("select deal_id from deal_members where buyer_id = $1 and left_at is null order by joined_at desc", [user.id]);
    return { deals: await Promise.all(ids.map((d) => dealView(services.db, d.deal_id, user.id))) };
  },

  dealJoin: async ({ services, user, params }) => {
    const now = services.now();
    await services.db.tx(async (q) => {
      // The lock makes joins line up, so exactly one of them is the one that unlocks the deal.
      const d = await lockDeal(q, params.id!);
      const usable = d.status === "open" ? d.closes_at > now : d.status === "unlocked" && d.price_valid_until! > now;
      if (!usable) throw conflict("deal_closed", "This group deal has ended");
      await q.query("insert into deal_members (deal_id, buyer_id, joined_at) values ($1, $2, $3) on conflict (deal_id, buyer_id) do update set left_at = null, joined_at = excluded.joined_at where deal_members.left_at is not null", [params.id, user.id, now.toISOString()]);
      const [n] = await q.query<{ n: number }>("select count(*) as n from deal_members where deal_id = $1 and left_at is null", [params.id]);
      if (d.status === "open" && n!.n >= d.min_buyers) {
        await q.query("update group_deals set status = 'unlocked', unlocked_at = $2, price_valid_until = $3 where id = $1", [params.id, now.toISOString(), new Date(now.getTime() + PRICE_VALID_DAYS * DAY).toISOString()]);
        await audit(q, null, "deal.unlocked", "deal", params.id!, { members: n!.n });
        await emit(q, "deal.unlocked", { dealId: params.id! });
      }
    });
    return { deal: await dealView(services.db, params.id!, user.id) };
  },

  /** Leaving after the deal unlocked does not lock it again for the others. */
  dealLeave: async ({ services, user, params }) => {
    await services.db.tx(async (q) => {
      await lockDeal(q, params.id!);
      await q.query("update deal_members set left_at = $3 where deal_id = $1 and buyer_id = $2 and left_at is null", [params.id, user.id, services.now().toISOString()]);
    });
    return { deal: await dealView(services.db, params.id!, user.id) };
  },
};
