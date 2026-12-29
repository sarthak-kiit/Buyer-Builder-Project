"use client";
import { useState } from "react";
import { formatINR, type AdminQueue, type BuilderProfile } from "@homefinder/core";
import { Bill, RoomPlan } from "@/components/flat";
import { AmenityList, MaterialsTable } from "@/components/flat-page";
import { Only } from "@/components/session";
import { Badge, Button, Card, Empty, Field, Input, Loading, Notice, Page } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { showDateTime } from "@/lib/format";

function Decide({ id, yes, no, noteNeeded, send, done }: { id: string; yes: string; no: string; noteNeeded: boolean; send: (ok: boolean, note: string) => Promise<unknown>; done: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const go = (ok: boolean) => run(async () => { await send(ok, note); await done(); });
  return <div className="space-y-3 border-t border-line pt-4">
    <Field label="Note" htmlFor={`note-${id}`} hint={noteNeeded ? `Needed for "${no}". The builder can read it.` : "Both sides can read it."}><Input id={`note-${id}`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    {error && <Notice tone="bad">{error.message} {error.status === 409 && <Button kind="text" onClick={done}>Load again</Button>}</Notice>}
    <div className="flex flex-wrap gap-2"><Button tone="good" disabled={busy} onClick={() => go(true)}>{yes}</Button><Button kind="outline" disabled={busy || (noteNeeded && !note.trim())} onClick={() => go(false)}>{no}</Button></div>
  </div>;
}
const Builder = ({ b, done }: { b: BuilderProfile; done: () => Promise<void> }) => <Card className="space-y-3"><h3 className="text-lg">{b.companyName}</h3><p>RERA promoter number: <strong>{b.reraPromoterNo}</strong></p><Decide id={b.id} yes="Verify" no="Refuse" noteNeeded send={(approve, note) => api("POST", `/admin/builders/${b.id}/decide`, { approve, note })} done={done} /></Card>;

function Flat({ f, done }: { f: AdminQueue["flats"][number]; done: () => Promise<void> }) {
  const l = f.form.layout;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-lg">{l.bhk} BHK, {f.projectName} {f.unitLabel}</h3><p className="text-muted">{f.builderName}, {f.locality}. RERA {f.reraNo}. Sent {showDateTime(f.submittedAt)}</p></div><Badge tone="score">Version {f.version}</Badge></div>
      {f.warnings.map((w) => <Notice key={w.message} tone="bad" title="Check this price">{w.message}</Notice>)}
      {f.previousTotal !== null && <Notice tone="admin" title={`Changed since the live version (${formatINR(f.previousTotal)} before, ${formatINR(f.breakdown.listTotal)} now)`}>{f.changes.length ? <ul className="list-disc pl-5">{f.changes.map((c) => <li key={c}>{c}</li>)}</ul> : "The answers are the same. Look for new photos."}</Notice>}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3"><RoomPlan rooms={l.rooms} className="w-full" /><p>{l.carpetSqft.toLocaleString("en-IN")} sq ft carpet, {l.bathrooms} bathrooms, {l.balconies} balconies, floor {l.floor} of {l.totalFloors}, {l.facing} facing. {f.form.possession.status === "ready" ? "Ready since" : "Ready by"} {f.form.possession.readyBy}.</p>
          <div className="flex flex-wrap gap-2">{f.photos.map((p, i) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-3 py-2 font-semibold hover:border-ink">{p.kind === "floor_plan" ? "Floor plan" : p.kind === "brochure" ? "Brochure" : `Photo ${i + 1}`}{!p.approved && " (new)"}</a>)}</div></div>
        <Bill price={f.breakdown} />
      </div>
      <details><summary className="font-semibold">Materials and amenities</summary><div className="mt-3 grid grid-cols-1 gap-6 lg:grid-cols-2"><MaterialsTable form={f.form} /><AmenityList form={f.form} /></div></details>
      <Decide id={f.flatId} yes="Approve this version" no="Send back" noteNeeded send={(approve, note) => api("POST", `/admin/flats/${f.flatId}/decide`, { version: f.version, approve, note })} done={done} />
    </Card>
  );
}
function Issue({ i, done }: { i: AdminQueue["issues"][number]; done: () => Promise<void> }) {
  return <Card className="space-y-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-lg">{i.label}: promised {i.promised}, received {i.received}</h3><p className="text-muted">{i.builderName}, {i.projectName} {i.unitLabel}</p></div><Badge tone="score">{i.status === "open" ? "Builder has not answered" : "Builder disputes this"}</Badge></div>
    {i.note && <p>Buyer: {i.note}</p>}{i.builderReply && <p>Builder: {i.builderReply}</p>}
    <Decide id={i.id} yes="Promise was broken" no="Not a broken promise" noteNeeded={false} send={(uphold, note) => api("POST", `/admin/issues/${i.id}/decide`, { uphold, note })} done={done} /></Card>;
}
function Queue() {
  const { data, error, reload } = useApi<AdminQueue>("/admin/queue");
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  if (data.builders.length + data.flats.length + data.issues.length === 0) return <Empty title="Nothing is waiting">New builders, flats and handover reports appear here.</Empty>;
  return <div className="space-y-8">
    {data.builders.length > 0 && <section className="space-y-3"><h2 className="text-xl">Builders to verify ({data.builders.length})</h2>{data.builders.map((b) => <Builder key={b.id} b={b} done={reload} />)}</section>}
    {data.flats.length > 0 && <section className="space-y-3"><h2 className="text-xl">Flats to check ({data.flats.length})</h2>{data.flats.map((f) => <Flat key={`${f.flatId}-${f.version}`} f={f} done={reload} />)}</section>}
    {data.issues.length > 0 && <section className="space-y-3"><h2 className="text-xl">Handover reports ({data.issues.length})</h2>{data.issues.map((i) => <Issue key={i.id} i={i} done={reload} />)}</section>}
  </div>;
}
export default function AdminPage() { return <Only role="admin"><Page title="Waiting for you"><Queue /></Page></Only>; }
