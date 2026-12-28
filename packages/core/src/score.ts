import { AMENITIES, AMENITY_KEYS, LOCALITIES, LOCALITY_NAMES, MATERIALS, MATERIAL_KEYS, TIERS, distanceKm, tierRank, type GeoPoint } from "./catalog";
import { z } from "zod";
import { isoDate, rupees, type FlatForm } from "./form";
import { affordability } from "./emi";
import { formatLakh } from "./pricing";

export const WEIGHTS = { budget: 35, location: 25, fit: 20, trust: 10, moveIn: 10 } as const;
/** Flats more than 10% over budget are left out instead of being shown with a lower score. */
export const OVER_BUDGET_LIMIT = 0.1;
const LOCATION_ZERO_KM = 8;
const LATE_ZERO_DAYS = 180;

export const buyerProfileSchema = z.object({
  budgetMax: rupees.min(1_00_000, "Enter a budget of at least ₹1 lakh"),
  localities: z.array(z.enum(LOCALITY_NAMES)).min(1, "Pick at least one area").max(LOCALITY_NAMES.length),
  bhk: z.array(z.number().int().min(1).max(6)).min(1, "Pick at least one BHK size").max(6),
  moveInBy: isoDate,
  amenities: z.array(z.enum(AMENITY_KEYS)).max(AMENITY_KEYS.length),
  materials: z.partialRecord(z.enum(MATERIAL_KEYS), z.enum(TIERS)),
  monthlyIncome: rupees,
  existingEmi: rupees,
  downPayment: rupees,
  loanRatePct: z.number().min(0).max(25),
  loanYears: z.number().int().min(1).max(30),
  registerInWomansName: z.boolean(),
});
export type BuyerProfile = z.infer<typeof buyerProfileSchema>;

/** The budget used for matching is the lower of what the buyer typed and what they can afford. */
export function effectiveBudget(p: BuyerProfile): { amount: number; limitedBy: "budget" | "loan" } {
  if (p.monthlyIncome <= 0) return { amount: p.budgetMax, limitedBy: "budget" };
  const { maxHome } = affordability({ monthlyIncome: p.monthlyIncome, existingEmi: p.existingEmi, downPayment: p.downPayment, annualRatePct: p.loanRatePct, years: p.loanYears });
  return maxHome < p.budgetMax ? { amount: maxHome, limitedBy: "loan" } : { amount: p.budgetMax, limitedBy: "budget" };
}

export interface ScoreInput {
  form: FlatForm;
  /** All-in cost at the best price this buyer can get today. */
  allIn: number;
  locality: string;
  position: GeoPoint;
  /** 0 to 100 */
  trust: number;
}
export type ScorePart = keyof typeof WEIGHTS;
export interface MatchScore {
  score: number;
  parts: Record<ScorePart, number>;
  reasons: { part: ScorePart; good: boolean; text: string }[];
}
export type MatchResult = { match: true; result: MatchScore } | { match: false; why: "bhk" | "budget" };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function scoreFlat(p: BuyerProfile, f: ScoreInput): MatchResult {
  if (!p.bhk.includes(f.form.layout.bhk)) return { match: false, why: "bhk" };
  const budget = effectiveBudget(p).amount;
  const over = budget > 0 ? (f.allIn - budget) / budget : Infinity;
  if (over > OVER_BUDGET_LIMIT) return { match: false, why: "budget" };

  const reasons: MatchScore["reasons"] = [];
  const budgetPart = WEIGHTS.budget * (over <= 0 ? 1 : clamp01(1 - over / OVER_BUDGET_LIMIT));
  reasons.push(over <= 0
    ? { part: "budget", good: true, text: `Full cost is ${formatLakh(budget - f.allIn)} under your limit` }
    : { part: "budget", good: false, text: `Full cost is ${formatLakh(f.allIn - budget)} over your limit` });

  const inArea = (p.localities as string[]).includes(f.locality);
  const km = Math.min(...p.localities.map((l) => distanceKm(LOCALITIES[l], f.position)));
  const locationPart = WEIGHTS.location * (inArea ? 1 : clamp01(1 - km / LOCATION_ZERO_KM));
  reasons.push(inArea ? { part: "location", good: true, text: `In ${f.locality}, an area you chose` } : { part: "location", good: km < 3, text: `${km.toFixed(1)} km from the nearest area you chose` });

  // Half of these 20 points are for amenities and half for materials. Asking for nothing earns full points.
  const missing: string[] = [];
  const amenityShare = p.amenities.length === 0 ? 1 : p.amenities.reduce((s, k) => {
    const st = f.form.amenities[k].status;
    if (st === "unavailable") missing.push(AMENITIES[k]);
    return s + (st === "unavailable" ? 0 : 1);
  }, 0) / p.amenities.length;
  const wanted = MATERIAL_KEYS.filter((k) => p.materials[k]);
  const lower: string[] = [];
  const materialShare = wanted.length === 0 ? 1 : wanted.reduce((s, k) => {
    const gap = tierRank(p.materials[k]!) - tierRank(f.form.materials[k].tier);
    if (gap > 0) lower.push(MATERIALS[k].label.toLowerCase());
    return s + (gap <= 0 ? 1 : gap === 1 ? 0.5 : 0);
  }, 0) / wanted.length;
  const fitPart = (WEIGHTS.fit / 2) * amenityShare + (WEIGHTS.fit / 2) * materialShare;
  if (p.amenities.length) reasons.push(missing.length ? { part: "fit", good: false, text: `Not available: ${missing.join(", ")}` } : { part: "fit", good: true, text: "Has every amenity you asked for" });
  if (wanted.length) reasons.push(lower.length ? { part: "fit", good: false, text: `Lower grade than you asked for: ${lower.join(", ")}` } : { part: "fit", good: true, text: "Materials meet or beat what you asked for" });

  const trustPart = WEIGHTS.trust * clamp01(f.trust / 100);
  reasons.push({ part: "trust", good: f.trust >= 65, text: `Builder trust ${Math.round(f.trust)} out of 100` });

  const late = f.form.possession.status === "ready" ? 0 : Math.max(0, daysBetween(p.moveInBy, f.form.possession.readyBy));
  const moveInPart = WEIGHTS.moveIn * clamp01(1 - late / LATE_ZERO_DAYS);
  reasons.push(late === 0 ? { part: "moveIn", good: true, text: "Ready by your move-in date" } : { part: "moveIn", good: false, text: `Ready ${late} days after your move-in date` });

  const parts = { budget: round1(budgetPart), location: round1(locationPart), fit: round1(fitPart), trust: round1(trustPart), moveIn: round1(moveInPart) };
  return { match: true, result: { score: Math.round(budgetPart + locationPart + fitPart + trustPart + moveInPart), parts, reasons } };
}
