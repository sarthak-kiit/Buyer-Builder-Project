"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatINR, formatLakh, type DealView, type FlatCard, type MatchScore, type PriceBreakdown, type PriceSource, type Room } from "@homefinder/core";
import { floorText, plural, showDate, showMonth } from "@/lib/format";
import { Badge, cx } from "./ui";

export const SOURCE_TEXT: Record<PriceSource, string> = { list: "Builder's price", offer: "Special offer", group_deal: "Group deal price" };

/* ---------- a drawing of the rooms, each with its true share of the space ---------- */
interface Box { room: Room; x: number; y: number; w: number; h: number }
const area = (r: Room) => r.lengthFt * r.widthFt;
function split(rooms: Room[], x: number, y: number, w: number, h: number): Box[] {
  if (rooms.length === 1) return [{ room: rooms[0]!, x, y, w, h }];
  const total = rooms.reduce((s, r) => s + area(r), 0);
  let i = 0, sum = 0;
  do sum += area(rooms[i++]!); while (i < rooms.length - 1 && sum + area(rooms[i]!) / 2 < total / 2);
  const share = sum / total;
  const [a, b] = [rooms.slice(0, i), rooms.slice(i)];
  return w >= h ? [...split(a, x, y, w * share, h), ...split(b, x + w * share, y, w * (1 - share), h)] : [...split(a, x, y, w, h * share), ...split(b, x, y + h * share, w, h * (1 - share))];
}
const ROOM_FILL: Record<Room["kind"], string> = { living: "#e4eff9", bedroom: "#fdefe0", kitchen: "#fdf4d9", bathroom: "#e2f3e8", balcony: "#ffffff", other: "#f3f5f7" };
export function RoomPlan({ rooms, className }: { rooms: Room[]; className?: string }) {
  const W = 320, H = 180;
  if (rooms.length === 0) return null;
  const boxes = split([...rooms].sort((a, b) => area(b) - area(a)), 2, 2, W - 4, H - 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} role="img" aria-label={`Room sizes: ${rooms.map((r) => `${r.name} ${r.lengthFt} by ${r.widthFt} feet`).join(", ")}`}>
      {boxes.map((b, i) => {
        const roomy = b.w > 62 && b.h > 30;
        const name = b.room.name.length * 5.6 > b.w - 10 ? b.room.kind[0]!.toUpperCase() + b.room.kind.slice(1) : b.room.name;
        return <g key={i}><rect x={b.x} y={b.y} width={b.w} height={b.h} fill={ROOM_FILL[b.room.kind]} stroke="#17202b" strokeWidth="2" vectorEffect="non-scaling-stroke" />{roomy && <><text x={b.x + 7} y={b.y + 16} fontSize="11" fontWeight="600" fill="#17202b">{name}</text><text x={b.x + 7} y={b.y + 29} fontSize="10" fill="#566373">{b.room.lengthFt} x {b.room.widthFt} ft</text></>}</g>;
      })}
    </svg>
  );
}

/* ---------- score ---------- */
export function Score({ value, className }: { value: number; className?: string }) {
  return <span className={cx("inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap rounded-lg bg-score px-2.5 py-1 text-ink", className)}><strong className="text-xl leading-none tabular-nums">{value}</strong><span className="text-sm">of 100</span></span>;
}
export function Reasons({ score, short }: { score: MatchScore; short?: boolean }) {
  const list = short ? [...score.reasons].sort((a, b) => Number(a.good) - Number(b.good)).slice(0, 3) : score.reasons;
  return <ul className="space-y-1">{list.map((r) => <li key={r.text} className="flex gap-2"><span aria-hidden className={cx("font-bold", r.good ? "text-good" : "text-bad")}>{r.good ? "✓" : "✕"}</span><span><span className="sr-only">{r.good ? "Good: " : "Not so good: "}</span>{r.text}</span></li>)}</ul>;
}

