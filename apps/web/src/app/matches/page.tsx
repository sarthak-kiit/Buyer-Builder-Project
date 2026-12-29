"use client";
import { useState } from "react";
import { formatINR, formatLakh, type MatchesResult } from "@homefinder/core";
import { FlatTile } from "@/components/flat";
import { FlatMap } from "@/components/map";
import { Only } from "@/components/session";
import { ButtonLink, Empty, Loading, Notice, Page } from "@/components/ui";
import { useApi } from "@/lib/api";
import { plural } from "@/lib/format";

function Matches() {
  const { data, error } = useApi<MatchesResult>("/me/matches");
  const [on, setOn] = useState<string | null>(null);
  if (error?.code === "profile_missing") return <Empty title="Tell us what you need first" action={<ButtonLink href="/profile" tone="buyer">Start</ButtonLink>}>It takes about two minutes. Then every flat gets a score out of 100 for you.</Empty>;
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading label="Scoring the flats" />;
  const { matches, skipped, budget } = data;
  return (
    <div className="space-y-5">
      <p className="text-muted">Searching up to {formatLakh(budget.amount)}{budget.limitedBy === "loan" ? ", the most your loan allows" : ""}. Left out: {plural(skipped.bhk, "flat")} of another size and {skipped.budget} over your budget.</p>
      {matches.length === 0 ? <Empty title="No flat fits yet" action={<ButtonLink href="/profile" kind="outline">Change my needs</ButtonLink>}>We will email you when one does.</Empty> : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2">{matches.map((m) => <div key={m.flat.id} id={`flat-${m.flat.id}`} className="grid" onMouseEnter={() => setOn(m.flat.id)}><FlatTile flat={m.flat} score={m.result} total={m.myPrice.total} allIn={m.myPrice.breakdown.allIn} source={m.myPrice.source} highlight={on === m.flat.id}>{m.myPrice.emi ? <p className="text-sm text-muted">About {formatINR(m.myPrice.emi)} a month on a loan</p> : null}</FlatTile></div>)}</div>
          <div className="order-first h-72 lg:sticky lg:top-4 lg:order-none lg:h-[calc(100dvh-2rem)]"><FlatMap className="h-full" pins={matches.map((m) => ({ id: m.flat.id, lat: m.flat.lat, lng: m.flat.lng, label: String(m.result.score), title: `${m.flat.bhk} BHK, ${m.flat.projectName}, score` }))} selected={on} onSelect={(id) => { setOn(id); document.getElementById(`flat-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }} /></div>
        </div>
      )}
    </div>
  );
}
export default function MatchesPage() { return <Only role="buyer"><Page wide title="Your matches" intro="Best fit first. The score counts budget, area, materials, amenities, builder trust and move-in date." actions={<ButtonLink href="/profile" kind="outline">Change my needs</ButtonLink>}><Matches /></Page></Only>; }
