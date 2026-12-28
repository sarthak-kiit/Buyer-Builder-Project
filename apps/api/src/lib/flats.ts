import { bestPrice, priceFlat, type DealView, type FlatCard, type FlatDetail, type FlatForm, type FlatStatus, type PhotoKind, type PriceBreakdown, type PriceSource } from "@homefinder/core";
import type { Queryable, Services } from "../ports";
import { notFound } from "./http";

/** The read model shared by listings, search, deals and reservations. Every price a person sees is worked out here. */

const iso = (d: Date | string): string => new Date(d).toISOString();
type Links = Pick<Services, "files" | "now">;

// ---------------------------------------------------------------- group deals

interface DealRow {
  id: string; project_id: string; project_name: string; status: DealView["status"]; min_buyers: number; members: number; discount_pct: number;
  closes_at: Date; price_valid_until: Date | null; flats_left: number; joined: boolean;
}
const DEAL_SQL = `
  select d.id, d.project_id, p.name as project_name, d.status, d.min_buyers, d.discount_pct, d.closes_at, d.price_valid_until,
    (select count(*) from deal_members m where m.deal_id = d.id and m.left_at is null) as members,
    (select count(*) from flats f where f.project_id = d.project_id and f.status = 'live') as flats_left,
    exists (select 1 from deal_members m where m.deal_id = d.id and m.buyer_id = $1::uuid and m.left_at is null) as joined
  from group_deals d join projects p on p.id = d.project_id`;
const toDealView = (r: DealRow): DealView => ({
  id: r.id, projectId: r.project_id, projectName: r.project_name, status: r.status, minBuyers: r.min_buyers, members: Number(r.members), discountPct: Number(r.discount_pct),
  closesAt: iso(r.closes_at), priceValidUntil: r.price_valid_until ? iso(r.price_valid_until) : null, flatsLeft: Number(r.flats_left), joined: r.joined,
});

/** One deal in any state. `joined` is about `buyerId`, and always false when that is null. */
export async function dealView(q: Queryable, dealId: string, buyerId: string | null): Promise<DealView> {
  const [row] = await q.query<DealRow>(`${DEAL_SQL} where d.id = $2`, [buyerId, dealId]);
  if (!row) throw notFound("That group deal");
  return toDealView(row);
}

/** The deal people can still use in each project: open before its closing date, or unlocked before its price ends. */
export async function activeDeals(q: Queryable, projectIds: string[], buyerId: string | null, now: Date): Promise<Map<string, DealView>> {
  if (projectIds.length === 0) return new Map();
  const rows = await q.query<DealRow>(
    `${DEAL_SQL} where d.project_id = any($2::uuid[]) and ((d.status = 'open' and d.closes_at > $3::timestamptz) or (d.status = 'unlocked' and d.price_valid_until > $3::timestamptz))`,
    [buyerId, [...new Set(projectIds)], now.toISOString()],
  );
  return new Map(rows.map((r) => [r.project_id, toDealView(r)]));
}

// ---------------------------------------------------------------- prices

export interface BuyerPrice {
  form: FlatForm;
  /** The approved version this price comes from. */
  version: number;
  listTotal: number;
  best: { total: number; source: PriceSource };
  breakdown: PriceBreakdown;
}
interface PriceRow {
  flat_id: string; form: FlatForm; version: number; list_total: number; offer_price: number | null; offer_ends_at: Date | null;
  discount_pct: number | null; frozen_total: number | null; is_member: boolean; womans_name: boolean;
}

