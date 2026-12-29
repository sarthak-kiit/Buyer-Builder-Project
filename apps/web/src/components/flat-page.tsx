"use client";
import { useRouter } from "next/navigation";
import { AMENITIES, AMENITY_KEYS, AMENITY_STATUS_LABEL, MATERIALS, MATERIAL_KEYS, TIER_LABEL, formatINR, formatLakh, type FlatCard, type FlatDetail, type FlatForm } from "@homefinder/core";
import { useApi } from "@/lib/api";
import { plural, showDate, showMonth } from "@/lib/format";
import { BuyerPanel } from "./buyer-actions";
import { Bill, RoomPlan, TrustText } from "./flat";
import { FlatMap } from "./map";
import { Badge, ButtonLink, Card, Empty, Field, Loading, Notice, Page, Select } from "./ui";

export function MaterialsTable({ form }: { form: FlatForm }) {
  return <table className="w-full text-left"><thead className="sr-only"><tr><th>Item</th><th>Material</th><th>Grade</th></tr></thead><tbody>{MATERIAL_KEYS.map((k) => <tr key={k} className="border-b border-line last:border-0"><th scope="row" className="py-2 pr-3 font-normal text-muted">{MATERIALS[k].label}</th><td className="py-2 pr-3 font-semibold">{MATERIALS[k][form.materials[k].tier]}</td><td className="py-2 text-right text-sm text-muted">{TIER_LABEL[form.materials[k].tier]}</td></tr>)}</tbody></table>;
}
export function AmenityList({ form }: { form: FlatForm }) {
  return <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">{AMENITY_KEYS.map((k) => { const a = form.amenities[k]; return <li key={k} className="flex justify-between gap-3 border-b border-line py-2"><span className={a.status === "unavailable" ? "text-muted" : ""}>{AMENITIES[k]}</span><span className={a.status === "included" ? "font-semibold text-good" : "text-muted"}>{a.status === "extra" ? <span className="money">+{formatINR(a.extraCost)}</span> : AMENITY_STATUS_LABEL[a.status]}</span></li>; })}</ul>;
}

export function FlatPage({ id }: { id: string }) {
  const router = useRouter();
  const { data: flat, error } = useApi<FlatDetail>(`/flats/${id}`);
  const { data: others } = useApi<{ flats: FlatCard[] }>("/flats");
  if (error) return <Page>{error.status === 404 ? <Empty title="This flat is not on the website" action={<ButtonLink href="/" kind="outline">See all flats</ButtonLink>} /> : <Notice tone="bad">{error.message}</Notice>}</Page>;
  if (!flat) return <Loading label="Loading the flat" />;
  const { layout } = flat.form;
  const pictures = flat.photos.filter((p) => p.kind === "photo");
  const papers = flat.photos.filter((p) => p.kind !== "photo");
  const facts: [string, string][] = [
    ["Carpet area", `${layout.carpetSqft.toLocaleString("en-IN")} sq ft`], ["Bathrooms", String(layout.bathrooms)], ["Balconies", String(layout.balconies)], ["Floor", `${layout.floor} of ${layout.totalFloors}`],
    ["Facing", layout.facing], ["Move in", flat.possession.status === "ready" ? "Ready now" : showMonth(flat.possession.readyBy)], ["RERA number", flat.reraNo],
  ];
  return (
    <Page wide title={`${flat.bhk} BHK in ${flat.locality}`} intro={`${flat.projectName}, flat ${flat.unitLabel}. ${flat.address}`} actions={flat.status !== "live" ? <Badge tone="score">This flat is taken</Badge> : undefined}>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          {pictures.length > 0 && <div className="flex snap-x gap-3 overflow-x-auto">{pictures.map((p, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.id} src={p.url} alt={`Photo ${i + 1} of flat ${flat.unitLabel}`} className="aspect-16/9 w-full shrink-0 snap-center rounded-card object-cover" />))}</div>}
          <Card>
            <h2 className="mb-3 text-xl">Rooms</h2>
            <RoomPlan rooms={layout.rooms} className="w-full" />
            <p className="mt-2 text-sm text-muted">Each box has its true share of the space. Where the rooms are is in the floor plan.</p>
            {papers.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{papers.map((p) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-3 py-2 font-semibold hover:border-ink">Open the {p.kind === "floor_plan" ? "floor plan" : "brochure"}</a>)}</div>}
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-muted">{k}</dt><dd className="font-semibold wrap-break-word">{v}</dd></div>)}</dl>
            {flat.description && <p className="mt-5 max-w-prose whitespace-pre-line">{flat.description}</p>}
          </Card>
          <Card><h2 className="mb-2 text-xl">Materials</h2><MaterialsTable form={flat.form} /></Card>
          <Card><h2 className="mb-2 text-xl">Amenities</h2><AmenityList form={flat.form} /></Card>
          <Card>
            <h2 className="mb-2 text-xl">Builder</h2>
            <div className="flex flex-wrap items-center gap-3"><p className="text-lg font-semibold">{flat.builder.name}</p><TrustText trust={flat.builder.trust} /></div>
            <p className="mt-1 text-muted">RERA promoter {flat.builder.reraPromoterNo}. {flat.builder.brokenPromises ? `${plural(flat.builder.brokenPromises, "broken promise")} found at handover.` : "No broken promises found at handover."}</p>
            {flat.builder.reviews.length > 0 ? <ul className="mt-4 space-y-3">{flat.builder.reviews.map((r, i) => <li key={i} className="border-t border-line pt-3"><p className="font-semibold">{r.stars} of 5 stars</p>{r.comment && <p className="max-w-prose">{r.comment}</p>}<p className="text-sm text-muted">{r.projectName}, {showDate(r.createdAt)}</p></li>)}</ul> : <p className="mt-3 text-muted">No reviews yet. Only buyers who took a handover can write one.</p>}
          </Card>
          <Card><h2 className="mb-3 text-xl">Where it is</h2><FlatMap className="h-72" pins={[{ id: flat.id, lat: flat.lat, lng: flat.lng, label: flat.projectName, title: flat.address }]} /></Card>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-4">
          <Card><h2 className="mb-2 text-xl">What you pay</h2><Bill price={flat.breakdown} />{flat.offerEndsAt && <p className="mt-3 text-sm font-semibold text-good">The offer ends {showDate(flat.offerEndsAt)}.</p>}
            {flat.priceHistory.length > 1 && <details className="mt-3"><summary className="font-semibold">Price history</summary><ul className="mt-2 space-y-1 text-sm">{flat.priceHistory.map((h) => <li key={h.version} className="flex justify-between"><span>{showDate(h.approvedAt)}</span><span className="money">{formatINR(h.listTotal)}</span></li>)}</ul></details>}
          </Card>
          <BuyerPanel flat={flat} />
          <Card><Field label="Compare with another flat" htmlFor="cmp"><Select id="cmp" value="" onChange={(e) => e.target.value && router.push(`/compare?a=${flat.id}&b=${e.target.value}`)}><option value="">Choose a flat</option>{(others?.flats ?? []).filter((f) => f.id !== flat.id).map((f) => <option key={f.id} value={f.id}>{f.bhk} BHK, {f.projectName} {f.unitLabel}, {formatLakh(f.allIn)}</option>)}</Select></Field></Card>
        </aside>
      </div>
    </Page>
  );
}
