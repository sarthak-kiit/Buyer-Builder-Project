import { AMENITY_KEYS, LOCALITY_NAMES, type AmenityKey, type Locality } from "./catalog";
import { z } from "zod";

export const searchFiltersSchema = z.object({
  bhk: z.array(z.number().int().min(1).max(6)).max(6).optional(),
  maxPrice: z.number().int().positive().max(1_000_000_000).optional(),
  localities: z.array(z.enum(LOCALITY_NAMES)).optional(),
  amenities: z.array(z.enum(AMENITY_KEYS)).optional(),
  readyOnly: z.boolean().optional(),
});
export type SearchFilters = z.infer<typeof searchFiltersSchema>;

const AMENITY_WORDS: [RegExp, AmenityKey][] = [
  [/\b(lift|elevator)\b/, "lift"], [/\b(parking|garage)\b/, "parking"], [/\bwater\b/, "water24h"],
  [/\b(power|generator|backup)\b/, "powerBackup"], [/\b(security|cctv|guard)\b/, "security"], [/\bgym\b/, "gym"],
  [/\b(park|garden)\b/, "park"], [/\bclub ?house\b/, "clubhouse"],
];

/** Understands sentences like "2 or 3 BHK under 50 lakh in Patia with a gym" without any AI service. */
export function parseQuestion(text: string): SearchFilters {
  const t = text.toLowerCase().replace(/,/g, "");
  const out: SearchFilters = {};
  const bhk = new Set<number>();
  for (const m of t.matchAll(/((?:[1-6]\s*(?:or|and|\/|-|to)\s*)*[1-6])\s*(?:bhk|bed(?:room)?s?)\b/g)) for (const d of m[1]!.match(/[1-6]/g) ?? []) bhk.add(Number(d));
  if (bhk.size) out.bhk = [...bhk].sort();
  const price = t.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l)\b/);
  if (price) out.maxPrice = Math.round(Number(price[1]) * (price[2]!.startsWith("c") ? 1_00_00_000 : 1_00_000));
  const loc = LOCALITY_NAMES.filter((l) => t.includes(l.toLowerCase()) || (l === "Chandrasekharpur" && /\bcs ?pur\b/.test(t))) as Locality[];
  if (loc.length) out.localities = loc;
  const am = AMENITY_WORDS.filter(([re]) => re.test(t)).map(([, k]) => k);
  if (am.length) out.amenities = am;
  if (/\b(ready|immediate|move in now)\b/.test(t)) out.readyOnly = true;
  return out;
}
