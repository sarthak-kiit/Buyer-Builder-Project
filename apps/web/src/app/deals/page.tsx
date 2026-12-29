"use client";
import type { DealView, FlatCard } from "@homefinder/core";
import { DealBox } from "@/components/buyer-actions";
import { Only } from "@/components/session";
import { Card, Empty, Loading, Notice, Page } from "@/components/ui";
import { useApi } from "@/lib/api";

function Deals() {
  const mine = useApi<{ deals: DealView[] }>("/me/deals");
  const flats = useApi<{ flats: FlatCard[] }>("/flats");
  const error = mine.error ?? flats.error;
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!mine.data || !flats.data) return <Loading />;
  const joined = new Set(mine.data.deals.map((d) => d.id));
  const open = [...new Map(flats.data.flats.flatMap((f) => (f.deal && !joined.has(f.deal.id) ? [[f.deal.id, f.deal] as const] : []))).values()];
  const reload = () => { void mine.reload(); void flats.reload(); };
  const list = (deals: DealView[]) => <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{deals.map((d) => <Card key={d.id}><h3 className="mb-2 text-lg">{d.projectName}</h3><DealBox deal={d} onChange={reload} /></Card>)}</div>;
  return <div className="space-y-8">
    <section><h2 className="mb-3 text-xl">Groups you joined</h2>{mine.data.deals.length ? list(mine.data.deals) : <p className="text-muted">None yet.</p>}</section>
    <section><h2 className="mb-3 text-xl">Open to join</h2>{open.length ? list(open) : <Empty title="No other group deals now">Builders open them on projects with several unsold flats.</Empty>}</section>
  </div>;
}
export default function DealsPage() { return <Only role="buyer"><Page title="Group deals" intro="When enough buyers join, the price drops for every member. The discount is taken from the price on the day the deal opened."><Deals /></Page></Only>; }
