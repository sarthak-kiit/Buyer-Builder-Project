import { AMENITY_KEYS, MATERIAL_KEYS, type BuyerProfile, type FlatForm } from "../src";

/** The worked example from the diagram: 1,000 sq ft x 5,000 + teak door + covered parking = 53,70,000. */
export function sampleForm(): FlatForm {
  const materials = Object.fromEntries(MATERIAL_KEYS.map((k) => [k, { tier: "basic", extraCost: 0 }])) as FlatForm["materials"];
  materials.mainDoor = { tier: "premium", extraCost: 1_20_000 };
  const amenities = Object.fromEntries(AMENITY_KEYS.map((k) => [k, { status: "included", extraCost: 0 }])) as FlatForm["amenities"];
  amenities.parking = { status: "extra", extraCost: 2_50_000 };
  amenities.gym = { status: "unavailable", extraCost: 0 };
  return {
    layout: {
      unitLabel: "A-301", bhk: 2, carpetSqft: 1000, bathrooms: 2, balconies: 1, floor: 3, totalFloors: 8, facing: "East",
      rooms: [
        { name: "Living", kind: "living", lengthFt: 18, widthFt: 15 }, { name: "Bedroom 1", kind: "bedroom", lengthFt: 14, widthFt: 12 },
        { name: "Bedroom 2", kind: "bedroom", lengthFt: 12, widthFt: 11 }, { name: "Kitchen", kind: "kitchen", lengthFt: 10, widthFt: 9 },
      ],
    },
    materials, amenities,
    price: { ratePerSqft: 5000, otherCharges: [], noHiddenCharges: true },
    possession: { status: "ready", readyBy: "2026-12-01" },
  };
}
export function sampleProfile(p: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    budgetMax: 60_00_000, localities: ["Patia"], bhk: [2], moveInBy: "2027-06-30", amenities: ["lift"], materials: {},
    monthlyIncome: 0, existingEmi: 0, downPayment: 0, loanRatePct: 8.5, loanYears: 20, registerInWomansName: false, ...p,
  };
}