/* ---------- money ---------- */
export function Bill({ price }: { price: PriceBreakdown }) {
  const row = (label: ReactNode, n: number, cls?: string) => <div className={cx("flex justify-between gap-4 py-1.5", cls)}><dt>{label}</dt><dd className="money">{formatINR(n)}</dd></div>;
  return (
    <dl>
      {price.lines.map((l) => <div key={l.key}>{row(l.label, l.amount)}</div>)}
      {price.discount > 0 && row("Discount", -price.discount, "text-good font-semibold")}
      {row("Paid to the builder", price.total, "border-t border-line font-semibold")}
      {price.gst > 0 && row("GST", price.gst, "text-muted")}
      {row("Stamp duty", price.stampDuty, "text-muted")}
      {row("Registration", price.registration, "text-muted")}
      {row("Full cost", price.allIn, "border-t-2 border-ink text-lg font-bold")}
      <p className="mt-1 text-sm text-muted">Government charges are estimates.</p>
    </dl>
  );
}

export function dealText(d: DealView): string {
  if (d.status === "unlocked") return `Group deal: ${d.discountPct}% off for members until ${showDate(d.priceValidUntil!)}`;
  if (d.status === "expired") return "This group deal has ended";
  return `Group deal: ${d.members} of ${d.minBuyers} buyers for ${d.discountPct}% off`;
}

export function FlatTile({ flat, score, total, allIn, source, children, highlight }: { flat: FlatCard; score?: MatchScore; total?: number; allIn?: number; source?: PriceSource; children?: ReactNode; highlight?: boolean }) {
  const price = total ?? flat.total;
  const from = source ?? flat.priceSource;
  return (
    <article className={cx("flex flex-col overflow-hidden rounded-card border bg-card", highlight ? "border-buyer" : "border-line")}>
      <Link href={`/flats/${flat.id}`} aria-label={`${flat.bhk} BHK, flat ${flat.unitLabel}, ${flat.projectName}`} className="block bg-paper">
        {/* A signed link changes every few minutes, so the Next.js image cache would not help. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {flat.photoUrl ? <img src={flat.photoUrl} alt="" loading="lazy" className="aspect-16/9 w-full object-cover" /> : <RoomPlan rooms={flat.rooms} className="aspect-16/9 w-full" />}
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div><h3 className="text-lg"><Link href={`/flats/${flat.id}`} className="hover:underline">{flat.bhk} BHK in {flat.locality}</Link></h3><p className="text-muted">{flat.projectName}, {flat.unitLabel}</p></div>
          {score ? <Score value={score.score} /> : flat.status !== "live" && <Badge>Taken</Badge>}
        </div>
        <div>
          <p className="text-2xl font-bold money">{formatLakh(allIn ?? flat.allIn)} <span className="text-base font-normal text-muted">full cost</span></p>
          <p className="text-sm text-muted">{formatINR(price)} to the builder{price < flat.listTotal && <>, was <s>{formatINR(flat.listTotal)}</s></>}</p>
        </div>
        <p className="text-sm">{flat.carpetSqft.toLocaleString("en-IN")} sq ft carpet, {floorText(flat.floor, flat.totalFloors)}, {flat.facing} facing. {flat.possession.status === "ready" ? "Ready now" : `Ready ${showMonth(flat.possession.readyBy)}`}.</p>
        {(from !== "list" || flat.deal) && <div className="flex flex-wrap gap-2">{from !== "list" && <Badge tone="good">{SOURCE_TEXT[from]}{from === "offer" && flat.offerEndsAt ? ` until ${showDate(flat.offerEndsAt)}` : ""}</Badge>}{flat.deal && from !== "group_deal" && <Badge tone="good">{dealText(flat.deal)}</Badge>}</div>}
        {score && <div className="text-sm"><Reasons score={score} short /></div>}
        {children && <div className="mt-auto flex flex-wrap gap-2 pt-1">{children}</div>}
      </div>
    </article>
  );
}
export const TrustText = ({ trust }: { trust: number }) => <Badge tone={trust >= 65 ? "good" : trust >= 45 ? "score" : "bad"}>Trust {trust} of 100</Badge>;
export const flatsText = (n: number) => plural(n, "flat");
