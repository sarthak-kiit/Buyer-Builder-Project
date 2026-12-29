"use client";
import type { AuditEntry } from "@homefinder/core";
import { Only } from "@/components/session";
import { Empty, Loading, Notice, Page } from "@/components/ui";
import { useApi } from "@/lib/api";
import { showDateTime, statusText } from "@/lib/format";

function Audit() {
  const { data, error } = useApi<{ entries: AuditEntry[] }>("/admin/audit");
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  if (data.entries.length === 0) return <Empty title="Nothing happened yet" />;
  return <div className="relative overflow-x-auto rounded-card border border-line bg-card"><table className="w-full min-w-2xl text-left"><thead><tr className="border-b-2 border-ink"><th className="p-3">When</th><th className="p-3">Who</th><th className="p-3">What</th><th className="p-3">Details</th></tr></thead>
    <tbody>{data.entries.map((e) => <tr key={e.id} className="border-b border-line align-top last:border-0"><td className="p-3 whitespace-nowrap">{showDateTime(e.at)}</td><td className="p-3">{e.actor}</td><td className="p-3 font-semibold">{statusText(e.action.replace(".", " "))}</td><td className="p-3 text-sm text-muted wrap-anywhere">{Object.entries(e.detail).filter(([, v]) => v !== "" && v !== null).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(", ")}</td></tr>)}</tbody></table></div>;
}
export default function AuditPage() { return <Only role="admin"><Page title="Who did what" intro="The last 200 changes. Entries cannot be edited here."><Audit /></Page></Only>; }
