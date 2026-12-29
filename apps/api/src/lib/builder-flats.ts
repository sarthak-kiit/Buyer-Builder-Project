import { checkForm, checkPrice, formatINR, type BuilderFlat, type FlatDraft, type FlatForm, type FlatStatus, type FormProblem, type PhotoKind, type PriceWarning, type VersionStatus } from "@homefinder/core";
import type { Queryable, Services } from "../ports";

/** A flat as its builder sees it, with the newest version and everything still missing. */

interface Row {
  id: string; project_id: string; project_name: string; unit_label: string; status: FlatStatus; live_version: number | null; live_total: number | null; offer_price: number | null; offer_ends_at: Date | null;
  version: number; version_status: VersionStatus; form: FlatDraft; list_total: number | null; review_note: string | null; warnings: PriceWarning[];
}
export const FLOOR_PLAN_MISSING: FormProblem = { step: 1, path: "photos.floor_plan", message: "Upload the floor plan" };

export async function builderFlats(q: Queryable, { kv, files }: Pick<Services, "kv" | "files">, builderId: string, flatIds: string[] | null = null): Promise<BuilderFlat[]> {
  const rows = await q.query<Row>(
    `select f.id, f.project_id, p.name as project_name, f.unit_label, f.status, f.live_version, lv.list_total as live_total, f.offer_price, f.offer_ends_at,
       v.version, v.status as version_status, v.form, v.list_total, v.review_note, v.warnings
     from flats f join projects p on p.id = f.project_id
     join lateral (select * from flat_versions x where x.flat_id = f.id order by x.version desc limit 1) v on true
     left join flat_versions lv on lv.flat_id = f.id and lv.version = f.live_version
     where p.builder_id = $1 and ($2::uuid[] is null or f.id = any($2)) order by p.name, f.unit_label`, [builderId, flatIds]);
  if (rows.length === 0) return [];
  const photos = await q.query<{ id: string; flat_id: string; kind: PhotoKind; file_key: string; approved: boolean }>(
    "select id, flat_id, kind, file_key, approved_at is not null as approved from flat_photos where flat_id = any($1::uuid[]) order by created_at, id", [rows.map((r) => r.id)]);
  return Promise.all(rows.map(async (r) => {
    const mine = photos.filter((p) => p.flat_id === r.id);
    const check = checkForm(r.form);
    return {
      id: r.id, projectId: r.project_id, projectName: r.project_name, unitLabel: r.unit_label, status: r.status, liveVersion: r.live_version, liveTotal: r.live_total,
      version: { version: r.version, status: r.version_status, form: r.form, listTotal: r.list_total, reviewNote: r.review_note, warnings: r.warnings },
      problems: [...(check.ok ? [] : check.problems), ...(mine.some((p) => p.kind === "floor_plan") ? [] : [FLOOR_PLAN_MISSING])],
      photos: await Promise.all(mine.map(async (p) => ({ id: p.id, kind: p.kind, url: await files.link(p.file_key), approved: p.approved }))),
      offer: r.offer_price !== null && r.offer_ends_at ? { price: r.offer_price, endsAt: r.offer_ends_at.toISOString() } : null,
      saves: (await kv.saversOf(r.id)).length,
    };
  }));
}

/** Compares with live flats of the same BHK in the same area. The builder's own flats are left out, or they could set their own "normal" price. */
export async function priceWarnings(q: Queryable, form: FlatForm, listTotal: number, locality: string, builderId: string): Promise<PriceWarning[]> {
  const near = await q.query<{ per_sqft: number }>(
    `select v.per_sqft from flats f join flat_versions v on v.flat_id = f.id and v.version = f.live_version join projects p on p.id = f.project_id
     where f.status in ('live', 'reserved') and p.locality = $1 and v.bhk = $2 and p.builder_id <> $3`, [locality, form.layout.bhk, builderId]);
  const check = checkPrice(Math.round(listTotal / form.layout.carpetSqft), near.map((r) => r.per_sqft));
  if (check.level !== "high" && check.level !== "low") return [];
  const pct = Math.round(Math.abs(check.ratio - 1) * 100);
  return [{ check, message: `${pct}% ${check.level === "high" ? "above" : "below"} similar flats nearby, which cost about ${formatINR(check.medianPerSqft)} per sq ft` }];
}
