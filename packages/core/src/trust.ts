/** New builders start at 70. It takes several reviews to move the score far, so one review cannot make or break anyone. */
export const TRUST_PRIOR_STARS = 3.5;
export const TRUST_PRIOR_WEIGHT = 5;
export const PENALTY_PER_BROKEN_PROMISE = 4;
export const MAX_PENALTY = 40;

export interface TrustInput {
  /** Star ratings from buyers who completed a handover, 1 to 5. */
  ratings: number[];
  /** Broken promises that the builder accepted or the admin upheld. Open disputes do not count. */
  brokenPromises: number;
}
export function trustScore({ ratings, brokenPromises }: TrustInput): number {
  const sum = ratings.reduce((a, b) => a + b, 0) + TRUST_PRIOR_STARS * TRUST_PRIOR_WEIGHT;
  const stars = sum / (ratings.length + TRUST_PRIOR_WEIGHT);
  const penalty = Math.min(MAX_PENALTY, brokenPromises * PENALTY_PER_BROKEN_PROMISE);
  return Math.max(0, Math.min(100, Math.round((stars / 5) * 100 - penalty)));
}
