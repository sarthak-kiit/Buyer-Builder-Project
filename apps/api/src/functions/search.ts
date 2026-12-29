import { affordability, buyerProfileSchema, effectiveBudget, emi, scoreFlat, type BuyerProfile, type MatchItem, type MatchesResult, type MyFlat, type MyPrice, type ProfileResult } from "@homefinder/core";
import type { Queryable } from "../ports";
import { PUBLIC_STATUSES, loadCards, priceForBuyer, pricesForBuyer, type BuyerPrice } from "../lib/flats";
import { conflict, notFound, type RouteTable } from "../lib/http";
import { expireHolds } from "../lib/sweep";
import { reservationViews, reserveBlock, visitViews } from "../lib/views";

const MAX_MATCHES = 60;

async function readProfile(q: Queryable, userId: string): Promise<BuyerProfile | null> {
  const [row] = await q.query<{ profile: BuyerProfile }>("select profile from buyer_profiles where user_id = $1", [userId]);
  return row?.profile ?? null;
}
const profileResult = (p: BuyerProfile | null): ProfileResult => ({
  profile: p,
  affordability: p && p.monthlyIncome > 0 ? affordability({ monthlyIncome: p.monthlyIncome, existingEmi: p.existingEmi, downPayment: p.downPayment, annualRatePct: p.loanRatePct, years: p.loanYears }) : null,
});
const toMyPrice = (b: BuyerPrice, p: BuyerProfile | null): MyPrice => ({
  total: b.best.total, source: b.best.source, breakdown: b.breakdown,
  emi: p ? emi(Math.max(0, b.breakdown.allIn - p.downPayment), p.loanRatePct, p.loanYears) : null,
});

export const search: RouteTable = {
  profileGet: async ({ services, user }) => profileResult(await readProfile(services.db, user.id)),

  profilePut: async ({ services, user, body }) => {
    const p = body(buyerProfileSchema);
    await services.db.query("insert into buyer_profiles (user_id, profile) values ($1, $2) on conflict (user_id) do update set profile = excluded.profile, updated_at = now()", [user.id, JSON.stringify(p)]);
    return profileResult(p);
  },

  matches: async ({ services, user }): Promise<MatchesResult> => {
    const p = await readProfile(services.db, user.id);
    if (!p) throw conflict("profile_missing", "Tell us what you are looking for first");
    const cards = await loadCards(services.db, services, "f.status = 'live'", [], user.id);
    const prices = await pricesForBuyer(services.db, cards.map((c) => c.id), user.id, services.now());
    const skipped = { bhk: 0, budget: 0 };
    const matches: MatchItem[] = [];
    for (const flat of cards) {
      const price = prices.get(flat.id);
      if (!price) continue;
      const m = scoreFlat(p, { form: price.form, allIn: price.breakdown.allIn, locality: flat.locality, position: flat, trust: flat.trust });
      if (m.match) matches.push({ flat, myPrice: toMyPrice(price, p), result: m.result });
      else skipped[m.why]++;
    }
    matches.sort((a, b) => b.result.score - a.result.score || a.myPrice.breakdown.allIn - b.myPrice.breakdown.allIn);
    return { matches: matches.slice(0, MAX_MATCHES), skipped, budget: effectiveBudget(p) };
  },

  myFlat: async ({ services, user, params }): Promise<MyFlat> => {
    const { db, kv } = services;
    const id = params.id!;
    const now = services.now();
    await db.tx((q) => expireHolds(q, now, { flatId: id }));
    const [flat] = await db.query<{ locality: string; lat: number; lng: number; trust: number }>(
      `select p.locality, p.lat, p.lng, b.trust from flats f join projects p on p.id = f.project_id join builders b on b.user_id = p.builder_id where f.id = $1 and f.status in ${PUBLIC_STATUSES}`, [id]);
    if (!flat) throw notFound("That flat");
    const profile = await readProfile(db, user.id);
    const price = await priceForBuyer(db, id, user.id, now);
    const m = profile ? scoreFlat(profile, { form: price.form, allIn: price.breakdown.allIn, locality: flat.locality, position: flat, trust: flat.trust }) : null;
    const [visit] = await visitViews(db, user, "s.flat_id = $1 and s.buyer_id = $2 and s.status <> 'cancelled'", [id, user.id]);
    const [reservation] = await reservationViews(db, user, "r.flat_id = $1 and r.buyer_id = $2 and r.status in ('held', 'confirmed', 'handed_over')", [id, user.id]);
    const block = reservation ? { message: "You already reserved this flat" } : await reserveBlock(db, id, user.id, now);
    return {
      price: toMyPrice(price, profile), score: m?.match ? m.result : null, saved: (await kv.savedBy(user.id)).some((s) => s.flatId === id),
      visit: visit ?? null, reservation: reservation ?? null, canReserve: block === null, blocked: block?.message ?? null,
    };
  },

  saved: async ({ services, user }) => {
    const saved = await services.kv.savedBy(user.id);
    if (saved.length === 0) return { flats: [] };
    const cards = await loadCards(services.db, services, `f.id = any($1::uuid[]) and f.status in ${PUBLIC_STATUSES}`, [saved.map((s) => s.flatId)], user.id);
    const order = new Map(saved.map((s, i) => [s.flatId, i]));
    return { flats: cards.sort((a, b) => order.get(a.id)! - order.get(b.id)!) };
  },

  save: async ({ services, user, params }) => {
    const [f] = await services.db.query(`select 1 from flats where id = $1 and status in ${PUBLIC_STATUSES}`, [params.flatId]);
    if (!f) throw notFound("That flat");
    await services.kv.save(user.id, params.flatId!, services.now().toISOString());
    return { ok: true };
  },
  unsave: async ({ services, user, params }) => {
    await services.kv.unsave(user.id, params.flatId!);
    return { ok: true };
  },
};
