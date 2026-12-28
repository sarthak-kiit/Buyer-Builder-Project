export const DEFAULT_LOAN_RATE = 8.5;
export const DEFAULT_LOAN_YEARS = 20;
/** Lenders usually keep all loan payments under about 40% of income. */
export const MAX_EMI_SHARE = 0.4;

export function emi(principal: number, annualRatePct: number, years: number): number {
  const n = Math.round(years * 12);
  if (principal <= 0 || n <= 0) return 0;
  const r = annualRatePct / 1200;
  if (r === 0) return Math.round(principal / n);
  const f = (1 + r) ** n;
  return Math.round((principal * r * f) / (f - 1));
}

/** The largest loan whose monthly payment is at most `monthly`. */
export function loanForEmi(monthly: number, annualRatePct: number, years: number): number {
  const n = Math.round(years * 12);
  if (monthly <= 0 || n <= 0) return 0;
  const r = annualRatePct / 1200;
  if (r === 0) return Math.floor(monthly * n);
  const f = (1 + r) ** n;
  return Math.floor((monthly * (f - 1)) / (r * f));
}

export interface AffordabilityInput {
  monthlyIncome: number;
  existingEmi: number;
  downPayment: number;
  annualRatePct?: number;
  years?: number;
}
export interface Affordability {
  maxEmi: number;
  maxLoan: number;
  maxHome: number;
}
export function affordability(i: AffordabilityInput): Affordability {
  const maxEmi = Math.max(0, Math.floor(i.monthlyIncome * MAX_EMI_SHARE - i.existingEmi));
  const maxLoan = loanForEmi(maxEmi, i.annualRatePct ?? DEFAULT_LOAN_RATE, i.years ?? DEFAULT_LOAN_YEARS);
  return { maxEmi, maxLoan, maxHome: maxLoan + i.downPayment };
}
