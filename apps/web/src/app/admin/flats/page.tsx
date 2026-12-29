"use client";
import { useState } from "react";
import { formatINR, type AdminFlat } from "@homefinder/core";
import { Only } from "@/components/session";
import { Badge, Button, Field, Input, Loading, Notice, Page } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { plural, statusText } from "@/lib/format";

function Flats() {
  const { data, error, reload } = useApi<{ flats: AdminFlat[] }>("/admin/flats");
  const [find, setFind] = useState("");
  const [hiding, setHiding] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const act = useAction();
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  const rows = data.flats.filter((f) => `${f.projectName} ${f.unitLabel} ${f.builderName}`.toLowerCase().includes(find.trim().toLowerCase()));
  const set = (id: string, hidden: boolean, why: string) => act.run(async () => { await api("POST", `/admin/flats/${id}/visibility`, { hidden, note: why }); setHiding(null); setNote(""); await reload(); });
  return <div className="space-y-4">
    <div className="max-w-sm"><Field label="Find" htmlFor="find"><Input id="find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Project, flat or builder" /></Field></div>
    {act.error && <Notice tone="bad">{act.error.message}</Notice>}
    <p className="text-muted">{plural(rows.length, "flat")}</p>
    <div className="relative overflow-x-auto rounded-card border border-line bg-card"><table className="w-full min-w-2xl text-left"><thead><tr className="border-b-2 border-ink"><th className="p-3">Flat</th><th className="p-3">Builder</th><th className="p-3 text-right">Price</th><th className="p-3">Status</th><th className="p-3"><span className="sr-only">Action</span></th></tr></thead>
      <tbody>{rows.map((f) => <tr key={f.id} className="border-b border-line align-top last:border-0"><td className="p-3 font-semibold">{f.projectName} {f.unitLabel}</td><td className="p-3">{f.builderName}</td><td className="p-3 text-right money">{f.listTotal === null ? "Not approved" : formatINR(f.listTotal)}</td><td className="p-3"><Badge tone={f.status === "live" ? "good" : f.status === "hidden" ? "bad" : "neutral"}>{statusText(f.status)}</Badge></td>
        <td className="p-3">{f.status === "hidden" ? <Button small kind="outline" disabled={act.busy} onClick={() => set(f.id, false, "")}>Show again</Button> : f.status === "live" && (hiding === f.id
          ? <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void set(f.id, true, note); }}><Input aria-label="Why are you hiding it?" placeholder="Why?" required autoFocus value={note} onChange={(e) => setNote(e.target.value)} /><Button type="submit" tone="bad" disabled={act.busy}>Hide</Button></form>
          : <Button small kind="outline" onClick={() => { setHiding(f.id); setNote(""); }}>Hide</Button>)}</td></tr>)}</tbody></table></div>
  </div>;
}
export default function AdminFlatsPage() { return <Only role="admin"><Page title="All flats"><Flats /></Page></Only>; }
