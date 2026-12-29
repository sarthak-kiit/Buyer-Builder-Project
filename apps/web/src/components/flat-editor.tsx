"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ChangeEvent } from "react";
import {
  AMENITIES, AMENITY_KEYS, AMENITY_STATUSES, AMENITY_STATUS_LABEL, FACINGS, MATERIALS, MATERIAL_KEYS, ROOM_KINDS, TIERS, checkForm, formatINR, priceFlat,
  type BuilderFlat, type FlatDraft, type FlatForm, type FormProblem, type Photo, type PhotoKind, type UploadForm,
} from "@homefinder/core";
import { api, useAction, type ApiFailure } from "@/lib/api";
import { plural, showDate, statusText } from "@/lib/format";
import { Bill } from "./flat";
import { Badge, Button, Card, Choice, Field, Input, Notice, Select, cx, type Tone } from "./ui";

const STEPS = ["Layout", "Materials", "Amenities", "Price"] as const;
const VERSION_TONE: Record<string, Tone> = { draft: "neutral", pending: "score", approved: "good", rejected: "bad", superseded: "neutral" };
const MAX_BYTES = 8 * 1024 * 1024;
type Room = NonNullable<NonNullable<FlatDraft["layout"]>["rooms"]>[number];
const num = (e: ChangeEvent<HTMLInputElement>) => (Number.isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber);

function Problems({ list }: { list: FormProblem[] }) {
  if (list.length === 0) return null;
  return <Notice tone="score" title={`${plural(list.length, "thing")} to fix in this step`}><ul className="list-disc pl-5">{list.map((p) => <li key={p.path + p.message}>{p.message}</li>)}</ul></Notice>;
}

