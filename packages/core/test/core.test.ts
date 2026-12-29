import { describe, expect, it } from "vitest";
import { LOCALITIES, affordability, bestPrice, checkForm, checkPrice, compareFlats, effectiveBudget, emi, formatINR, formatLakh, loanForEmi, parseQuestion, priceFlat, scoreFlat, trustScore } from "../src";
import { sampleForm, sampleProfile } from "./fixtures";

describe("pricing", () => {
  it("adds up the diagram's example to 53,70,000", () => {
    const p = priceFlat(sampleForm());
    expect(p.listTotal).toBe(53_70_000);
    expect(formatINR(p.listTotal)).toBe("₹53,70,000");
  });
  it("shows government charges on top, and no GST on a ready flat", () => {
    const p = priceFlat(sampleForm());
    expect(p.gst).toBe(0);
    expect(p.allIn).toBe(53_70_000 + 2_68_500 + 1_07_400);
  });
  it("charges 5% GST under construction and 1% for a small flat up to 45 lakh", () => {
    const f = sampleForm();
    f.possession.status = "under_construction";
    expect(priceFlat(f).gst).toBe(2_68_500);
    f.layout.carpetSqft = 800;
    expect(priceFlat(f).total).toBe(43_70_000);
    expect(priceFlat(f).gst).toBe(43_700);
  });
  it("lowers stamp duty for a woman buyer", () => expect(priceFlat(sampleForm(), { registerInWomansName: true }).stampDuty).toBe(2_14_800));
  it("never lets a special price raise the total", () => expect(priceFlat(sampleForm(), { specialTotal: 99_00_000 }).total).toBe(53_70_000));
});

describe("best price", () => {
  const now = new Date("2026-12-28T00:00:00Z");
  const deal = { unlocked: true, isMember: true, discountPct: 10, frozenTotal: 50_00_000 };
  it("takes the group discount from the frozen price when the builder raised the price", () =>
    expect(bestPrice({ listTotal: 60_00_000, deal, now })).toEqual({ total: 45_00_000, source: "group_deal" }));
  it("gives nothing to non-members or while the deal is locked", () => {
    expect(bestPrice({ listTotal: 50_00_000, deal: { ...deal, isMember: false }, now }).source).toBe("list");
    expect(bestPrice({ listTotal: 50_00_000, deal: { ...deal, unlocked: false }, now }).source).toBe("list");
  });
  it("does not stack an offer on a deal", () =>
    expect(bestPrice({ listTotal: 50_00_000, deal, offer: { price: 47_00_000, endsAt: "2027-01-01" }, now })).toEqual({ total: 45_00_000, source: "group_deal" }));
  it("ignores an offer that has ended", () =>
    expect(bestPrice({ listTotal: 50_00_000, offer: { price: 1, endsAt: "2026-12-01" }, now }).total).toBe(50_00_000));
});

