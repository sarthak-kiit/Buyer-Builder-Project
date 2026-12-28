import { AMENITIES, AMENITY_KEYS, AMENITY_STATUS_LABEL, MATERIALS, MATERIAL_KEYS } from "./catalog";
import type { FlatForm } from "./form";
import type { PriceBreakdown } from "./pricing";

export interface CompareRow {
  label: string;
  a: string;
  b: string;
  /** Rupees that B costs more than A because of this row. Negative means B is cheaper here. */
  diff: number;
}
export interface Comparison {
  rows: CompareRow[];
  /** Always equal to the sum of the row differences, so nothing is left unexplained. */
  totalDiff: number;
}

export interface CompareSide {
  form: FlatForm;
  price: PriceBreakdown;
}

export function compareFlats(a: CompareSide, b: CompareSide): Comparison {
  const amount = (s: CompareSide, key: string) => s.price.lines.find((l) => l.key === key)?.amount ?? 0;
  const other = (s: CompareSide) => s.price.lines.filter((l) => l.group === "other").reduce((t, l) => t + l.amount, 0);
  const sqft = (s: CompareSide) => `${s.form.layout.carpetSqft.toLocaleString("en-IN")} sq ft x ₹${s.form.price.ratePerSqft.toLocaleString("en-IN")}`;
  const rows: CompareRow[] = [{ label: "Size and rate", a: sqft(a), b: sqft(b), diff: amount(b, "base") - amount(a, "base") }];
  for (const k of MATERIAL_KEYS) {
    rows.push({ label: MATERIALS[k].label, a: MATERIALS[k][a.form.materials[k].tier], b: MATERIALS[k][b.form.materials[k].tier], diff: amount(b, `material.${k}`) - amount(a, `material.${k}`) });
  }
  for (const k of AMENITY_KEYS) {
    rows.push({ label: AMENITIES[k], a: AMENITY_STATUS_LABEL[a.form.amenities[k].status], b: AMENITY_STATUS_LABEL[b.form.amenities[k].status], diff: amount(b, `amenity.${k}`) - amount(a, `amenity.${k}`) });
  }
  const names = (s: CompareSide) => s.form.price.otherCharges.map((c) => c.label).join(", ") || "None";
  rows.push({ label: "Other builder charges", a: names(a), b: names(b), diff: other(b) - other(a) });
  if (a.price.discount || b.price.discount) rows.push({ label: "Discount", a: a.price.discount ? "Yes" : "None", b: b.price.discount ? "Yes" : "None", diff: a.price.discount - b.price.discount });
  const gov = (s: CompareSide) => s.price.gst + s.price.stampDuty + s.price.registration;
  rows.push({ label: "GST, stamp duty and registration (estimate)", a: a.price.gst ? "With GST" : "No GST", b: b.price.gst ? "With GST" : "No GST", diff: gov(b) - gov(a) });
  return { rows, totalDiff: b.price.allIn - a.price.allIn };
}