function LayoutStep({ form, set, fixedLabel }: { form: FlatDraft; set: (f: FlatDraft) => void; fixedLabel: boolean }) {
  const l = form.layout ?? {};
  const edit = (v: Partial<typeof l>) => set({ ...form, layout: { ...l, ...v } });
  const number = (k: "bhk" | "carpetSqft" | "bathrooms" | "balconies" | "floor" | "totalFloors", label: string, hint?: string) => <Field label={label} htmlFor={k} hint={hint}><Input id={k} type="number" min={0} step={1} value={l[k] ?? ""} onChange={(e) => edit({ [k]: num(e) })} /></Field>;
  const rooms: Room[] = l.rooms ?? [];
  const room = (i: number, v: Partial<Room>) => edit({ rooms: rooms.map((r, n) => (n === i ? { ...r, ...v } : r)) });
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Flat number" htmlFor="unitLabel" hint={fixedLabel ? "Cannot change after approval" : undefined}><Input id="unitLabel" maxLength={20} disabled={fixedLabel} value={l.unitLabel ?? ""} onChange={(e) => edit({ unitLabel: e.target.value })} /></Field>
        {number("bhk", "BHK")}{number("carpetSqft", "Carpet area (sq ft)", "Space inside the walls, without balconies")}{number("bathrooms", "Bathrooms")}{number("balconies", "Balconies")}
        <Field label="Facing" htmlFor="facing"><Select id="facing" value={l.facing ?? ""} onChange={(e) => edit({ facing: (e.target.value || undefined) as FlatForm["layout"]["facing"] | undefined })}><option value="">Choose</option>{FACINGS.map((f) => <option key={f}>{f}</option>)}</Select></Field>
        {number("floor", "Floor", "Ground floor is 0")}{number("totalFloors", "Floors in the building")}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Construction" htmlFor="status"><Select id="status" value={form.possession?.status ?? ""} onChange={(e) => set({ ...form, possession: { ...form.possession, status: (e.target.value || undefined) as FlatForm["possession"]["status"] | undefined } })}><option value="">Choose</option><option value="ready">Ready</option><option value="under_construction">Under construction</option></Select></Field>
        <Field label={form.possession?.status === "ready" ? "Ready since" : "Ready by"} htmlFor="readyBy"><Input id="readyBy" type="date" value={form.possession?.readyBy ?? ""} onChange={(e) => set({ ...form, possession: { ...form.possession, readyBy: e.target.value || undefined } })} /></Field>
      </div>
      <fieldset>
        <legend className="mb-2 font-semibold">Rooms</legend>
        <div className="space-y-3">{rooms.map((r, i) => (
          <div key={i} className="grid grid-cols-2 items-end gap-2 border-b border-line pb-3 sm:grid-cols-[2fr_1.5fr_1fr_1fr_auto]">
            <Input aria-label={`Room ${i + 1} name`} placeholder="Name" maxLength={40} value={r.name ?? ""} onChange={(e) => room(i, { name: e.target.value })} />
            <Select aria-label={`Room ${i + 1} type`} value={r.kind ?? ""} onChange={(e) => room(i, { kind: (e.target.value || undefined) as Room["kind"] })}><option value="">Type</option>{ROOM_KINDS.map((k) => <option key={k} value={k}>{statusText(k)}</option>)}</Select>
            <Input aria-label={`Room ${i + 1} length in feet`} placeholder="Length ft" type="number" min={1} step={0.1} value={r.lengthFt ?? ""} onChange={(e) => room(i, { lengthFt: num(e) })} />
            <Input aria-label={`Room ${i + 1} width in feet`} placeholder="Width ft" type="number" min={1} step={0.1} value={r.widthFt ?? ""} onChange={(e) => room(i, { widthFt: num(e) })} />
            <Button kind="text" aria-label={`Remove room ${i + 1}`} onClick={() => edit({ rooms: rooms.filter((_, n) => n !== i) })}>Remove</Button>
          </div>))}</div>
        <Button kind="outline" className="mt-3" disabled={rooms.length >= 25} onClick={() => edit({ rooms: [...rooms, {}] })}>Add a room</Button>
      </fieldset>
    </div>
  );
}
function MaterialsStep({ form, set }: { form: FlatDraft; set: (f: FlatDraft) => void }) {
  return <div className="space-y-5">{MATERIAL_KEYS.map((k) => { const m = form.materials?.[k] ?? {}; const edit = (v: Partial<typeof m>) => set({ ...form, materials: { ...form.materials, [k]: { extraCost: 0, ...m, ...v } } }); return (
    <fieldset key={k} className="border-b border-line pb-5 last:border-0"><legend className="mb-2 font-semibold">{MATERIALS[k].label}</legend>
      <div className="flex flex-wrap items-end gap-2">{TIERS.map((t) => <Choice key={t} type="radio" name={k} checked={m.tier === t} onChange={() => edit({ tier: t })}>{MATERIALS[k][t]}</Choice>)}
        <div className="w-44"><Field label={<span className="text-sm font-normal">Extra cost (₹)</span>} htmlFor={`mc-${k}`}><Input id={`mc-${k}`} type="number" min={0} step={1} value={m.extraCost ?? ""} onChange={(e) => edit({ extraCost: num(e) })} /></Field></div></div>
    </fieldset>); })}</div>;
}
function AmenitiesStep({ form, set }: { form: FlatDraft; set: (f: FlatDraft) => void }) {
  return <div className="space-y-5">{AMENITY_KEYS.map((k) => { const a = form.amenities?.[k] ?? {}; return (
    <fieldset key={k} className="border-b border-line pb-5 last:border-0"><legend className="mb-2 font-semibold">{AMENITIES[k]}</legend>
      <div className="flex flex-wrap items-end gap-2">{AMENITY_STATUSES.map((s) => <Choice key={s} type="radio" name={k} checked={a.status === s} onChange={() => set({ ...form, amenities: { ...form.amenities, [k]: { status: s, extraCost: s === "extra" ? (a.extraCost ?? 0) : 0 } } })}>{AMENITY_STATUS_LABEL[s]}</Choice>)}
        {a.status === "extra" && <div className="w-44"><Field label={<span className="text-sm font-normal">Cost (₹)</span>} htmlFor={`ac-${k}`}><Input id={`ac-${k}`} type="number" min={0} step={1} value={a.extraCost ?? ""} onChange={(e) => set({ ...form, amenities: { ...form.amenities, [k]: { ...a, extraCost: num(e) } } })} /></Field></div>}</div>
    </fieldset>); })}</div>;
}
function PriceStep({ form, set }: { form: FlatDraft; set: (f: FlatDraft) => void }) {
  const p = form.price ?? {};
  const edit = (v: Partial<typeof p>) => set({ ...form, price: { otherCharges: [], ...p, ...v } });
  const other = p.otherCharges ?? [];
  return (
    <div className="space-y-6">
      <div className="max-w-xs"><Field label="Rate per sq ft of carpet area (₹)" htmlFor="rate"><Input id="rate" type="number" min={500} step={1} value={p.ratePerSqft ?? ""} onChange={(e) => edit({ ratePerSqft: num(e) })} /></Field></div>
      <fieldset><legend className="mb-2 font-semibold">Every other charge</legend><p className="mb-3 text-muted">For example electricity connection, maintenance deposit or club membership.</p>
        <div className="space-y-2">{other.map((c, i) => <div key={i} className="grid grid-cols-[1fr_9rem_auto] gap-2"><Input aria-label={`Charge ${i + 1} name`} maxLength={60} value={c.label} onChange={(e) => edit({ otherCharges: other.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)) })} /><Input aria-label={`Charge ${i + 1} amount`} type="number" min={0} step={1} value={c.amount} onChange={(e) => edit({ otherCharges: other.map((x, n) => (n === i ? { ...x, amount: num(e) ?? 0 } : x)) })} /><Button kind="text" aria-label={`Remove charge ${i + 1}`} onClick={() => edit({ otherCharges: other.filter((_, n) => n !== i) })}>Remove</Button></div>)}</div>
        <Button kind="outline" className="mt-3" disabled={other.length >= 12} onClick={() => edit({ otherCharges: [...other, { label: "New charge", amount: 0 }] })}>Add a charge</Button></fieldset>
      <Choice checked={p.noHiddenCharges === true} onChange={(e) => edit({ noHiddenCharges: e.target.checked })}>I promise there are no charges beyond this list</Choice>
    </div>
  );
}

