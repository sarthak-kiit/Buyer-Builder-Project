export const MIN_COMPARABLES = 3;
export const HIGH_RATIO = 1.3;
export const LOW_RATIO = 0.7;

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export type PriceCheck =
  | { level: "ok" | "high" | "low"; ratio: number; medianPerSqft: number; comparables: number }
  | { level: "unknown"; comparables: number };

/**
 * Compares price per sq ft with similar flats nearby. It warns in both directions: far above is a rip-off,
 * far below is the usual sign of a fake listing used to collect phone numbers.
 */
export function checkPrice(perSqft: number, comparablePerSqft: number[]): PriceCheck {
  if (comparablePerSqft.length < MIN_COMPARABLES) return { level: "unknown", comparables: comparablePerSqft.length };
  const medianPerSqft = Math.round(median(comparablePerSqft));
  const ratio = Math.round((perSqft / medianPerSqft) * 100) / 100;
  return { level: ratio > HIGH_RATIO ? "high" : ratio < LOW_RATIO ? "low" : "ok", ratio, medianPerSqft, comparables: comparablePerSqft.length };
}