/** Best price for one buyer (or for everyone when `buyerId` is null) for many flats, in one query. Flats without an approved version are left out. */
export async function pricesForBuyer(q: Queryable, flatIds: string[], buyerId: string | null, now: Date): Promise<Map<string, BuyerPrice>> {
  if (flatIds.length === 0) return new Map();
  const rows = await q.query<PriceRow>(
    `select f.id as flat_id, v.form, v.version, v.list_total, f.offer_price, f.offer_ends_at, d.discount_pct, df.frozen_total,
       (m.buyer_id is not null) as is_member, coalesce((bp.profile ->> 'registerInWomansName')::boolean, false) as womans_name
     from flats f
     join flat_versions v on v.flat_id = f.id and v.version = f.live_version
     left join group_deals d on d.project_id = f.project_id and d.status = 'unlocked' and d.price_valid_until > $3::timestamptz
     left join deal_flats df on df.deal_id = d.id and df.flat_id = f.id
     left join deal_members m on m.deal_id = d.id and m.buyer_id = $2::uuid and m.left_at is null
     left join buyer_profiles bp on bp.user_id = $2::uuid
     where f.id = any($1::uuid[])`,
    [flatIds, buyerId, now.toISOString()],
  );
  return new Map(rows.map((r) => {
    const best = bestPrice({
      listTotal: r.list_total,
      offer: r.offer_price !== null && r.offer_ends_at ? { price: r.offer_price, endsAt: iso(r.offer_ends_at) } : null,
      deal: r.discount_pct === null ? null : { unlocked: true, isMember: r.is_member, discountPct: r.discount_pct, frozenTotal: r.frozen_total },
      now,
    });
    const breakdown = priceFlat(r.form, { specialTotal: best.total, registerInWomansName: r.womans_name });
    return [r.flat_id, { form: r.form, version: r.version, listTotal: r.list_total, best, breakdown }];
  }));
}

/**
 * The price this buyer pays today for this flat: list, offer or unlocked group deal, whichever is lowest.
 * Throws 404 when the flat has no approved version. It does not check the flat's status: lock the flat first when reserving.
 */
export async function priceForBuyer(q: Queryable, flatId: string, buyerId: string | null, now: Date): Promise<BuyerPrice> {
  const price = (await pricesForBuyer(q, [flatId], buyerId, now)).get(flatId);
  if (!price) throw notFound("That flat");
  return price;
}

// ---------------------------------------------------------------- cards and details

/** What the public may open. Draft and hidden flats do not exist for them. */
export const PUBLIC_STATUSES = "('live', 'reserved', 'handed_over')";

export interface CardRow {
  id: string; status: FlatStatus; unit_label: string; project_id: string; offer_price: number | null; offer_ends_at: Date | null;
  project_name: string; locality: string; lat: number; lng: number; address: string; description: string; rera_no: string;
  builder_id: string; company_name: string; trust: number; rera_promoter_no: string; form: FlatForm; list_total: number; photo_key: string | null;
}
const CARD_SQL = `
  select f.id, f.status, f.unit_label, f.project_id, f.offer_price, f.offer_ends_at,
    p.name as project_name, p.locality, p.lat, p.lng, p.address, p.description, p.rera_no,
    b.user_id as builder_id, b.company_name, b.trust, b.rera_promoter_no, v.form, v.list_total,
    (select ph.file_key from flat_photos ph where ph.flat_id = f.id and ph.kind = 'photo' and ph.approved_at is not null order by ph.created_at, ph.id limit 1) as photo_key
  from flats f
  join projects p on p.id = f.project_id
  join builders b on b.user_id = p.builder_id
  join flat_versions v on v.flat_id = f.id and v.version = f.live_version`;

export function cardFromRow(r: CardRow, extra: { price: BuyerPrice; deal: DealView | null; photoUrl: string | null }, now: Date): FlatCard {
  const { layout, possession, amenities } = r.form;
  const offerOn = r.offer_price !== null && r.offer_ends_at !== null && r.offer_ends_at > now && r.offer_price < r.list_total;
  return {
    id: r.id, status: r.status, projectId: r.project_id, projectName: r.project_name, builderName: r.company_name, trust: r.trust,
    locality: r.locality, lat: r.lat, lng: r.lng, unitLabel: r.unit_label, bhk: layout.bhk, carpetSqft: layout.carpetSqft, floor: layout.floor, totalFloors: layout.totalFloors,
    facing: layout.facing, possession, rooms: layout.rooms, amenities, photoUrl: extra.photoUrl,
    listTotal: r.list_total, total: extra.price.best.total, priceSource: extra.price.best.source, allIn: extra.price.breakdown.allIn,
    offerEndsAt: offerOn ? iso(r.offer_ends_at!) : null, deal: extra.deal,
  };
}

