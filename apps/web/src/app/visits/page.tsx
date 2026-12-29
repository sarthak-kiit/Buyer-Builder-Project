"use client";
import Link from "next/link";
import type { VisitStatus, VisitView } from "@homefinder/core";
import { Only, useMe } from "@/components/session";
import { Badge, Button, Card, Empty, Loading, Notice, Page, type Tone } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { showDateTime, statusText } from "@/lib/format";

const TONE: Record<VisitStatus, Tone> = { requested: "score", confirmed: "good", done: "neutral", cancelled: "neutral" };
function Visits() {
  const builder = useMe()!.role === "builder";
  const { data, error, reload } = useApi<{ visits: VisitView[] }>("/visits");
  const act = useAction();
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  if (data.visits.length === 0) return <Empty title="No visits yet">{builder ? "Buyers who ask for a visit appear here." : "Open a flat and choose a day and time."}</Empty>;
  const set = (id: string, status: VisitStatus) => act.run(async () => { await api("PATCH", `/visits/${id}`, { status }); await reload(); });
  return <div className="space-y-3">
    {act.error && <Notice tone="bad">{act.error.message}</Notice>}
    {data.visits.map((v) => {
      const past = new Date(v.slotAt) <= new Date();
      return <Card key={v.id} className="flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-lg font-semibold">{showDateTime(v.slotAt)}</p><p><Link href={`/flats/${v.flat.id}`} className="underline underline-offset-4">{v.flat.bhk} BHK, {v.flat.projectName} {v.flat.unitLabel}</Link>, {v.flat.locality}</p><p className="text-muted">{builder ? <a href={`mailto:${v.contact}`}>{v.contact}</a> : v.contact}</p></div>
        <div className="flex flex-wrap items-center gap-2"><Badge tone={TONE[v.status]}>{statusText(v.status)}</Badge>
          {builder && v.status === "requested" && <Button tone="builder" small disabled={act.busy} onClick={() => set(v.id, "confirmed")}>Confirm</Button>}
          {builder && v.status === "confirmed" && past && <Button tone="builder" small disabled={act.busy} onClick={() => set(v.id, "done")}>Visit took place</Button>}
          {(v.status === "requested" || v.status === "confirmed") && <Button kind="outline" small disabled={act.busy} onClick={() => set(v.id, "cancelled")}>Cancel visit</Button>}
        </div>
      </Card>;
    })}
  </div>;
}
export default function VisitsPage() { return <Only role={["buyer", "builder"]}><Page title="Site visits"><Visits /></Page></Only>; }
