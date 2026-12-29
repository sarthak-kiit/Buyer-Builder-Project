"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatINR, formatLakh, type CompareResult, type FlatCard } from "@homefinder/core";
import { useApi } from "@/lib/api";
import { Empty, Field, Loading, Notice, Select, cx } from "./ui";

export function Compare() {
  const params = useSearchParams();
  const router = useRouter();
  const [a, b] = [params.get("a") ?? "", params.get("b") ?? ""];
  const ready = a !== "" && b !== "" && a !== b;
  const { data: list } = useApi<{ flats: FlatCard[] }>("/flats");
  const { data, error } = useApi<CompareResult>(ready ? `/compare?${new URLSearchParams({ a, b })}` : null);
  const pick = (side: "a" | "b", id: string) => { const p = new URLSearchParams(params); p.set(side, id); router.replace(`/compare?${p}`, { scroll: false }); };
  const chooser = (side: "a" | "b", value: string, other: string) => (
    <Field label={side === "a" ? "Flat A" : "Flat B"} htmlFor={`pick-${side}`}><Select id={`pick-${side}`} value={value} onChange={(e) => pick(side, e.target.value)}><option value="">Choose a flat</option>
      {data && !list?.flats.some((f) => f.id === value) && value && <option value={value}>{data[side].projectName} {data[side].unitLabel}</option>}
      {(list?.flats ?? []).filter((f) => f.id !== other).map((f) => <option key={f.id} value={f.id}>{f.bhk} BHK, {f.projectName} {f.unitLabel}, {formatLakh(f.allIn)}</option>)}</Select></Field>
  );
  const diff = data?.comparison.totalDiff ?? 0;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{chooser("a", a, b)}{chooser("b", b, a)}</div>
      {!ready ? <Empty title="Choose two flats">You will see every difference in rupees.</Empty> : error ? <Notice tone="bad">{error.message}</Notice> : !data ? <Loading label="Comparing" /> : <>
        <p className="text-2xl font-semibold" aria-live="polite">{diff === 0 ? "Both cost the same." : <>Flat {diff > 0 ? "B" : "A"} costs <span className="money">{formatINR(Math.abs(diff))}</span> more. This is why:</>}</p>
        <div className="relative overflow-x-auto rounded-card border border-line bg-card">
          <table className="w-full min-w-xl text-left">
            <thead><tr className="border-b-2 border-ink"><th className="p-3">Item</th>{([["A", data.a], ["B", data.b]] as const).map(([n, f]) => <th key={n} className="p-3"><Link href={`/flats/${f.id}`} className="underline underline-offset-4">{n}: {f.projectName} {f.unitLabel}</Link></th>)}<th className="p-3 text-right">B compared to A</th></tr></thead>
            <tbody>{data.comparison.rows.map((r) => <tr key={r.label} className={cx("border-b border-line", r.a !== r.b && "bg-score-soft")}><th scope="row" className="p-3 font-normal text-muted">{r.label}</th><td className="p-3">{r.a}</td><td className="p-3">{r.b}</td><td className={cx("p-3 text-right money", r.diff > 0 ? "font-semibold text-bad" : r.diff < 0 ? "font-semibold text-good" : "text-muted")}>{r.diff === 0 ? "Same" : `${r.diff > 0 ? "+" : ""}${formatINR(r.diff)}`}</td></tr>)}</tbody>
            <tfoot><tr className="text-lg font-bold"><th scope="row" className="p-3">Full cost</th><td className="p-3 money">{formatINR(data.a.allIn)}</td><td className="p-3 money">{formatINR(data.b.allIn)}</td><td className="p-3 text-right money">{diff > 0 ? "+" : ""}{formatINR(diff)}</td></tr></tfoot>
          </table>
        </div>
        <p className="text-sm text-muted">Yellow rows are different. Prices are the ones open to everyone, without your group deals.</p>
      </>}
    </div>
  );
}
