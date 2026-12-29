import { AMENITIES, AMENITY_KEYS, MATERIALS, MATERIAL_KEYS } from "./catalog";
import type { FlatForm } from "./form";

/**
 * Government charges are ESTIMATES for sample data. Rates change, so they live in one place.
 * Checked in December 2026. Only the 5% stamp duty was confirmed in the law itself, see docs/DESIGN-REVIEW.md.
 */
export const RATES = {
  gstUnderConstruction: 0.05,
  gstAffordable: 0.01,
  affordableMaxPrice: 45_00_000,
  /** 90 sq m, the limit for cities outside the metro list. */
  affordableMaxCarpetSqft: 968,
  stampDuty: 0.05,
  stampDutyWoman: 0.04,
  registration: 0.02,
} as const;

export type PriceGroup = "base" | "material" | "amenity" | "other";
export interface PriceLine {
  key: string;
  group: PriceGroup;
  label: string;
  amount: number;
}
export interface PriceBreakdown {
  lines: PriceLine[];
  /** What the builder charges before any discount. */
  listTotal: number;
  /** What the builder charges this buyer. */
  total: number;
  discount: number;
  gst: number;
  stampDuty: number;
  registration: number;
  /** total + every government charge: the number a buyer must really pay. */
  allIn: number;
}

export function priceLines(form: Pick<FlatForm, "layout" | "materials" | "amenities" | "price">): PriceLine[] {
  const { carpetSqft } = form.layout;
  const { ratePerSqft } = form.price;
  const lines: PriceLine[] = [
    { key: "base", group: "base", label: `${carpetSqft.toLocaleString("en-IN")} sq ft x ₹${ratePerSqft.toLocaleString("en-IN")}`, amount: carpetSqft * ratePerSqft },
  ];
  for (const k of MATERIAL_KEYS) {
    const m = form.materials[k];
    if (m.extraCost > 0) lines.push({ key: `material.${k}`, group: "material", label: `${MATERIALS[k].label}: ${MATERIALS[k][m.tier]}`, amount: m.extraCost });
  }
  for (const k of AMENITY_KEYS) {
    const a = form.amenities[k];
    if (a.status === "extra") lines.push({ key: `amenity.${k}`, group: "amenity", label: AMENITIES[k], amount: a.extraCost });
  }
  form.price.otherCharges.forEach((c, i) => {
    if (c.amount > 0) lines.push({ key: `other.${i}`, group: "other", label: c.label, amount: c.amount });
  });
  return lines;
}

export interface PriceOptions {
  /** The price after a group deal or offer. Ignored if it is not lower than the list total. */
  specialTotal?: number | null;
  registerInWomansName?: boolean;
}

export function priceFlat(form: FlatForm, opts: PriceOptions = {}): PriceBreakdown {
  const lines = priceLines(form);
  const listTotal = lines.reduce((s, l) => s + l.amount, 0);
  const total = opts.specialTotal != null && opts.specialTotal > 0 ? Math.min(listTotal, Math.round(opts.specialTotal)) : listTotal;

  const affordable = total <= RATES.affordableMaxPrice && form.layout.carpetSqft <= RATES.affordableMaxCarpetSqft;
  const gstRate = form.possession.status === "ready" ? 0 : affordable ? RATES.gstAffordable : RATES.gstUnderConstruction;
  const gst = Math.round(total * gstRate);
  const stampDuty = Math.round(total * (opts.registerInWomansName ? RATES.stampDutyWoman : RATES.stampDuty));
  const registration = Math.round(total * RATES.registration);
  return { lines, listTotal, total, discount: listTotal - total, gst, stampDuty, registration, allIn: total + gst + stampDuty + registration };
}

export type PriceSource = "list" | "offer" | "group_deal";
export interface BestPriceInput {
  listTotal: number;
  offer?: { price: number; endsAt: string } | null;
  /** `frozenTotal` is the list price on the day the deal opened. */
  deal?: { unlocked: boolean; isMember: boolean; discountPct: number; frozenTotal: number | null } | null;
  now: Date;
}

/**
 * One price wins, discounts never stack. The group discount is taken from the LOWER of today's price and
 * the price frozen when the deal opened, so raising the price before a "discount" gains the builder nothing.
 */
export function bestPrice(i: BestPriceInput): { total: number; source: PriceSource } {
  let best: { total: number; source: PriceSource } = { total: i.listTotal, source: "list" };
  if (i.offer && new Date(i.offer.endsAt) > i.now && i.offer.price < best.total) best = { total: i.offer.price, source: "offer" };
  if (i.deal?.unlocked && i.deal.isMember) {
    const from = Math.min(i.listTotal, i.deal.frozenTotal ?? i.listTotal);
    const total = Math.round(from * (1 - i.deal.discountPct / 100));
    if (total < best.total) best = { total, source: "group_deal" };
  }
  return best;
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const formatINR = (n: number): string => (n < 0 ? "-" : "") + "₹" + inr.format(Math.abs(n));
export function formatLakh(n: number): string {
  if (Math.abs(n) >= 1_00_00_000) return `₹${(n / 1_00_00_000).toFixed(2).replace(/\.?0+$/, "")} crore`;
  if (Math.abs(n) >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1).replace(/\.0$/, "")} lakh`;
  return formatINR(n);
}
