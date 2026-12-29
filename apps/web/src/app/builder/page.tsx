"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LOCALITIES, LOCALITY_NAMES, formatINR, type BuilderFlat, type BuilderProfile, type Locality, type ProjectView } from "@homefinder/core";
import { TrustText, dealText } from "@/components/flat";
import { Only } from "@/components/session";
import { Badge, Button, Card, Empty, Field, Input, Loading, Notice, Page, Select, Textarea } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { plural, statusText } from "@/lib/format";

function Company({ profile, done }: { profile: BuilderProfile | null; done: () => Promise<void> }) {
  const [open, setOpen] = useState(profile === null);
  const [companyName, setName] = useState(profile?.companyName ?? "");
  const [reraPromoterNo, setRera] = useState(profile?.reraPromoterNo ?? "");
  const { busy, error, run } = useAction();
  const save = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api("PUT", "/builder/profile", { companyName, reraPromoterNo }); setOpen(false); await done(); }); };
  return (
    <Card className="space-y-4">
      {profile && <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-3"><h2 className="text-xl">{profile.companyName}</h2><Badge tone={profile.status === "verified" ? "good" : profile.status === "rejected" ? "bad" : "score"}>{profile.status === "pending" ? "Waiting for the admin" : statusText(profile.status)}</Badge><TrustText trust={profile.trust} /></div><Button kind="text" onClick={() => setOpen(!open)}>{open ? "Close" : "Edit company"}</Button></div>}
      {profile?.reviewNote && profile.status !== "pending" && <Notice tone={profile.status === "rejected" ? "bad" : "neutral"} title="Note from the admin">{profile.reviewNote}</Notice>}
      {profile?.status === "pending" && <p className="text-muted">You can add projects and flats now. You can submit them after the admin verifies your company.</p>}
      {open && <form onSubmit={save} className="space-y-4">{!profile && <h2 className="text-xl">Your company</h2>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><Field label="Company name" htmlFor="company"><Input id="company" required minLength={2} maxLength={100} value={companyName} onChange={(e) => setName(e.target.value)} /></Field><Field label="RERA promoter number" htmlFor="promoter" hint="Sample data only. Do not enter a real one."><Input id="promoter" required minLength={3} maxLength={60} value={reraPromoterNo} onChange={(e) => setRera(e.target.value)} /></Field></div>
        {profile?.status === "verified" && <p className="text-muted">A new name or number needs a new check. Buyers see the old one until then.</p>}
        {error && <Notice tone="bad">{error.message}</Notice>}<Button type="submit" tone="builder" busy={busy}>Save company</Button></form>}
    </Card>
  );
}
function NewProject({ done, close }: { done: () => Promise<void>; close: () => void }) {
  const [locality, setLocality] = useState<Locality>("Patia");
  const [at, setAt] = useState<{ lat: number; lng: number }>(LOCALITIES.Patia);
  const [t, setT] = useState({ name: "", address: "", reraNo: "", description: "" });
  const { busy, error, run } = useAction();
  const text = (k: keyof typeof t, label: string, more: { min?: number; max: number; hint?: string }) => <Field label={label} htmlFor={`p-${k}`} hint={more.hint}><Input id={`p-${k}`} required minLength={more.min} maxLength={more.max} value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} /></Field>;
  return (
    <Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", "/builder/projects", { ...t, locality, ...at }); await done(); close(); }); }}>
      <h2 className="text-xl">New project</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{text("name", "Project name", { min: 2, max: 100 })}{text("reraNo", "RERA project number", { min: 3, max: 60, hint: "Sample data only" })}
        <Field label="Area" htmlFor="p-loc"><Select id="p-loc" value={locality} onChange={(e) => { const l = e.target.value as Locality; setLocality(l); setAt(LOCALITIES[l]); }}>{LOCALITY_NAMES.map((l) => <option key={l}>{l}</option>)}</Select></Field>{text("address", "Address", { min: 5, max: 200 })}
        {(["lat", "lng"] as const).map((k) => <Field key={k} label={k === "lat" ? "Latitude" : "Longitude"} htmlFor={`p-${k}`} hint="Starts at the centre of the area"><Input id={`p-${k}`} type="number" step="any" required value={Number.isNaN(at[k]) ? "" : at[k]} onChange={(e) => setAt({ ...at, [k]: e.target.valueAsNumber })} /></Field>)}</div>
      <Field label="About the project" htmlFor="p-desc"><Textarea id="p-desc" maxLength={2000} value={t.description} onChange={(e) => setT({ ...t, description: e.target.value })} /></Field>
      {error && <Notice tone="bad">{error.message}</Notice>}
      <div className="flex gap-2"><Button type="submit" tone="builder" busy={busy}>Add project</Button><Button kind="outline" onClick={close}>Cancel</Button></div>
    </form></Card>
  );
}
function OpenDeal({ project, done }: { project: ProjectView; done: () => Promise<void> }) {
  const [v, setV] = useState({ discountPct: 5, minBuyers: 10, days: 30 });
  const { busy, error, run } = useAction();
  const number = (k: keyof typeof v, label: string, min: number, max: number, step = 1) => <Field label={label} htmlFor={`${project.id}-${k}`}><Input id={`${project.id}-${k}`} type="number" min={min} max={max} step={step} required value={Number.isNaN(v[k]) ? "" : v[k]} onChange={(e) => setV({ ...v, [k]: e.target.valueAsNumber })} /></Field>;
  return <details><summary className="font-semibold">Open a group deal</summary><form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/builder/projects/${project.id}/deal`, v); await done(); }); }}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{number("discountPct", "Discount (%)", 1, 30, 0.1)}{number("minBuyers", "Buyers needed", 10, 200)}{number("days", "Open for (days)", 1, 60)}</div>
    <p className="text-sm text-muted">The discount is taken from today&apos;s prices, even if you raise them later.</p>
    {error && <Notice tone="bad">{error.message}</Notice>}<Button type="submit" tone="good" busy={busy}>Open the deal</Button></form></details>;
}
function flatState(f: BuilderFlat): [string, "good" | "score" | "bad" | "neutral"] {
  if (f.status === "reserved" || f.status === "handed_over") return [statusText(f.status), "good"];
  if (f.status === "hidden") return ["Hidden by the admin", "bad"];
  if (f.version.status === "pending") return ["Waiting for the admin", "score"];
  if (f.version.status === "rejected") return ["Fix and submit again", "bad"];
  if (f.version.status === "draft") return [f.status === "live" ? "Live, with unsent changes" : "Draft", f.status === "live" ? "good" : "neutral"];
  return ["Live", "good"];
}
function Project({ project, flats, done }: { project: ProjectView; flats: BuilderFlat[]; done: () => Promise<void> }) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const { busy, error, run } = useAction();
  return (
    <Card className="space-y-4">
      <div><h2 className="text-xl">{project.name}</h2><p className="text-muted">{project.locality}. {plural(project.liveFlats, "flat")} live of {project.totalFlats}. RERA {project.reraNo}</p></div>
      {flats.length > 0 && <ul className="divide-y divide-line border-y border-line">{flats.map((f) => { const [text, tone] = flatState(f); return <li key={f.id}><Link href={`/builder/flats/${f.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 hover:bg-paper"><span><strong>{f.unitLabel}</strong>{f.version.form.layout?.bhk ? `, ${f.version.form.layout.bhk} BHK` : ""}</span><span className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted">{plural(f.saves, "save")}</span>{f.liveTotal !== null && <span className="money">{formatINR(f.liveTotal)}</span>}<Badge tone={tone}>{text}</Badge></span></Link></li>; })}</ul>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { const f = await api<BuilderFlat>("POST", "/builder/flats", { projectId: project.id, form: { layout: { unitLabel: label } } }); router.push(`/builder/flats/${f.id}`); }); }}>
        <div className="w-44"><Field label="New flat number" htmlFor={`new-${project.id}`}><Input id={`new-${project.id}`} required maxLength={20} value={label} onChange={(e) => setLabel(e.target.value)} /></Field></div><Button type="submit" tone="builder" busy={busy}>Add flat</Button></form>
      {error && <Notice tone="bad">{error.message}</Notice>}
      {project.deal ? <Notice tone="good">{dealText(project.deal)}</Notice> : project.liveFlats > 0 && <OpenDeal project={project} done={done} />}
    </Card>
  );
}
function Dashboard() {
  const profile = useApi<{ profile: BuilderProfile | null }>("/builder/profile");
  const projects = useApi<{ projects: ProjectView[] }>("/builder/projects");
  const flats = useApi<{ flats: BuilderFlat[] }>("/builder/flats");
  const [adding, setAdding] = useState(false);
  const error = profile.error ?? projects.error ?? flats.error;
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!profile.data || !projects.data || !flats.data) return <Loading />;
  const reload = async () => { await Promise.all([profile.reload(), projects.reload(), flats.reload()]); };
  return <div className="space-y-5">
    <Company profile={profile.data.profile} done={reload} />
    {profile.data.profile && <>
      {adding ? <NewProject done={reload} close={() => setAdding(false)} /> : <Button tone="builder" onClick={() => setAdding(true)}>Add a project</Button>}
      {projects.data.projects.length === 0 && !adding && <Empty title="No projects yet">Add a project, then add its flats.</Empty>}
      {projects.data.projects.map((p) => <Project key={p.id} project={p} flats={flats.data!.flats.filter((f) => f.projectId === p.id)} done={reload} />)}
    </>}
  </div>;
}
export default function BuilderPage() { return <Only role="builder"><Page title="My projects and flats"><Dashboard /></Page></Only>; }