describe("form gate", () => {
  it("accepts a complete form", () => expect(checkForm(sampleForm()).ok).toBe(true));
  it("lists every gap in an empty form", () => {
    const r = checkForm({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(new Set(r.problems.map((p) => p.step))).toEqual(new Set([1, 2, 3, 4]));
  });
  it("speaks plainly about unanswered questions", () => {
    const f = sampleForm() as any;
    delete f.layout.facing; delete f.possession; f.layout.rooms[1] = { name: "Bedroom 1" };
    const r = checkForm(f);
    expect(!r.ok && r.problems.map((p) => p.message)).toEqual(["Room 2: type choose one", "Room 2: length is missing", "Room 2: width is missing", "Facing: choose one", "Say if the flat is ready, and the move-in date"]);
  });
  it("names a missing material", () => {
    const f = sampleForm() as any;
    delete f.materials.floor;
    const r = checkForm(f);
    expect(!r.ok && r.problems[0]?.message).toBe("Choose a material for: Floor");
  });
  it("catches answers that contradict each other", () => {
    const f = sampleForm();
    f.layout.bhk = 3; f.layout.carpetSqft = 500; f.layout.floor = 9;
    f.amenities.gym = { status: "extra", extraCost: 0 };
    const r = checkForm(f);
    expect(!r.ok && r.problems.map((p) => p.path)).toEqual(["layout.rooms", "layout.carpetSqft", "layout.floor", "amenities.gym.extraCost"]);
  });
  it("needs the no-hidden-charges promise", () => {
    const f = sampleForm() as any;
    f.price.noHiddenCharges = false;
    expect(checkForm(f).ok).toBe(false);
  });
});

describe("EMI", () => {
  it("matches the standard formula", () => expect(emi(50_00_000, 8.5, 20)).toBe(43_391));
  it("is the inverse of the loan size", () => expect(Math.abs(loanForEmi(emi(40_00_000, 9, 15), 9, 15) - 40_00_000)).toBeLessThan(100));
  it("handles zero interest and no spare income", () => {
    expect(emi(1200, 0, 1)).toBe(100);
    expect(affordability({ monthlyIncome: 50_000, existingEmi: 30_000, downPayment: 5_00_000 }).maxHome).toBe(5_00_000);
  });
});

describe("match score", () => {
  const flat = () => ({ form: sampleForm(), allIn: priceFlat(sampleForm()).allIn, locality: "Patia", position: LOCALITIES.Patia, trust: 100 });
  it("gives 100 to a perfect match", () => {
    const r = scoreFlat(sampleProfile(), flat());
    expect(r.match && r.result.score).toBe(100);
  });
  it("drops the wrong BHK instead of scoring it", () => expect(scoreFlat(sampleProfile({ bhk: [3] }), flat())).toEqual({ match: false, why: "bhk" }));
  it("drops flats far over budget and lowers those slightly over", () => {
    expect(scoreFlat(sampleProfile({ budgetMax: 40_00_000 }), flat())).toEqual({ match: false, why: "budget" });
    const r = scoreFlat(sampleProfile({ budgetMax: 55_00_000 }), flat());
    expect(r.match && r.result.parts.budget).toBeGreaterThan(0);
    expect(r.match && r.result.parts.budget).toBeLessThan(35);
  });
  it("uses the loan limit when it is lower than the typed budget", () => {
    const p = sampleProfile({ budgetMax: 90_00_000, monthlyIncome: 60_000, downPayment: 5_00_000 });
    expect(effectiveBudget(p).limitedBy).toBe("loan");
    expect(scoreFlat(p, flat()).match).toBe(false);
  });
  it("scores location by distance, and missing amenities lower", () => {
    const near = scoreFlat(sampleProfile({ localities: ["Chandrasekharpur"], amenities: ["lift", "gym"] }), flat());
    expect(near.match && near.result.parts.location).toBeCloseTo(15.6, 0);
    expect(near.match && near.result.parts.fit).toBe(15);
  });
  it("never leaves the range 0 to 100", () => {
    const f = flat();
    f.form.possession = { status: "under_construction", readyBy: "2030-01-01" };
    const r = scoreFlat(sampleProfile({ localities: ["Tamando"], materials: { floor: "premium" } }), { ...f, trust: 0 });
    expect(r.match && r.result.score).toBeGreaterThanOrEqual(0);
    expect(r.match && r.result.parts.moveIn).toBe(0);
  });
});

describe("trust, price check, comparison and questions", () => {
  it("starts a new builder at 70 and moves slowly", () => {
    expect(trustScore({ ratings: [], brokenPromises: 0 })).toBe(70);
    expect(trustScore({ ratings: [1], brokenPromises: 0 })).toBe(62);
    expect(trustScore({ ratings: [], brokenPromises: 2 })).toBe(62);
    expect(trustScore({ ratings: [1, 1, 1, 1, 1, 1], brokenPromises: 50 })).toBe(3);
  });
  it("warns in both directions, and only with enough comparables", () => {
    expect(checkPrice(7000, [5000, 5000, 5100]).level).toBe("high");
    expect(checkPrice(3000, [5000, 5000, 5100]).level).toBe("low");
    expect(checkPrice(5200, [5000, 5000, 5100]).level).toBe("ok");
    expect(checkPrice(9000, [5000, 5000]).level).toBe("unknown");
  });
  it("explains the whole price difference row by row", () => {
    const b = sampleForm();
    b.materials.floor = { tier: "premium", extraCost: 1_80_000 };
    b.amenities.gym = { status: "extra", extraCost: 60_000 };
    b.price.otherCharges = [{ label: "Maintenance deposit", amount: 50_000 }];
    b.possession.status = "under_construction";
    const c = compareFlats({ form: sampleForm(), price: priceFlat(sampleForm()) }, { form: b, price: priceFlat(b, { specialTotal: 55_00_000 }) });
    expect(c.rows.reduce((s, r) => s + r.diff, 0)).toBe(c.totalDiff);
    expect(c.rows.find((r) => r.label === "Floor")?.diff).toBe(1_80_000);
  });
  it("reads plain questions", () => {
    expect(parseQuestion("2 BHK under 50 lakh")).toEqual({ bhk: [2], maxPrice: 50_00_000 });
    expect(parseQuestion("2 or 3 bhk in Patia below 1.2 crore with gym and parking, ready")).toEqual({ bhk: [2, 3], maxPrice: 1_20_00_000, localities: ["Patia"], amenities: ["parking", "gym"], readyOnly: true });
    expect(parseQuestion("hello")).toEqual({});
  });
  it("formats money the Indian way", () => {
    expect(formatLakh(53_70_000)).toBe("₹53.7 lakh");
    expect(formatLakh(1_20_00_000)).toBe("₹1.2 crore");
  });
});
