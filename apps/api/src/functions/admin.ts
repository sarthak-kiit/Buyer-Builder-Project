import { z } from "zod";
import {
  AMENITIES, AMENITY_KEYS, AMENITY_STATUS_LABEL, LOCALITY_NAMES, MATERIALS, MATERIAL_KEYS, formatINR, priceFlat,
  type AdminFlat, type AdminQueue, type AuditEntry, type BuyerProfile, type DemandReport, type FlatForm, type FlatStatus, type PhotoKind, type PriceWarning, type VersionStatus,
} from "@homefinder/core";
import { isUniqueViolation } from "../lib/db-pg";
import { audit, emit } from "../lib/events";
import { priceForBuyer } from "../lib/flats";
import { HttpError, conflict, notFound, type RouteTable } from "../lib/http";
import { builderProfiles, updateTrust } from "../lib/people";
import { toIssueView } from "../lib/views";

const decision = { note: z.string().trim().max(1000) };
const needNote = (ok: boolean, note: string) => { if (!ok && !note) throw new HttpError(400, "bad_input", "Write what needs to be fixed"); };

/** What changed since the version buyers see now, in words. */
export function formChanges(before: FlatForm, after: FlatForm): string[] {
  const out: string[] = [];
  const say = (label: string, a: string | number, b: string | number) => { if (a !== b) out.push(`${label}: ${a} → ${b}`); };
  say("Rate per sq ft", formatINR(before.price.ratePerSqft), formatINR(after.price.ratePerSqft));
  say("Carpet area", before.layout.carpetSqft, after.layout.carpetSqft);
  say("BHK", before.layout.bhk, after.layout.bhk);
  say("Bathrooms", before.layout.bathrooms, after.layout.bathrooms);
  say("Balconies", before.layout.balconies, after.layout.balconies);
  say("Floor", `${before.layout.floor} of ${before.layout.totalFloors}`, `${after.layout.floor} of ${after.layout.totalFloors}`);
  say("Facing", before.layout.facing, after.layout.facing);
  const rooms = (f: FlatForm) => f.layout.rooms.map((r) => `${r.name} ${r.lengthFt}x${r.widthFt}`).join(", ");
  say("Rooms", rooms(before), rooms(after));
  for (const k of MATERIAL_KEYS) {
    const show = (f: FlatForm) => `${MATERIALS[k][f.materials[k].tier]}${f.materials[k].extraCost ? ` (+${formatINR(f.materials[k].extraCost)})` : ""}`;
    say(MATERIALS[k].label, show(before), show(after));
  }
  for (const k of AMENITY_KEYS) {
    const show = (f: FlatForm) => `${AMENITY_STATUS_LABEL[f.amenities[k].status]}${f.amenities[k].extraCost ? ` (+${formatINR(f.amenities[k].extraCost)})` : ""}`;
    say(AMENITIES[k], show(before), show(after));
  }
  const charges = (f: FlatForm) => f.price.otherCharges.map((c) => `${c.label} ${formatINR(c.amount)}`).join(", ") || "none";
  say("Other charges", charges(before), charges(after));
  say("Move-in", `${before.possession.status === "ready" ? "ready" : "under construction"}, ${before.possession.readyBy}`, `${after.possession.status === "ready" ? "ready" : "under construction"}, ${after.possession.readyBy}`);
  return out;
}

const BUDGETS: { label: string; upTo: number }[] = [
  { label: "Up to ₹30 lakh", upTo: 30_00_000 }, { label: "₹30 to 50 lakh", upTo: 50_00_000 }, { label: "₹50 to 75 lakh", upTo: 75_00_000 }, { label: "₹75 lakh to 1 crore", upTo: 1_00_00_000 }, { label: "Over ₹1 crore", upTo: Infinity },
];

