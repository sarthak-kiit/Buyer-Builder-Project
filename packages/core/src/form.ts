import { z } from "zod";
import { AMENITIES, AMENITY_KEYS, AMENITY_STATUSES, FACINGS, MATERIALS, MATERIAL_KEYS, ROOM_KINDS, TIERS } from "./catalog";

/** Whole rupees. The cap stops typing mistakes from becoming absurd listings. */
export const rupees = z.number().int().min(0).max(1_000_000_000);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-31").refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}, "That date does not exist");

const roomSchema = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(ROOM_KINDS),
  lengthFt: z.number().positive().max(100),
  widthFt: z.number().positive().max(100),
});
export type Room = z.infer<typeof roomSchema>;

const layoutSchema = z.object({
  unitLabel: z.string().trim().min(1, "Give the flat a number").max(20),
  bhk: z.number().int().min(1).max(6),
  carpetSqft: z.number().int().min(150).max(20_000),
  rooms: z.array(roomSchema).min(1, "Add the size of each room").max(25),
  bathrooms: z.number().int().min(1).max(10),
  balconies: z.number().int().min(0).max(10),
  floor: z.number().int().min(0).max(80),
  totalFloors: z.number().int().min(1).max(80),
  facing: z.enum(FACINGS),
});
const materialSchema = z.object({ tier: z.enum(TIERS), extraCost: rupees });
const amenitySchema = z.object({ status: z.enum(AMENITY_STATUSES), extraCost: rupees });
const priceSchema = z.object({
  ratePerSqft: z.number().int().min(500).max(100_000),
  otherCharges: z.array(z.object({ label: z.string().trim().min(2).max(60), amount: rupees })).max(12),
  /** The builder must say out loud that nothing else will be charged. */
  noHiddenCharges: z.literal(true, "Confirm that there are no other charges"),
});
const possessionSchema = z.object({ status: z.enum(["ready", "under_construction"]), readyBy: isoDate });

export const flatFormSchema = z.object({
  layout: layoutSchema,
  materials: z.object(Object.fromEntries(MATERIAL_KEYS.map((k) => [k, materialSchema])) as Record<(typeof MATERIAL_KEYS)[number], typeof materialSchema>),
  amenities: z.object(Object.fromEntries(AMENITY_KEYS.map((k) => [k, amenitySchema])) as Record<(typeof AMENITY_KEYS)[number], typeof amenitySchema>),
  price: priceSchema,
  possession: possessionSchema,
});
export type FlatForm = z.infer<typeof flatFormSchema>;

/** Drafts may have gaps, but every value that is present must have the right type. */
export const flatDraftSchema = z.object({
  layout: layoutSchema.partial().extend({ unitLabel: z.string().trim().max(20).optional(), rooms: z.array(roomSchema.partial()).max(25).optional() }).optional(),
  materials: z.object(Object.fromEntries(MATERIAL_KEYS.map((k) => [k, materialSchema.partial().optional()])) as Record<(typeof MATERIAL_KEYS)[number], z.ZodOptional<ReturnType<typeof materialSchema.partial>>>).optional(),
  amenities: z.object(Object.fromEntries(AMENITY_KEYS.map((k) => [k, amenitySchema.partial().optional()])) as Record<(typeof AMENITY_KEYS)[number], z.ZodOptional<ReturnType<typeof amenitySchema.partial>>>).optional(),
  price: priceSchema.partial().extend({ noHiddenCharges: z.boolean().optional() }).optional(),
  possession: possessionSchema.partial().optional(),
});
export type FlatDraft = z.infer<typeof flatDraftSchema>;

export interface FormProblem {
  step: 1 | 2 | 3 | 4;
  path: string;
  message: string;
}
export type FormCheck = { ok: true; form: FlatForm } | { ok: false; problems: FormProblem[] };

const EMPTY_SECTION: Record<string, string> = {
  layout: "Fill in the layout", possession: "Say if the flat is ready, and the move-in date", materials: "Choose every material", amenities: "Mark every amenity", price: "Enter the price",
};
/** The validator's own words are for programmers. */
const plain = (issue: { code?: string; message: string }) => (issue.code === "invalid_type" ? "is missing" : issue.code === "invalid_value" && issue.message.startsWith("Invalid") ? "choose one" : issue.message);

