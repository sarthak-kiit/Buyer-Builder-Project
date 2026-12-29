"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AMENITIES, AMENITY_KEYS, DEFAULT_LOAN_RATE, DEFAULT_LOAN_YEARS, LOCALITY_NAMES, MATERIALS, MATERIAL_KEYS, TIERS, TIER_LABEL, affordability, effectiveBudget, formatINR, formatLakh, type BuyerProfile, type ProfileResult, type Tier } from "@homefinder/core";
import { Only } from "@/components/session";
import { Button, Card, Choice, Field, Input, Loading, Notice, Page, Select } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";

const inOneYear = () => new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
const START: BuyerProfile = { budgetMax: 60_00_000, localities: [], bhk: [], moveInBy: inOneYear(), amenities: [], materials: {}, monthlyIncome: 0, existingEmi: 0, downPayment: 0, loanRatePct: DEFAULT_LOAN_RATE, loanYears: DEFAULT_LOAN_YEARS, registerInWomansName: false };
const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function ProfileForm({ initial }: { initial: BuyerProfile | null }) {
  const router = useRouter();
  const [p, setP] = useState<BuyerProfile>(initial ?? START);
  const { busy, error, run } = useAction();
  const set = <K extends keyof BuyerProfile>(k: K, v: BuyerProfile[K]) => setP((o) => ({ ...o, [k]: v }));
  const number = (k: "budgetMax" | "monthlyIncome" | "existingEmi" | "downPayment" | "loanRatePct" | "loanYears", label: string, more: { hint?: string; step?: number; max?: number } = {}) => (
    <Field label={label} htmlFor={k} hint={more.hint}><Input id={k} type="number" min={0} step={more.step ?? 1} max={more.max} inputMode="decimal" value={Number.isNaN(p[k]) ? "" : p[k]} required onChange={(e) => set(k, e.target.valueAsNumber)} /></Field>
  );
  const save = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api("PUT", "/me/profile", p); router.push("/matches"); }); };
  const loan = p.monthlyIncome > 0 ? affordability({ monthlyIncome: p.monthlyIncome, existingEmi: p.existingEmi || 0, downPayment: p.downPayment || 0, annualRatePct: p.loanRatePct || 0, years: p.loanYears || 1 }) : null;
  const limit = effectiveBudget({ ...p, budgetMax: p.budgetMax || 0, monthlyIncome: p.monthlyIncome || 0 });
  return (
    <form onSubmit={save} className="space-y-6">
      <Card className="space-y-5">
        <h2 className="text-xl">The flat</h2>
        <fieldset><legend className="mb-1 font-semibold">Size</legend><div className="flex flex-wrap gap-2">{[1, 2, 3, 4].map((n) => <Choice key={n} checked={p.bhk.includes(n)} onChange={() => set("bhk", flip(p.bhk, n).sort())}>{n} BHK</Choice>)}</div></fieldset>
        <fieldset><legend className="mb-1 font-semibold">Areas you like</legend><div className="flex flex-wrap gap-2">{LOCALITY_NAMES.map((l) => <Choice key={l} checked={p.localities.includes(l)} onChange={() => set("localities", flip(p.localities, l))}>{l}</Choice>)}</div></fieldset>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">{number("budgetMax", "Most you want to spend (₹)", { hint: `${formatLakh(p.budgetMax || 0)}, with taxes and registration` })}
          <Field label="Move in by" htmlFor="moveInBy"><Input id="moveInBy" type="date" required value={p.moveInBy} onChange={(e) => set("moveInBy", e.target.value)} /></Field></div>
        <fieldset><legend className="mb-1 font-semibold">Amenities you want</legend><div className="flex flex-wrap gap-2">{AMENITY_KEYS.map((k) => <Choice key={k} checked={p.amenities.includes(k)} onChange={() => set("amenities", flip(p.amenities, k))}>{AMENITIES[k]}</Choice>)}</div></fieldset>
        <fieldset><legend className="mb-1 font-semibold">Lowest grade you accept</legend><div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{MATERIAL_KEYS.map((k) => <Field key={k} label={<span className="font-normal">{MATERIALS[k].label}</span>} htmlFor={`m-${k}`}><Select id={`m-${k}`} value={p.materials[k] ?? ""} onChange={(e) => { const m = { ...p.materials }; if (e.target.value) m[k] = e.target.value as Tier; else delete m[k]; set("materials", m); }}><option value="">Any</option>{TIERS.map((t) => <option key={t} value={t}>{TIER_LABEL[t]}: {MATERIALS[k][t]}</option>)}</Select></Field>)}</div></fieldset>
      </Card>
      <Card className="space-y-5">
        <div><h2 className="text-xl">The loan you can afford</h2><p className="mt-1 text-muted">Leave the income at 0 to skip this. Only you can see these numbers.</p></div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">{number("monthlyIncome", "Monthly income (₹)")}{number("existingEmi", "Loans you pay now (₹ a month)")}{number("downPayment", "Your own savings for this (₹)")}{number("loanRatePct", "Interest rate (% a year)", { step: 0.05, max: 25 })}{number("loanYears", "Years to pay back", { max: 30 })}</div>
        {loan && <Notice tone={limit.limitedBy === "loan" ? "score" : "good"} title={`You can afford about ${formatLakh(loan.maxHome)}`}>A payment of {formatINR(loan.maxEmi)} a month gives a loan of {formatLakh(loan.maxLoan)}. {limit.limitedBy === "loan" ? `This is lower than your budget, so we search up to ${formatLakh(limit.amount)}.` : "Your budget is within this."}</Notice>}
        <Choice checked={p.registerInWomansName} onChange={(e) => set("registerInWomansName", e.target.checked)}>Register in a woman&apos;s name (lower stamp duty)</Choice>
      </Card>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button type="submit" tone="buyer" busy={busy} disabled={p.bhk.length === 0 || p.localities.length === 0}>Save and see my matches</Button>
      {(p.bhk.length === 0 || p.localities.length === 0) && <p className="text-muted">Choose at least one size and one area.</p>}
    </form>
  );
}
function Load() {
  const { data, error } = useApi<ProfileResult>("/me/profile");
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  return data ? <ProfileForm initial={data.profile} /> : <Loading />;
}
export default function ProfilePage() { return <Only role="buyer"><Page title="What you need" intro="We score every flat against this and email you when a good one appears."><Load /></Page></Only>; }
