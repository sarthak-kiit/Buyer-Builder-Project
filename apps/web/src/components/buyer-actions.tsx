"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { formatINR, type DealView, type FlatDetail, type MyFlat } from "@homefinder/core";
import { api, useAction, useApi } from "@/lib/api";
import { plural, showDate, showDateTime, statusText } from "@/lib/format";
import { Reasons, SOURCE_TEXT, Score, dealText } from "./flat";
import { useMe } from "./session";
import { Button, ButtonLink, Card, Field, Notice, Select } from "./ui";

/** Hourly slots from 10 am to 5 pm India time, starting tomorrow. */
export function visitDays(now: Date, count = 14): { value: string; label: string }[] {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  return Array.from({ length: count }, (_, i) => { const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + i + 1)); return { value: d.toISOString().slice(0, 10), label: fmt.format(d) }; });
}
const HOURS = [10, 11, 12, 13, 14, 15, 16, 17];
const hourText = (h: number) => `${h > 12 ? h - 12 : h} ${h < 12 ? "am" : "pm"}`;

function VisitForm({ flatId, done }: { flatId: string; done: () => void }) {
  const days = useMemo(() => visitDays(new Date()), []);
  const [day, setDay] = useState(days[0]!.value);
  const [hour, setHour] = useState(11);
  const { busy, error, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", "/visits", { flatId, slotAt: `${day}T${hour}:00:00+05:30` }); done(); }); }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Day" htmlFor="day"><Select id="day" value={day} onChange={(e) => setDay(e.target.value)}>{days.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</Select></Field>
        <Field label="Time" htmlFor="hour"><Select id="hour" value={hour} onChange={(e) => setHour(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}</Select></Field>
      </div>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button type="submit" tone="buyer" busy={busy} className="w-full">Ask for this visit</Button>
    </form>
  );
}

export function DealBox({ deal, onChange }: { deal: DealView; onChange?: () => void }) {
  const me = useMe();
  const { busy, error, run } = useAction();
  const act = (method: "POST" | "DELETE") => run(async () => { await api(method, `/deals/${deal.id}/join`); onChange?.(); });
  const ended = deal.status === "expired";
  return (
    <div className="space-y-3">
      <p className="font-semibold">{dealText(deal)}</p>
      {!ended && <>
        <div role="progressbar" aria-label="Buyers who joined" aria-valuemin={0} aria-valuemax={deal.minBuyers} aria-valuenow={Math.min(deal.members, deal.minBuyers)} className="h-3 overflow-hidden rounded-md bg-good-soft"><div className="h-full bg-good" style={{ width: `${Math.min(100, (deal.members / deal.minBuyers) * 100)}%` }} /></div>
        <p className="text-sm text-muted">{deal.status === "open" ? `Closes ${showDate(deal.closesAt)}. ` : ""}{plural(deal.flatsLeft, "flat")} left in {deal.projectName}. Joining is free and does not reserve a flat.</p>
      </>}
      {error && <Notice tone="bad">{error.message}</Notice>}
      {me?.role === "buyer" && !ended && (deal.joined ? <Button kind="outline" busy={busy} onClick={() => act("DELETE")}>Leave the group</Button> : <Button tone="good" busy={busy} onClick={() => act("POST")}>Join the group</Button>)}
    </div>
  );
}

export function BuyerPanel({ flat }: { flat: FlatDetail }) {
  const me = useMe();
  const router = useRouter();
  const buyer = me?.role === "buyer";
  const { data: mine, error, reload } = useApi<MyFlat>(buyer ? `/me/flats/${flat.id}` : null);
  const { data: deals, reload: reloadDeals } = useApi<{ deals: DealView[] }>(buyer && flat.deal ? "/me/deals" : null);
  const save = useAction();
  const reserve = useAction();
  if (!me) return <Card className="space-y-3"><p>Log in as a buyer to see how well this flat fits you, book a visit or join a group deal.</p><ButtonLink href={`/login?next=/flats/${flat.id}`} tone="buyer" className="w-full">Log in</ButtonLink>{flat.deal && <div className="border-t border-line pt-4"><DealBox deal={flat.deal} /></div>}</Card>;
  if (!buyer) return flat.deal ? <Card><DealBox deal={flat.deal} /></Card> : null;
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!mine) return <Card><p className="text-muted">Working out your price...</p></Card>;

  const deal = deals?.deals.find((d) => d.id === flat.deal?.id) ?? flat.deal;
  const refresh = () => { void reload(); void reloadDeals(); router.refresh(); };
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-sm text-muted">Your full cost</p><p className="text-3xl font-bold money">{formatINR(mine.price.breakdown.allIn)}</p><p className="text-sm text-muted">{SOURCE_TEXT[mine.price.source]}{mine.price.emi ? <>, about {formatINR(mine.price.emi)} a month on a loan</> : null}</p></div>
          {mine.score && <Score value={mine.score.score} />}
        </div>
        {mine.score ? <Reasons score={mine.score} /> : <p className="text-sm text-muted">{mine.price.emi === null ? <><Link href="/profile" className="underline">Tell us what you need</Link> to see a match score.</> : <>This flat does not fit your size or budget. <Link href="/profile" className="underline">Change your needs</Link></>}</p>}
        <Button kind="outline" className="w-full" busy={save.busy} aria-pressed={mine.saved} onClick={() => save.run(async () => { await api(mine.saved ? "DELETE" : "PUT", `/me/saved/${flat.id}`); await reload(); })}>{mine.saved ? "Saved. Remove" : "Save, and email me if the price drops"}</Button>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
      </Card>

      {mine.reservation ? <Notice tone="good" title="You reserved this flat">Status: {statusText(mine.reservation.status)}. <Link className="underline" href="/reservations">Open reservations</Link></Notice> : flat.status === "live" && (
        <Card className="space-y-4">
          <div><h2 className="text-xl">Visit, then reserve</h2><p className="mt-1 text-sm text-muted">Practice only. No money is paid.</p></div>
          {mine.visit ? <Notice tone={mine.visit.status === "requested" ? "score" : "good"} title={`Visit ${mine.visit.status}`}>{showDateTime(mine.visit.slotAt)}. <Link className="underline" href="/visits">Change</Link></Notice> : <VisitForm flatId={flat.id} done={reload} />}
          {mine.visit && <><Button tone="good" className="w-full" disabled={!mine.canReserve} busy={reserve.busy} onClick={() => reserve.run(async () => { await api("POST", "/reservations", { flatId: flat.id }); router.push("/reservations"); })}>Reserve for 48 hours</Button>{mine.blocked && <p className="text-sm text-muted">{mine.blocked}</p>}</>}
          {reserve.error && <Notice tone="bad">{reserve.error.message}</Notice>}
        </Card>
      )}
      {deal && <Card><DealBox deal={deal} onChange={refresh} /></Card>}
    </div>
  );
}
