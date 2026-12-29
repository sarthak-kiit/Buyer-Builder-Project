import { AMENITIES, AMENITY_KEYS, AMENITY_STATUS_LABEL, MATERIALS, MATERIAL_KEYS } from "./catalog";
import type { FlatForm } from "./form";

export interface PromisedItem { itemKey: string; label: string; value: string }

/** The checklist for handover day, read from the locked form. Amenities marked "Not available" were never promised. */
export function promisedItems(form: FlatForm): PromisedItem[] {
  const { layout } = form;
  return [
    { itemKey: "layout.carpetSqft", label: "Carpet area", value: `${layout.carpetSqft.toLocaleString("en-IN")} sq ft` },
    { itemKey: "layout.bathrooms", label: "Bathrooms", value: String(layout.bathrooms) },
    { itemKey: "layout.balconies", label: "Balconies", value: String(layout.balconies) },
    ...layout.rooms.map((r, i) => ({ itemKey: `room.${i}`, label: r.name, value: `${r.lengthFt} x ${r.widthFt} ft` })),
    ...MATERIAL_KEYS.map((k) => ({ itemKey: `material.${k}`, label: MATERIALS[k].label, value: MATERIALS[k][form.materials[k].tier] })),
    ...AMENITY_KEYS.filter((k) => form.amenities[k].status !== "unavailable").map((k) => ({ itemKey: `amenity.${k}`, label: AMENITIES[k], value: AMENITY_STATUS_LABEL[form.amenities[k].status] })),
  ];
}
