"use client";
import Link from "next/link";
import { useState } from "react";
import { formatINR, type IssueStatus, type IssueView, type ReservationStatus, type ReservationView } from "@homefinder/core";
import { SOURCE_TEXT } from "@/components/flat";
import { Only, useMe } from "@/components/session";
import { Badge, Button, Card, Choice, Empty, Field, Input, Loading, Notice, Page, Textarea, type Tone } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { plural, showDate, showDateTime, statusText } from "@/lib/format";

const TONE: Record<ReservationStatus, Tone> = { held: "score", confirmed: "good", handed_over: "good", cancelled: "neutral", expired: "neutral" };
const ISSUE: Record<IssueStatus, [string, Tone]> = { open: ["Waiting for the builder", "score"], accepted: ["Builder accepted", "bad"], disputed: ["Waiting for the admin", "score"], upheld: ["Promise broken", "bad"], dismissed: ["Not a broken promise", "neutral"] };

function HandoverCheck({ r, done }: { r: ReservationView; done: () => void }) {
  const [broken, setBroken] = useState<Record<string, { received: string; note: string }>>({});
  const { busy, error, run } = useAction();
  const n = Object.keys(broken).length;
  const edit = (k: string, v: Partial<{ received: string; note: string }>) => setBroken((b) => ({ ...b, [k]: { ...b[k]!, ...v } }));
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/reservations/${r.id}/handover-check`, { broken: Object.entries(broken).map(([itemKey, v]) => ({ itemKey, ...v })) }); done(); }); }}>
      <div><h3 className="text-lg">Check the flat against the form</h3><p className="text-muted">Mark each item that is different from the promise. You can send this once.</p></div>
      <ul className="divide-y divide-line border-y border-line">{r.promised.map((p) => { const b = broken[p.itemKey]; return (
        <li key={p.itemKey} className="py-2"><div className="flex flex-wrap items-center justify-between gap-2"><p><span className="text-muted">{p.label}:</span> <strong>{p.value}</strong></p>
          <Choice checked={!!b} onChange={() => setBroken((o) => { const next = { ...o }; if (b) delete next[p.itemKey]; else next[p.itemKey] = { received: "", note: "" }; return next; })}>Different</Choice></div>
          {b && <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="What you received" htmlFor={`${r.id}-${p.itemKey}`}><Input id={`${r.id}-${p.itemKey}`} required maxLength={200} value={b.received} onChange={(e) => edit(p.itemKey, { received: e.target.value })} /></Field><Field label="Note" htmlFor={`${r.id}-${p.itemKey}-n`}><Input id={`${r.id}-${p.itemKey}-n`} maxLength={1000} value={b.note} onChange={(e) => edit(p.itemKey, { note: e.target.value })} /></Field></div>}
        </li>); })}</ul>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button type="submit" tone="buyer" busy={busy}>{n ? `Report ${plural(n, "difference")}` : "Everything is as promised"}</Button>
    </form>
  );
}
function ReviewForm({ id, done }: { id: string; done: () => void }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const { busy, error, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/reservations/${id}/review`, { stars, comment }); done(); }); }}>
      <fieldset><legend className="mb-1 text-lg font-semibold">Review the builder</legend><div className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5].map((n) => <Choice key={n} type="radio" name={`stars-${id}`} required checked={stars === n} onChange={() => setStars(n)}>{plural(n, "star")}</Choice>)}</div></fieldset>
      <Field label="Comment" htmlFor={`c-${id}`} hint="Everyone can read this. Do not write names or phone numbers."><Textarea id={`c-${id}`} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button type="submit" tone="buyer" busy={busy} disabled={stars === 0}>Send review</Button>
    </form>
  );
}
function Issue({ issue, builder, done }: { issue: IssueView; builder: boolean; done: () => void }) {
  const [reply, setReply] = useState("");
  const { busy, error, run } = useAction();
  const [text, tone] = ISSUE[issue.status];
  const send = (accept: boolean) => run(async () => { await api("POST", `/issues/${issue.id}/reply`, { accept, reply }); done(); });
  return (
    <li className="space-y-2 border-t border-line py-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{issue.label}</p><Badge tone={tone}>{text}</Badge></div>
      <p>Promised <strong>{issue.promised}</strong>, received <strong>{issue.received}</strong>.{issue.note && ` ${issue.note}`}</p>
      {issue.builderReply && <p className="text-muted">Builder: {issue.builderReply}</p>}{issue.decisionNote && <p className="text-muted">Admin: {issue.decisionNote}</p>}
      {builder && issue.status === "open" && <div className="space-y-2"><Field label="Your reply" htmlFor={`i-${issue.id}`} hint="If you dispute this, the admin decides."><Input id={`i-${issue.id}`} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>{error && <Notice tone="bad">{error.message}</Notice>}<div className="flex gap-2"><Button small tone="builder" disabled={busy} onClick={() => send(true)}>Accept, it is our mistake</Button><Button small kind="outline" disabled={busy} onClick={() => send(false)}>Dispute</Button></div></div>}
    </li>
  );
}
function Reservation({ r, reload }: { r: ReservationView; reload: () => void }) {
  const builder = useMe()!.role === "builder";
  const { busy, error, run } = useAction();
  const act = (action: "cancel" | "confirm" | "handover", ask?: string) => { if (ask && !window.confirm(ask)) return; void run(async () => { await api("PATCH", `/reservations/${r.id}`, { action }); reload(); }); };
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-xl"><Link href={`/flats/${r.flat.id}`} className="hover:underline">{r.flat.bhk} BHK, {r.flat.projectName} {r.flat.unitLabel}</Link></h2><p className="text-muted">{r.flat.locality}. {builder ? "Buyer" : "Builder"}: {r.contact}. Reserved {showDate(r.createdAt)}</p></div>
        <Badge tone={TONE[r.status]}>{statusText(r.status)}</Badge>
      </div>
      <p><strong className="text-lg money">{formatINR(r.price)}</strong> to the builder ({SOURCE_TEXT[r.priceSource].toLowerCase()}), <span className="money">{formatINR(r.allIn)}</span> full cost</p>
      {r.heldUntil && <Notice tone="score">{builder ? "Confirm" : "The builder must confirm"} before {showDateTime(r.heldUntil)}, or the hold ends.</Notice>}
      {error && <Notice tone="bad">{error.message}</Notice>}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {builder && r.status === "held" && <Button tone="builder" disabled={busy} onClick={() => act("confirm")}>Confirm reservation</Button>}
        {builder && r.status === "confirmed" && <Button tone="builder" disabled={busy} onClick={() => act("handover", "Has the buyer received the keys? This cannot be undone.")}>Mark as handed over</Button>}
        {(r.status === "held" || (r.status === "confirmed" && !builder)) && <Button kind="outline" disabled={busy} onClick={() => act("cancel", "Cancel this reservation? The flat goes back on the website.")}>Cancel reservation</Button>}
      </div>
      {!builder && r.status === "handed_over" && !r.checkedAt && <HandoverCheck r={r} done={reload} />}
      {r.checkedAt && r.issues.length === 0 && <Notice tone="good">Everything was as promised on {showDate(r.checkedAt)}.</Notice>}
      {r.issues.length > 0 && <div><h3 className="mb-2 text-lg">Differences found at handover</h3><ul>{r.issues.map((i) => <Issue key={i.id} issue={i} builder={builder} done={reload} />)}</ul></div>}
      {!builder && r.status === "handed_over" && !r.review && <ReviewForm id={r.id} done={reload} />}
      {r.review && <p className="border-t border-line pt-3">Review: <strong>{r.review.stars} of 5 stars</strong>{r.review.comment && `. ${r.review.comment}`}</p>}
      {r.status !== "handed_over" && <details><summary className="font-semibold">What was promised</summary><dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">{r.promised.map((p) => <div key={p.itemKey} className="flex justify-between gap-3"><dt className="text-muted">{p.label}</dt><dd className="text-right">{p.value}</dd></div>)}</dl></details>}
    </Card>
  );
}
function List() {
  const builder = useMe()!.role === "builder";
  const { data, error, reload } = useApi<{ reservations: ReservationView[] }>("/reservations");
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  if (data.reservations.length === 0) return <Empty title="No reservations yet">{builder ? "When a buyer reserves one of your flats, you confirm it here." : "Visit a flat first. After the builder confirms the visit you can reserve it."}</Empty>;
  return <div className="space-y-5">{data.reservations.map((r) => <Reservation key={r.id} r={r} reload={reload} />)}</div>;
}
export default function ReservationsPage() { return <Only role={["buyer", "builder"]}><Page title="Reservations" intro="Practice only. No money is paid."><List /></Page></Only>; }