const STEP_OF: Record<string, FormProblem["step"]> = { layout: 1, possession: 1, materials: 2, amenities: 3, price: 4 };

function describe(path: PropertyKey[], fallback: string): string {
  const [section, key] = path.map(String);
  if (section === "materials" && key && key in MATERIALS) return `Choose a material for: ${MATERIALS[key as keyof typeof MATERIALS].label}`;
  if (section === "amenities" && key && key in AMENITIES) return `Mark this amenity: ${AMENITIES[key as keyof typeof AMENITIES]}`;
  const names: Record<string, string> = {
    unitLabel: "Flat number", bhk: "BHK", carpetSqft: "Carpet area", rooms: "Room sizes", bathrooms: "Bathrooms", balconies: "Balconies",
    floor: "Floor number", totalFloors: "Total floors", facing: "Facing", ratePerSqft: "Rate per sq ft", otherCharges: "Other charges",
    readyBy: "Move-in date", status: "Construction status", noHiddenCharges: "Hidden charges",
  };
  if (section === "layout" && key === "rooms" && path.length > 2) return `Room ${Number(path[2]) + 1}: ${({ name: "name", kind: "type", lengthFt: "length", widthFt: "width" } as Record<string, string>)[String(path[3])] ?? "size"} ${fallback}`;
  return key && names[key] ? `${names[key]}: ${fallback}` : fallback;
}

/** "Anything empty? Then the flat cannot go live." Also catches answers that contradict each other. */
export function checkForm(input: unknown): FormCheck {
  const parsed = flatFormSchema.safeParse(input);
  if (!parsed.success) {
    const seen = new Set<string>();
    const problems: FormProblem[] = [];
    for (const issue of parsed.error.issues) {
      const missingSection = issue.path.length === 1 ? String(issue.path[0]) : null;
      const message = missingSection ? (EMPTY_SECTION[missingSection] ?? plain(issue)) : describe(issue.path, plain(issue));
      if (seen.has(message)) continue;
      seen.add(message);
      problems.push({ step: STEP_OF[String(issue.path[0])] ?? 1, path: issue.path.map(String).join("."), message });
    }
    return { ok: false, problems };
  }

  const form = parsed.data;
  const problems: FormProblem[] = [];
  const { layout } = form;
  const bedrooms = layout.rooms.filter((r) => r.kind === "bedroom").length;
  if (bedrooms !== layout.bhk) {
    problems.push({ step: 1, path: "layout.rooms", message: `The form says ${layout.bhk} BHK but lists ${bedrooms} bedroom${bedrooms === 1 ? "" : "s"}` });
  }
  // Balconies are not part of carpet area, so they are left out of this sum.
  const roomArea = layout.rooms.filter((r) => r.kind !== "balcony").reduce((s, r) => s + r.lengthFt * r.widthFt, 0);
  if (roomArea > layout.carpetSqft * 1.02) {
    problems.push({ step: 1, path: "layout.carpetSqft", message: `The rooms add up to ${Math.round(roomArea)} sq ft, which is more than the carpet area of ${layout.carpetSqft} sq ft` });
  }
  if (layout.floor > layout.totalFloors) {
    problems.push({ step: 1, path: "layout.floor", message: "The floor number is higher than the building" });
  }
  for (const k of AMENITY_KEYS) {
    const a = form.amenities[k];
    if (a.status === "extra" && a.extraCost === 0) problems.push({ step: 3, path: `amenities.${k}.extraCost`, message: `${AMENITIES[k]} is marked as extra cost, so enter the cost` });
    if (a.status !== "extra" && a.extraCost > 0) problems.push({ step: 3, path: `amenities.${k}.extraCost`, message: `${AMENITIES[k]} has a cost but is not marked as extra cost` });
  }
  return problems.length ? { ok: false, problems } : { ok: true, form };
}
