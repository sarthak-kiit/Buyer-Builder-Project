"use client";
import type { DemandReport } from "@homefinder/core";
import { Only } from "@/components/session";
import { Card, Loading, Notice, Page } from "@/components/ui";
import { useApi } from "@/lib/api";
import { plural } from "@/lib/format";

interface Row { label: string; buyers: number; flats: number; views?: number }
const Bar = ({ n, max, cls }: { n: number; max: number; cls: string }) => <div className="flex h-5 items-center gap-2"><div aria-hidden className={`h-3 rounded-r-sm ${cls}`} style={{ width: n ? `max(3px, ${(n / max) * 82}%)` : 0 }} /><span className="text-sm tabular-nums">{n}</span></div>;

/** Two bars in each row share one scale, so a long blue bar over a short orange one means people want more than there is. */
function Demand({ title, first, rows }: { title: string; first: string; rows: Row[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.buyers, r.flats]));
  const views = rows.some((r) => r.views !== undefined);
  return (
    <Card>
      <h2 className="mb-3 text-xl">{title}</h2>
      <table className="w-full text-left">
        <thead><tr className="border-b border-ink text-sm"><th className="w-36 py-2 pr-3">{first}</th><th className="py-2"><span className="mr-4 inline-flex items-center gap-1.5"><span aria-hidden className="size-3 rounded-xs bg-buyer" />Buyers who want it</span><span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-3 rounded-xs bg-builder" />Live flats</span></th>{views && <th className="w-16 py-2 text-right">Views</th>}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.label} title={`${r.label}: ${plural(r.buyers, "buyer")}, ${plural(r.flats, "live flat")}${r.views === undefined ? "" : `, ${plural(r.views, "view")}`}`} className="border-b border-line last:border-0 hover:bg-paper"><th scope="row" className="py-2 pr-3 font-normal">{r.label}</th><td className="py-1.5"><Bar n={r.buyers} max={max} cls="bg-buyer" /><Bar n={r.flats} max={max} cls="bg-builder" /></td>{views && <td className="py-2 text-right tabular-nums text-muted">{r.views}</td>}</tr>)}</tbody>
      </table>
    </Card>
  );
}
function Report() {
  const { data, error } = useApi<DemandReport>("/admin/report");
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  const areas = [...data.byLocality].sort((a, b) => b.buyersWant - a.buyersWant || b.liveFlats - a.liveFlats);
  return <div className="space-y-5">
    <p className="text-lg"><strong>{plural(data.buyers, "buyer")}</strong> told us what they need, and <strong>{plural(data.liveFlats, "flat")}</strong> {data.liveFlats === 1 ? "is" : "are"} live.</p>
    <Demand title="By area" first="Area" rows={areas.map((r) => ({ label: r.locality, buyers: r.buyersWant, flats: r.liveFlats, views: r.views }))} />
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Demand title="By size" first="Size" rows={data.byBhk.filter((r) => r.bhk <= 4 || r.buyersWant || r.liveFlats).map((r) => ({ label: `${r.bhk} BHK`, buyers: r.buyersWant, flats: r.liveFlats }))} />
      <Demand title="By price" first="Price" rows={data.byBudget.map((r) => ({ label: r.label, buyers: r.buyersWant, flats: r.liveFlats }))} />
    </div>
    <p className="text-sm text-muted">A buyer who chose three areas counts once in each of them.</p>
  </div>;
}
export default function ReportPage() { return <Only role="admin"><Page title="What buyers want" intro="Where people look for flats, and where flats are."><Report /></Page></Only>; }
