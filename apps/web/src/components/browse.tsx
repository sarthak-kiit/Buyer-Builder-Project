"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AMENITIES, AMENITY_KEYS, LOCALITY_NAMES, formatLakh, type AskResult, type FlatCard } from "@homefinder/core";
import { api, useAction, useApi } from "@/lib/api";
import { plural } from "@/lib/format";
import { FlatTile } from "./flat";
import { FlatMap } from "./map";
import { Button, Choice, Empty, Field, Input, Loading, Notice, Select } from "./ui";

const BUDGETS = [30, 40, 50, 60, 75, 100, 150, 200];

/** The filters live in the address bar, so a search can be shared and the back button works. */
export function Browse() {
  const params = useSearchParams();
  const router = useRouter();
  const { data, error, loading, reload } = useApi<{ flats: FlatCard[] }>(`/flats?${params}`);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AskResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const ask = useAction();

  const set = (key: string, value: string) => { const p = new URLSearchParams(params); if (value) p.set(key, value); else p.delete(key); setAnswer(null); router.replace(`/?${p}`, { scroll: false }); };
  const many = (key: string) => (params.get(key) ?? "").split(",").filter(Boolean);
  const toggle = (key: string, v: string) => { const now = many(key); set(key, (now.includes(v) ? now.filter((x) => x !== v) : [...now, v]).join(",")); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask.run(async () => {
      const r = await api<AskResult>("POST", "/assistant", { question });
      const p = new URLSearchParams();
      const f = r.filters;
      if (f.bhk?.length) p.set("bhk", f.bhk.join());
      if (f.maxPrice) p.set("maxPrice", String(f.maxPrice));
      if (f.localities?.length) p.set("localities", f.localities.join());
      if (f.amenities?.length) p.set("amenities", f.amenities.join());
      if (f.readyOnly) p.set("readyOnly", "1");
      if (p.size) router.replace(`/?${p}`, { scroll: false });
      setAnswer(r);
    });
  };
  const flats = data?.flats ?? [];
  const pick = (id: string) => { setSelected(id); document.getElementById(`flat-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  const max = params.get("maxPrice") ?? "";

  return (
    <>
      <form onSubmit={submit} className="mb-6 max-w-2xl">
        <Field label="Ask in your own words" htmlFor="ask"><div className="flex gap-2"><Input id="ask" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="2 BHK in Patia under 60 lakh with parking" minLength={3} maxLength={300} required /><Button type="submit" tone="buyer" busy={ask.busy}>Find</Button></div></Field>
        <div aria-live="polite" className="mt-3 empty:hidden">{ask.error ? <Notice tone="bad">{ask.error.message}</Notice> : answer && <Notice tone="buyer">{answer.answer}</Notice>}</div>
      </form>

      <section aria-label="Filters" className="mb-6 space-y-4 border-y border-line py-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <fieldset><legend className="mb-1 font-semibold">Size</legend><div className="flex flex-wrap gap-2">{[1, 2, 3, 4].map((n) => <Choice key={n} checked={many("bhk").includes(String(n))} onChange={() => toggle("bhk", String(n))}>{n} BHK</Choice>)}</div></fieldset>
          <Field label="Price up to" htmlFor="max"><Select id="max" value={max} onChange={(e) => set("maxPrice", e.target.value)}><option value="">Any</option>{max && !BUDGETS.includes(Number(max) / 1e5) && <option value={max}>{formatLakh(Number(max))}</option>}{BUDGETS.map((n) => <option key={n} value={n * 1e5}>{formatLakh(n * 1e5)}</option>)}</Select></Field>
          <Field label="Sort by" htmlFor="sort"><Select id="sort" value={params.get("sort") ?? "price"} onChange={(e) => set("sort", e.target.value === "price" ? "" : e.target.value)}><option value="price">Lowest price</option><option value="newest">Newest</option></Select></Field>
          <Choice checked={params.get("readyOnly") === "1"} onChange={(e) => set("readyOnly", e.target.checked ? "1" : "")}>Ready to move in</Choice>
        </div>
        <details open={many("localities").length + many("amenities").length > 0 || undefined}>
          <summary className="font-semibold">Areas and amenities{many("localities").length + many("amenities").length > 0 && ` (${many("localities").length + many("amenities").length} chosen)`}</summary>
          <div className="mt-3 flex flex-wrap gap-2">{LOCALITY_NAMES.map((l) => <Choice key={l} checked={many("localities").includes(l)} onChange={() => toggle("localities", l)}>{l}</Choice>)}</div>
          <div className="mt-3 flex flex-wrap gap-2">{AMENITY_KEYS.map((k) => <Choice key={k} checked={many("amenities").includes(k)} onChange={() => toggle("amenities", k)}>{AMENITIES[k]}</Choice>)}</div>
        </details>
      </section>

      {error ? <Notice tone="bad" title="The flats could not load">{error.message} <Button kind="text" onClick={reload}>Try again</Button></Notice> : !data ? <Loading label="Loading flats" /> : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_30rem]">
          <div aria-busy={loading}>
            <p className="mb-3 text-muted" aria-live="polite">{plural(flats.length, "flat")}</p>
            {flats.length === 0 ? <Empty title="No flat fits all of these filters" action={<Button kind="outline" onClick={() => { setAnswer(null); router.replace("/", { scroll: false }); }}>Clear filters</Button>}>Try a higher price or another area.</Empty>
              : <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">{flats.map((f) => <div key={f.id} id={`flat-${f.id}`} className="grid" onMouseEnter={() => setSelected(f.id)}><FlatTile flat={f} highlight={selected === f.id} /></div>)}</div>}
          </div>
          <div className="order-first h-72 lg:sticky lg:top-4 lg:order-none lg:h-[calc(100dvh-2rem)]"><FlatMap className="h-full" pins={flats.map((f) => ({ id: f.id, lat: f.lat, lng: f.lng, label: formatLakh(f.allIn), title: `${f.bhk} BHK, ${f.projectName}` }))} selected={selected} onSelect={pick} /></div>
        </div>
      )}
    </>
  );
}