const PHOTO_TEXT: Record<PhotoKind, string> = { floor_plan: "Floor plan", photo: "Photo", brochure: "Brochure" };
const ACCEPT: Record<PhotoKind, string> = { photo: "image/jpeg,image/png,image/webp", floor_plan: "image/jpeg,image/png,image/webp,application/pdf", brochure: "application/pdf" };
function Files({ flat, done, locked }: { flat: BuilderFlat; done: () => Promise<void>; locked: boolean }) {
  const { busy, error, run } = useAction();
  const upload = (kind: PhotoKind) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    void run(async () => {
      if (file.size > MAX_BYTES) throw new Error("The file is larger than 8 MB");
      const { photo, upload } = await api<{ photo: Photo; upload: UploadForm }>("POST", `/builder/flats/${flat.id}/photos`, { kind, contentType: file.type, sizeBytes: file.size });
      const body = new FormData();
      for (const [k, v] of Object.entries(upload.fields)) body.append(k, v);
      body.append("file", file);
      const ok = await fetch(upload.url, { method: "POST", body }).then((r) => r.ok, () => false);
      if (!ok) { await api("DELETE", `/builder/flats/${flat.id}/photos/${photo.id}`).catch(() => {}); throw new Error("The upload failed. Try again."); }
      await done();
    });
  };
  return (
    <Card className="space-y-3">
      <div><h2 className="text-xl">Floor plan and photos</h2><p className="mt-1 text-sm text-muted">Buyers see new files after the next approval. Up to 8 MB each.</p></div>
      {flat.photos.length > 0 && <ul className="divide-y divide-line border-y border-line">{flat.photos.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-2"><a href={p.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">{PHOTO_TEXT[p.kind]}</a><span className="flex items-center gap-2"><Badge tone={p.approved ? "good" : "neutral"}>{p.approved ? "Shown" : "Not shown yet"}</Badge>{!locked && <Button kind="text" disabled={busy} aria-label={`Delete ${PHOTO_TEXT[p.kind].toLowerCase()}`} onClick={() => run(async () => { await api("DELETE", `/builder/flats/${flat.id}/photos/${p.id}`); await done(); })}>Delete</Button>}</span></li>)}</ul>}
      {error && <Notice tone="bad">{error.message}</Notice>}
      {!locked && <div className="flex flex-wrap gap-2">{(["floor_plan", "photo", "brochure"] as const).map((k) => <label key={k} className={cx("inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-line px-3 font-semibold hover:border-ink has-focus-visible:outline-3 has-focus-visible:outline-buyer", busy && "opacity-50")}>Add {PHOTO_TEXT[k].toLowerCase()}<input type="file" className="sr-only" disabled={busy} accept={ACCEPT[k]} onChange={upload(k)} /></label>)}</div>}
    </Card>
  );
}
function Offer({ flat, done }: { flat: BuilderFlat; done: () => Promise<void> }) {
  const [price, setPrice] = useState<number | undefined>(flat.offer?.price);
  const [end, setEnd] = useState(flat.offer?.endsAt.slice(0, 10) ?? "");
  const { busy, error, run } = useAction();
  if (flat.status !== "live" || flat.liveTotal === null) return null;
  return (
    <Card className="space-y-3">
      <h2 className="text-xl">Special offer</h2>
      <p className="text-sm text-muted">Normal price {formatINR(flat.liveTotal)}. {plural(flat.saves, "buyer")} saved this flat and will get an email.</p>
      {flat.offer && <Notice tone="good">{formatINR(flat.offer.price)} until {showDate(flat.offer.endsAt)}</Notice>}
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("PUT", `/builder/flats/${flat.id}/offer`, { price, endsAt: `${end}T23:59:00+05:30` }); await done(); }); }}>
        <Field label="Offer price (₹)" htmlFor="offer"><Input id="offer" type="number" min={1} step={1} required value={price ?? ""} onChange={(e) => setPrice(num(e))} /></Field>
        <Field label="Last day" htmlFor="offerEnd"><Input id="offerEnd" type="date" required value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        {error && <Notice tone="bad">{error.message}</Notice>}
        <div className="flex gap-2"><Button type="submit" tone="builder" busy={busy}>Save offer</Button>{flat.offer && <Button kind="outline" disabled={busy} onClick={() => run(async () => { await api("PUT", `/builder/flats/${flat.id}/offer`, { price: null }); setPrice(undefined); setEnd(""); await done(); })}>End offer</Button>}</div>
      </form>
    </Card>
  );
}
function Copy({ flat }: { flat: BuilderFlat }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const { busy, error, run } = useAction();
  const labels = text.split(",").map((s) => s.trim()).filter(Boolean);
  return (
    <Card><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/builder/flats/${flat.id}/copy`, { unitLabels: labels }); router.push("/builder"); }); }}>
      <div><h2 className="text-xl">Copy to similar flats</h2><p className="mt-1 text-sm text-muted">Each copy starts as a draft with the same answers and files.</p></div>
      <Field label="New flat numbers" htmlFor="copies" hint="With commas between them, for example A-302, A-303"><Input id="copies" required value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button type="submit" kind="outline" busy={busy} disabled={labels.length === 0}>{labels.length ? `Make ${plural(labels.length, "copy", "copies")}` : "Make copies"}</Button>
    </form></Card>
  );
}

export function FlatEditor({ flat, reload }: { flat: BuilderFlat; reload: () => Promise<void> }) {
  const [form, setForm] = useState<FlatDraft>(flat.version.form);
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState(0);
  const [serverProblems, setServerProblems] = useState<FormProblem[] | null>(null);
  const { busy, error, run } = useAction();
  const locked = flat.status === "reserved" || flat.status === "handed_over";
  const check = checkForm(form);
  const photoProblems = flat.photos.some((p) => p.kind === "floor_plan") ? [] : flat.problems.filter((p) => p.path === "photos.floor_plan");
  const problems = serverProblems ?? [...(check.ok ? [] : check.problems), ...photoProblems];
  const here = problems.filter((p) => p.step === step + 1);
  useEffect(() => { if (!dirty) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);

  const change = (f: FlatDraft) => { setForm(f); setDirty(true); setServerProblems(null); };
  const save = async () => { await api("PUT", `/builder/flats/${flat.id}`, { form }); setDirty(false); };
  const saveOnly = () => run(async () => { await save(); await reload(); });
  const submit = () => run(async () => {
    if (dirty) await save();
    try { await api("POST", `/builder/flats/${flat.id}/submit`, {}); }
    catch (e) { const p = (e as ApiFailure).problems; if (p?.length) { setServerProblems(p); setStep(p[0]!.step - 1); } throw e; }
    finally { await reload(); }
  });
  const canSubmit = problems.length === 0 && (dirty || flat.version.status === "draft");
  const props = { form, set: change };
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-5">
        {locked && <Notice tone="score" title="A buyer has this flat">The form is locked until the reservation ends.</Notice>}
        {flat.version.status === "rejected" && <Notice tone="bad" title="The admin asked for a change">{flat.version.reviewNote}</Notice>}
        {flat.version.status === "pending" && !dirty && <Notice tone="score" title="Waiting for the admin">If you change something now, you need to submit again.</Notice>}
        {flat.version.status !== "approved" && flat.liveVersion !== null && flat.liveTotal !== null && <Notice tone="builder">Buyers still see version {flat.liveVersion} at {formatINR(flat.liveTotal)}.</Notice>}
        {flat.version.warnings.map((w) => <Notice key={w.message} tone="score" title="The admin will see this warning">{w.message}</Notice>)}
        <nav aria-label="Form steps" className="flex overflow-x-auto border-b border-line">{STEPS.map((s, i) => { const n = problems.filter((p) => p.step === i + 1).length; return <button key={s} type="button" aria-current={i === step ? "step" : undefined} onClick={() => setStep(i)} className={cx("min-h-11 whitespace-nowrap border-b-3 px-4", i === step ? "border-builder font-semibold text-builder" : "border-transparent hover:border-line")}>{i + 1}. {s} {n > 0 ? <span className="text-sm text-muted">({n} to fix)</span> : <span className="text-good" aria-label="complete">✓</span>}</button>; })}</nav>
        <Problems list={here} />
        <fieldset disabled={locked || busy} className="rounded-card border border-line bg-card p-5">{step === 0 ? <LayoutStep {...props} fixedLabel={flat.liveVersion !== null} /> : step === 1 ? <MaterialsStep {...props} /> : step === 2 ? <AmenitiesStep {...props} /> : <PriceStep {...props} />}</fieldset>
        {error && <Notice tone="bad">{error.message}</Notice>}
        {!locked && <div className="flex flex-wrap items-center gap-2">
          {step < 3 && <Button tone="builder" onClick={() => setStep(step + 1)}>Next: {STEPS[step + 1]}</Button>}
          <Button kind="outline" busy={busy} disabled={!dirty} onClick={saveOnly}>{dirty ? "Save draft" : "Saved"}</Button>
          <Button tone={step === 3 ? "builder" : "neutral"} kind={step === 3 ? "solid" : "outline"} busy={busy} disabled={!canSubmit} onClick={submit}>Submit for approval</Button>
          {problems.length > 0 && <span className="text-muted">{plural(problems.length, "thing")} to fix before you can submit</span>}
        </div>}
      </div>
      <aside className="space-y-4 lg:sticky lg:top-4">
        <Card><div className="mb-2 flex items-center justify-between"><h2 className="text-xl">Price</h2><Badge tone={VERSION_TONE[flat.version.status]}>{`Version ${flat.version.version}: ${flat.version.status}`}</Badge></div>{check.ok ? <Bill price={priceFlat(check.form)} /> : <p className="text-muted">The website adds up the price when all four steps are complete.</p>}</Card>
        <Files flat={flat} done={reload} locked={locked} />
        <Offer flat={flat} done={reload} />
        <Copy flat={flat} />
        {flat.liveVersion !== null && <Link href={`/flats/${flat.id}`} className="block text-center font-semibold underline underline-offset-4">See the page that buyers see</Link>}
      </aside>
    </div>
  );
}