/**
 * Cards for the flats that match `where` (SQL on f, p, b, v with $1, $2...), with the price open to everyone.
 * `buyerId` only sets `deal.joined`. Pass a buyer price separately with pricesForBuyer().
 */
export async function loadCards(q: Queryable, services: Links, where: string, params: unknown[], buyerId: string | null = null): Promise<FlatCard[]> {
  const rows = await q.query<CardRow>(`${CARD_SQL} where ${where}`, params);
  const now = services.now();
  const deals = await activeDeals(q, rows.map((r) => r.project_id), buyerId, now);
  const prices = await pricesForBuyer(q, rows.map((r) => r.id), null, now);
  return Promise.all(rows.map(async (r) => cardFromRow(r, {
    price: prices.get(r.id)!, deal: deals.get(r.project_id) ?? null, photoUrl: r.photo_key ? await services.files.link(r.photo_key) : null,
  }, now)));
}

/** Everything about one public flat. 404 for draft and hidden flats. Never holds an email address. */
export async function loadDetail(q: Queryable, services: Links, flatId: string): Promise<FlatDetail> {
  const now = services.now();
  const [r] = await q.query<CardRow>(`${CARD_SQL} where f.id = $1 and f.status in ${PUBLIC_STATUSES}`, [flatId]);
  if (!r) throw notFound("That flat");
  const price = await priceForBuyer(q, flatId, null, now);
  const deal = (await activeDeals(q, [r.project_id], null, now)).get(r.project_id) ?? null;
  const photos = await q.query<{ id: string; kind: PhotoKind; file_key: string }>(
    "select id, kind, file_key from flat_photos where flat_id = $1 and approved_at is not null order by created_at, id", [flatId]);
  const reviews = await q.query<{ stars: number; comment: string; created_at: Date; project_name: string }>(
    `select rv.stars, rv.comment, rv.created_at, p.name as project_name
     from reviews rv join reservations rs on rs.id = rv.reservation_id join flats f on f.id = rs.flat_id join projects p on p.id = f.project_id
     where rv.builder_id = $1 order by rv.created_at desc limit 20`, [r.builder_id]);
  const [broken] = await q.query<{ n: number }>("select count(*) as n from handover_issues where builder_id = $1 and status in ('accepted', 'upheld')", [r.builder_id]);
  const history = await q.query<{ version: number; list_total: number; decided_at: Date }>(
    "select version, list_total, decided_at from flat_versions where flat_id = $1 and status = 'approved' order by version", [flatId]);
  const urls = await Promise.all(photos.map((p) => services.files.link(p.file_key)));
  const card = cardFromRow(r, { price, deal, photoUrl: urls[photos.findIndex((p) => p.kind === "photo")] ?? null }, now);
  return {
    ...card, form: r.form, breakdown: price.breakdown, address: r.address, description: r.description, reraNo: r.rera_no,
    photos: photos.map((p, i) => ({ id: p.id, kind: p.kind, url: urls[i]!, approved: true })),
    builder: {
      id: r.builder_id, name: r.company_name, trust: r.trust, reraPromoterNo: r.rera_promoter_no, brokenPromises: broken?.n ?? 0,
      reviews: reviews.map((v) => ({ stars: v.stars, comment: v.comment, createdAt: iso(v.created_at), projectName: v.project_name })),
    },
    priceHistory: history.map((h) => ({ version: h.version, listTotal: h.list_total, approvedAt: iso(h.decided_at) })),
  };
}