export const admin: RouteTable = {
  adminQueue: async ({ services }): Promise<AdminQueue> => {
    const { db, files } = services;
    const builders = await builderProfiles(db, "status = 'pending'", []);
    const flats = await db.query<{ flat_id: string; version: number; submitted_at: Date; unit_label: string; project_name: string; locality: string; company_name: string; rera_no: string; form: FlatForm; warnings: PriceWarning[]; live_form: FlatForm | null; live_total: number | null }>(
      `select v.flat_id, v.version, v.submitted_at, f.unit_label, p.name as project_name, p.locality, b.company_name, p.rera_no, v.form, v.warnings, lv.form as live_form, lv.list_total as live_total
       from flat_versions v join flats f on f.id = v.flat_id join projects p on p.id = f.project_id join builders b on b.user_id = p.builder_id
       left join flat_versions lv on lv.flat_id = f.id and lv.version = f.live_version
       where v.status = 'pending' order by v.submitted_at limit 100`, []);
    const photos = await db.query<{ id: string; flat_id: string; kind: PhotoKind; file_key: string; approved: boolean }>("select id, flat_id, kind, file_key, approved_at is not null as approved from flat_photos where flat_id = any($1::uuid[]) order by created_at, id", [flats.map((f) => f.flat_id)]);
    const issues = await db.query<Parameters<typeof toIssueView>[0] & { project_name: string; unit_label: string; company_name: string }>(
      `select i.*, p.name as project_name, f.unit_label, b.company_name from handover_issues i join reservations r on r.id = i.reservation_id join flats f on f.id = r.flat_id
       join projects p on p.id = f.project_id join builders b on b.user_id = i.builder_id where i.status in ('open', 'disputed') order by i.created_at limit 100`, []);
    return {
      builders,
      flats: await Promise.all(flats.map(async (f) => ({
        flatId: f.flat_id, version: f.version, submittedAt: f.submitted_at.toISOString(), unitLabel: f.unit_label, projectName: f.project_name, locality: f.locality, builderName: f.company_name, reraNo: f.rera_no,
        form: f.form, breakdown: priceFlat(f.form), previousTotal: f.live_total, changes: f.live_form ? formChanges(f.live_form, f.form) : [], warnings: f.warnings,
        photos: await Promise.all(photos.filter((p) => p.flat_id === f.flat_id).map(async (p) => ({ id: p.id, kind: p.kind, url: await files.link(p.file_key), approved: p.approved }))),
      }))),
      issues: issues.map((i) => ({ ...toIssueView(i), projectName: i.project_name, unitLabel: i.unit_label, builderName: i.company_name })),
    };
  },

  adminBuilderDecide: async ({ services, user, params, body }) => {
    const { approve, note } = body(z.object({ approve: z.boolean(), ...decision }));
    needNote(approve, note);
    await services.db.tx(async (q) => {
      // Refusing a change leaves a builder who was verified before with the old details.
      const rows = await q.query(
        `update builders set status = case when $2 or new_company_name is not null then 'verified' else 'rejected' end, review_note = $3,
           company_name = case when $2 then coalesce(new_company_name, company_name) else company_name end,
           rera_promoter_no = case when $2 then coalesce(new_rera_promoter_no, rera_promoter_no) else rera_promoter_no end,
           new_company_name = null, new_rera_promoter_no = null
         where user_id = $1 and status = 'pending' returning user_id`, [params.id, approve, note || null])
        .catch((e) => { throw isUniqueViolation(e) ? conflict("rera_exists", "Another builder now uses that RERA promoter number") : e; });
      if (rows.length === 0) throw conflict("already_decided", "This builder is not waiting for a decision");
      await audit(q, user.id, approve ? "builder.verified" : "builder.rejected", "builder", params.id!, { note });
      await emit(q, "builder.decided", { builderId: params.id!, approved: approve });
    });
    return { ok: true };
  },

  adminFlatDecide: async ({ services, user, params, body }) => {
    const { version, approve, note } = body(z.object({ version: z.number().int().positive(), approve: z.boolean(), ...decision }));
    needNote(approve, note);
    const now = services.now();
    await services.db.tx(async (q) => {
      const [f] = await q.query<{ status: FlatStatus; live_version: number | null }>("select status, live_version from flats where id = $1 for update", [params.id]);
      if (!f) throw notFound("That flat");
      const [v] = await q.query<{ status: VersionStatus; submitted_at: Date }>("select status, submitted_at from flat_versions where flat_id = $1 and version = $2", [params.id, version]);
      // The builder may have changed the form while the admin was reading it.
      if (v?.status !== "pending") throw conflict("version_changed", "This version is no longer waiting. Load the list again");
      const before = f.live_version === null ? null : await priceForBuyer(q, params.id!, null, now);
      await q.query("update flat_versions set status = $3, review_note = $4, decided_at = $5, decided_by = $6 where flat_id = $1 and version = $2", [params.id, version, approve ? "approved" : "rejected", note || null, now.toISOString(), user.id]);
      if (approve) {
        await q.query("update flats set live_version = $2, status = case when status = 'draft' then 'live' else status end, updated_at = now() where id = $1", [params.id, version]);
        // A photo added after the builder pressed submit waits for the next check.
        await q.query("update flat_photos set approved_at = $2 where flat_id = $1 and approved_at is null and created_at <= $3", [params.id, now.toISOString(), v.submitted_at.toISOString()]);
        if (f.status === "draft") await emit(q, "flat.live", { flatId: params.id! });
        const after = await priceForBuyer(q, params.id!, null, now);
        if (f.status === "live" && before && after.best.total < before.best.total) await emit(q, "flat.price_dropped", { flatId: params.id!, from: before.best.total, to: after.best.total });
      }
      await audit(q, user.id, approve ? "flat.approved" : "flat.rejected", "flat", params.id!, { version, note });
      await emit(q, "flat.decided", { flatId: params.id!, version, approved: approve });
    });
    return { ok: true };
  },

  adminFlats: async ({ services }) => {
    const rows = await services.db.query<{ id: string; unit_label: string; project_name: string; company_name: string; status: FlatStatus; list_total: number | null }>(
      `select f.id, f.unit_label, p.name as project_name, b.company_name, f.status, v.list_total from flats f join projects p on p.id = f.project_id join builders b on b.user_id = p.builder_id
       left join flat_versions v on v.flat_id = f.id and v.version = f.live_version order by p.name, f.unit_label limit 1000`, []);
    return { flats: rows.map((r): AdminFlat => ({ id: r.id, unitLabel: r.unit_label, projectName: r.project_name, builderName: r.company_name, status: r.status, listTotal: r.list_total })) };
  },

  adminFlatVisibility: async ({ services, user, params, body }) => {
    const { hidden, note } = body(z.object({ hidden: z.boolean(), ...decision }));
    if (hidden && !note) throw new HttpError(400, "bad_input", "Write why you are hiding this flat");
    await services.db.tx(async (q) => {
      const rows = await q.query("update flats set status = $2, updated_at = now() where id = $1 and status = $3 returning id", [params.id, hidden ? "hidden" : "live", hidden ? "live" : "hidden"]);
      if (rows.length === 0) throw conflict("flat_state", hidden ? "Only a flat that is live can be hidden" : "This flat is not hidden");
      await audit(q, user.id, hidden ? "flat.hidden" : "flat.shown", "flat", params.id!, { note });
    });
    return { ok: true };
  },

  adminIssueDecide: async ({ services, user, params, body }) => {
    const { uphold, note } = body(z.object({ uphold: z.boolean(), ...decision }));
    await services.db.tx(async (q) => {
      const status = uphold ? "upheld" : "dismissed";
      const [i] = await q.query<{ builder_id: string }>("update handover_issues set status = $2, decision_note = $3, decided_at = $4 where id = $1 and status in ('open', 'disputed') returning builder_id", [params.id, status, note || null, services.now().toISOString()]);
      if (!i) throw conflict("already_decided", "This report is already decided");
      if (uphold) await updateTrust(q, i.builder_id);
      await audit(q, user.id, `issue.${status}`, "issue", params.id!, { note });
      await emit(q, "issue.updated", { issueId: params.id!, status });
    });
    return { ok: true };
  },

  adminReport: async ({ services }): Promise<DemandReport> => {
    const buyers = (await services.db.query<{ profile: BuyerProfile }>("select profile from buyer_profiles", [])).map((r) => r.profile);
    const live = await services.db.query<{ id: string; locality: string; bhk: number; list_total: number }>("select f.id, p.locality, v.bhk, v.list_total from flats f join projects p on p.id = f.project_id join flat_versions v on v.flat_id = f.id and v.version = f.live_version where f.status = 'live'", []);
    const views = await services.kv.viewCounts(live.map((f) => f.id));
    const bucket = (n: number) => BUDGETS.findIndex((b) => n <= b.upTo);
    return {
      buyers: buyers.length, liveFlats: live.length,
      byLocality: LOCALITY_NAMES.map((l) => {
        const here = live.filter((f) => f.locality === l);
        return { locality: l, buyersWant: buyers.filter((b) => b.localities.includes(l)).length, liveFlats: here.length, views: here.reduce((s, f) => s + (views[f.id] ?? 0), 0) };
      }),
      byBhk: [1, 2, 3, 4, 5, 6].map((bhk) => ({ bhk, buyersWant: buyers.filter((b) => b.bhk.includes(bhk)).length, liveFlats: live.filter((f) => f.bhk === bhk).length })),
      byBudget: BUDGETS.map((b, i) => ({ label: b.label, buyersWant: buyers.filter((p) => bucket(p.budgetMax) === i).length, liveFlats: live.filter((f) => bucket(f.list_total) === i).length })),
    };
  },

  adminAudit: async ({ services }) => {
    const rows = await services.db.query<{ id: number; at: Date; actor: string | null; action: string; entity: string; entity_id: string; detail: Record<string, unknown> }>(
      "select a.id, a.at, u.email as actor, a.action, a.entity, a.entity_id, a.detail from audit_log a left join users u on u.id = a.actor_id order by a.id desc limit 200", []);
    return { entries: rows.map((r): AuditEntry => ({ id: String(r.id), at: r.at.toISOString(), actor: r.actor ?? "system", action: r.action, entity: r.entity, entityId: r.entity_id, detail: r.detail })) };
  },
};
