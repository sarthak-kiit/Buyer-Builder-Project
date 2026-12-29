import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AMENITY_KEYS, LOCALITY_NAMES, checkForm, compareFlats, flatDraftSchema, priceFlat, rupees,
  type BuilderProfile, type FlatDraft, type FlatStatus, type PhotoKind, type ProjectInput, type ProjectView, type VersionStatus,
} from "@homefinder/core";
import { MAX_UPLOAD_BYTES, photoTypes, type Queryable, type Services } from "../ports";
import { isUniqueViolation } from "../lib/db-pg";
import { audit, emit } from "../lib/events";
import { FLOOR_PLAN_MISSING, builderFlats, priceWarnings } from "../lib/builder-flats";
import { activeDeals, loadCards, loadDetail, priceForBuyer } from "../lib/flats";
import { HttpError, conflict, notFound, type Ctx, type RouteTable } from "../lib/http";
import { builderProfiles, requireVerifiedBuilder } from "../lib/people";

const line = (min: number, max: number) => z.string().trim().min(min).max(max).regex(/^[^\u0000-\u001f\u007f]*$/, "Use one line of plain text");
const uuid = z.uuid();
const MAX_PHOTOS = 20;
const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

const profileInput = z.object({ companyName: line(2, 100), reraPromoterNo: line(3, 60) });
const projectInput: z.ZodType<ProjectInput> = z.object({
  name: line(2, 100), locality: z.enum(LOCALITY_NAMES), address: line(5, 200), reraNo: line(3, 60), description: z.string().trim().max(2000),
  lat: z.number().min(19.9, "Choose a point in or near Bhubaneswar").max(20.7, "Choose a point in or near Bhubaneswar"),
  lng: z.number().min(85.4, "Choose a point in or near Bhubaneswar").max(86.2, "Choose a point in or near Bhubaneswar"),
});
const offerInput = z.union([z.object({ price: z.null() }), z.object({ price: rupees.min(1), endsAt: z.iso.datetime({ offset: true }) })]);

const list = (v: string | undefined) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
const flatQuery = z.object({
  bhk: z.array(z.coerce.number().int().min(1).max(6)).max(6).optional(),
  maxPrice: z.coerce.number().positive().max(1_000_000_000).optional(),
  localities: z.array(z.enum(LOCALITY_NAMES)).max(LOCALITY_NAMES.length).optional(),
  amenities: z.array(z.enum(AMENITY_KEYS)).max(AMENITY_KEYS.length).optional(),
  readyOnly: z.enum(["0", "1"]).optional(),
  sort: z.enum(["price", "newest"]).default("price"),
});

const builderProfile = async (q: Queryable, id: string): Promise<BuilderProfile | null> => (await builderProfiles(q, "user_id = $1", [id]))[0] ?? null;

async function projectViews(q: Queryable, builderId: string, now: Date, id: string | null = null): Promise<ProjectView[]> {
  const rows = await q.query<{ id: string; name: string; locality: string; address: string; lat: number; lng: number; rera_no: string; description: string; live: number; total: number }>(
    `select p.*, (select count(*) from flats f where f.project_id = p.id and f.status = 'live') as live, (select count(*) from flats f where f.project_id = p.id) as total
     from projects p where p.builder_id = $1 and ($2::uuid is null or p.id = $2) order by p.created_at desc`, [builderId, id]);
  const deals = await activeDeals(q, rows.map((r) => r.id), null, now);
  return rows.map((r) => ({ id: r.id, name: r.name, locality: r.locality, address: r.address, lat: r.lat, lng: r.lng, reraNo: r.rera_no, description: r.description, liveFlats: r.live, totalFlats: r.total, deal: deals.get(r.id) ?? null }));
}

/** Locks one flat of this builder for the rest of the transaction. Someone else's flat looks like a missing one. */
async function lockOwnFlat(q: Queryable, flatId: string, builderId: string) {
  const [f] = await q.query<{ id: string; project_id: string; unit_label: string; status: FlatStatus; live_version: number | null; locality: string }>(
    `select f.id, f.project_id, f.unit_label, f.status, f.live_version, p.locality from flats f join projects p on p.id = f.project_id
     where f.id = $1 and p.builder_id = $2 for update of f`, [flatId, builderId]);
  if (!f) throw notFound("That flat");
  const [v] = await q.query<{ version: number; status: VersionStatus; form: FlatDraft }>("select version, status, form from flat_versions where flat_id = $1 order by version desc limit 1", [flatId]);
  return { ...f, latest: v! };
}
const editable = (status: FlatStatus) => {
  if (status === "reserved" || status === "handed_over") throw conflict("flat_taken", "A buyer has this flat, so it cannot be changed");
};
const labelTaken = (e: unknown): never => {
  if (isUniqueViolation(e, "flats_project_id_unit_label_key")) throw conflict("unit_exists", "This project already has a flat with that number");
  throw e;
};
/** The total is stored with a draft only when the form is complete, so nobody sees half a price. */
const draftTotal = (form: FlatDraft) => { const c = checkForm(form); return c.ok ? priceFlat(c.form).listTotal : null; };

async function oneFlat({ services, user }: Pick<Ctx, "services" | "user">, id: string) {
  const [flat] = await builderFlats(services.db, services, user.id, [id]);
  if (!flat) throw notFound("That flat");
  return flat;
}

export const listings: RouteTable = {
  me: async ({ user }) => user,

  listFlats: async ({ services, query }) => {
    const parsed = flatQuery.safeParse({ ...query, bhk: list(query.bhk), localities: list(query.localities), amenities: list(query.amenities), sort: query.sort || undefined, maxPrice: query.maxPrice || undefined, readyOnly: query.readyOnly || undefined });
    if (!parsed.success) throw new HttpError(400, "bad_input", "Check the search filters");
    const f = parsed.data;
    const cards = await loadCards(services.db, services,
      `f.status = 'live' and ($1::int[] is null or v.bhk = any($1)) and ($2::text[] is null or p.locality = any($2))
       and ($3::boolean is false or v.form -> 'possession' ->> 'status' = 'ready')
       and not exists (select 1 from unnest($4::text[]) k where v.form -> 'amenities' -> k ->> 'status' = 'unavailable')
       order by v.decided_at desc, f.id`,
      [f.bhk ?? null, f.localities ?? null, f.readyOnly === "1", f.amenities ?? []]);
    // The price depends on offers, so the limit is applied to the price people see and not to the stored one.
    const flats = cards.filter((c) => f.maxPrice === undefined || c.total <= f.maxPrice);
    if (f.sort === "price") flats.sort((a, b) => a.total - b.total);
    return { flats };
  },

  getFlat: async ({ services, params }) => {
    const flat = await loadDetail(services.db, services, params.id!);
    // Counting views is a nice-to-have. It must never stop the page from opening.
    await services.kv.addView(flat.id).catch((e: Error) => console.error(JSON.stringify({ level: "warn", message: `view count: ${e.message}` })));
    return flat;
  },

  compare: async ({ services, query }) => {
    const ids = z.object({ a: uuid, b: uuid }).safeParse(query);
    if (!ids.success || ids.data.a === ids.data.b) throw new HttpError(400, "bad_input", "Choose two different flats");
    const [a, b] = await Promise.all([loadDetail(services.db, services, ids.data.a), loadDetail(services.db, services, ids.data.b)]);
    return { a, b, comparison: compareFlats({ form: a.form, price: a.breakdown }, { form: b.form, price: b.breakdown }) };
  },

  builderProfileGet: async ({ services, user }) => ({ profile: await builderProfile(services.db, user.id) }),

  builderProfilePut: async ({ services, user, body }) => {
    const input = body(profileInput);
    try {
      await services.db.tx(async (q) => {
        const [now] = await q.query<{ company_name: string; rera_promoter_no: string; status: string; changing: boolean }>("select company_name, rera_promoter_no, status, new_company_name is not null as changing from builders where user_id = $1 for update", [user.id]);
        const [taken] = await q.query("select 1 from builders where rera_promoter_no = $1 and user_id <> $2", [input.reraPromoterNo, user.id]);
        if (taken) throw conflict("rera_exists", "Another builder already uses that RERA promoter number");
        if (!now) {
          await q.query("insert into builders (user_id, company_name, rera_promoter_no) values ($1, $2, $3)", [user.id, input.companyName, input.reraPromoterNo]);
        } else if (now.status === "verified" || now.changing) {
          // Buyers keep seeing the checked details until the admin accepts the new ones. Typing the old ones again takes the change back.
          const same = now.company_name === input.companyName && now.rera_promoter_no === input.reraPromoterNo;
          await q.query("update builders set status = $2, new_company_name = $3, new_rera_promoter_no = $4, review_note = null where user_id = $1", [user.id, same ? "verified" : "pending", same ? null : input.companyName, same ? null : input.reraPromoterNo]);
        } else {
          await q.query("update builders set status = 'pending', company_name = $2, rera_promoter_no = $3, review_note = null where user_id = $1", [user.id, input.companyName, input.reraPromoterNo]);
        }
        await audit(q, user.id, "builder.saved", "builder", user.id, input);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict("rera_exists", "Another builder already uses that RERA promoter number");
      throw e;
    }
    return { profile: await builderProfile(services.db, user.id) };
  },

  builderProjects: async ({ services, user }) => ({ projects: await projectViews(services.db, user.id, services.now()) }),

  builderProjectCreate: async ({ services, user, body }) => {
    const p = body(projectInput);
    if (!(await builderProfile(services.db, user.id))) throw conflict("profile_missing", "Enter your company details first");
    try {
      const [row] = await services.db.query<{ id: string }>(
        "insert into projects (builder_id, name, locality, address, lat, lng, rera_no, description) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
        [user.id, p.name, p.locality, p.address, p.lat, p.lng, p.reraNo, p.description]);
      return { project: (await projectViews(services.db, user.id, services.now(), row!.id))[0] };
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict("rera_exists", "Another project already uses that RERA number");
      throw e;
    }
  },

  builderFlats: async ({ services, user }) => ({ flats: await builderFlats(services.db, services, user.id) }),
  builderFlatGet: async (ctx) => oneFlat(ctx, ctx.params.id!),

  builderFlatCreate: async (ctx) => {
    const { services, user } = ctx;
    const { projectId, form } = ctx.body(z.object({ projectId: uuid, form: flatDraftSchema }));
    const label = form.layout?.unitLabel;
    if (!label) throw new HttpError(400, "bad_input", "Give the flat a number");
    const id = await services.db.tx(async (q) => {
      const [p] = await q.query("select 1 from projects where id = $1 and builder_id = $2", [projectId, user.id]);
      if (!p) throw notFound("That project");
      const [f] = await q.query<{ id: string }>("insert into flats (project_id, unit_label) values ($1, $2) returning id", [projectId, label]);
      await q.query("insert into flat_versions (flat_id, version, form, list_total) values ($1, 1, $2, $3)", [f!.id, JSON.stringify(form), draftTotal(form)]);
      return f!.id;
    }).catch(labelTaken);
    return oneFlat(ctx, id);
  },

  builderFlatSave: async (ctx) => {
    const { services, user, params } = ctx;
    const { form } = ctx.body(z.object({ form: flatDraftSchema }));
    await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      editable(f.status);
      const label = form.layout?.unitLabel;
      if (label && label !== f.unit_label) {
        if (f.live_version !== null) throw conflict("unit_locked", "The flat number cannot change after the flat has been approved");
        await q.query("update flats set unit_label = $2 where id = $1", [f.id, label]);
      }
      if (f.latest.status === "draft") {
        await q.query("update flat_versions set form = $3, list_total = $4 where flat_id = $1 and version = $2", [f.id, f.latest.version, JSON.stringify(form), draftTotal(form)]);
      } else {
        // An edit while the admin is still looking takes the old version out of the queue.
        if (f.latest.status === "pending") await q.query("update flat_versions set status = 'superseded' where flat_id = $1 and version = $2", [f.id, f.latest.version]);
        await q.query("insert into flat_versions (flat_id, version, form, list_total) values ($1, $2, $3, $4)", [f.id, f.latest.version + 1, JSON.stringify(form), draftTotal(form)]);
      }
      await q.query("update flats set updated_at = now() where id = $1", [f.id]);
    }).catch(labelTaken);
    return oneFlat(ctx, params.id!);
  },

  builderFlatSubmit: async (ctx) => {
    const { services, user, params } = ctx;
    await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      editable(f.status);
      if (f.latest.status !== "draft") throw conflict("nothing_to_submit", f.latest.status === "pending" ? "The admin is already checking this version" : "Change something first, then submit");
      const check = checkForm(f.latest.form);
      const problems = check.ok ? [] : check.problems;
      if (check.ok && check.form.layout.unitLabel !== f.unit_label) problems.push({ step: 1, path: "layout.unitLabel", message: "Save the flat number again" });
      const plans = await q.query<{ file_key: string }>("select file_key from flat_photos where flat_id = $1 and kind = 'floor_plan'", [f.id]);
      const uploaded = await Promise.all(plans.map((p) => services.files.exists(p.file_key)));
      if (!uploaded.includes(true)) problems.push(FLOOR_PLAN_MISSING);
      if (!check.ok || problems.length) throw new HttpError(422, "form_incomplete", "Some answers are missing or do not fit together", problems);
      await requireVerifiedBuilder(q, user.id);

      const { listTotal } = priceFlat(check.form);
      const warnings = await priceWarnings(q, check.form, listTotal, f.locality, user.id);
      await q.query(
        `update flat_versions set status = 'pending', submitted_at = $3, form = $4, list_total = $5, per_sqft = $6, bhk = $7, carpet_sqft = $8, warnings = $9, review_note = null
         where flat_id = $1 and version = $2`,
        [f.id, f.latest.version, services.now().toISOString(), JSON.stringify(check.form), listTotal, Math.round(listTotal / check.form.layout.carpetSqft), check.form.layout.bhk, check.form.layout.carpetSqft, JSON.stringify(warnings)]);
      await audit(q, user.id, "flat.submitted", "flat", f.id, { version: f.latest.version, listTotal });
    });
    return oneFlat(ctx, params.id!);
  },

  builderFlatCopy: async ({ services, user, params, body }) => {
    const { unitLabels } = body(z.object({ unitLabels: z.array(line(1, 20)).min(1).max(20) }));
    if (new Set(unitLabels).size !== unitLabels.length) throw new HttpError(400, "bad_input", "Each new flat needs its own number");
    const { ids, copies } = await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      const photos = await q.query<{ kind: PhotoKind; file_key: string }>("select kind, file_key from flat_photos where flat_id = $1 order by created_at, id", [f.id]);
      const ids: string[] = [];
      const copies: { from: string; to: string }[] = [];
      for (const label of unitLabels) {
        const form: FlatDraft = { ...f.latest.form, layout: { ...f.latest.form.layout, unitLabel: label } };
        const [n] = await q.query<{ id: string }>("insert into flats (project_id, unit_label) values ($1, $2) returning id", [f.project_id, label]);
        await q.query("insert into flat_versions (flat_id, version, form, list_total) values ($1, 1, $2, $3)", [n!.id, JSON.stringify(form), draftTotal(form)]);
        for (const p of photos) {
          const to = `flats/${n!.id}/${randomUUID()}.${p.file_key.split(".").pop()}`;
          await q.query("insert into flat_photos (flat_id, kind, file_key, created_at) values ($1, $2, $3, $4)", [n!.id, p.kind, to, services.now().toISOString()]);
          copies.push({ from: p.file_key, to });
        }
        ids.push(n!.id);
      }
      return { ids, copies };
    }).catch(labelTaken);
    // A photo that was never uploaded has nothing to copy. The submit step finds a missing floor plan.
    for (const c of copies) if (await services.files.exists(c.from)) await services.files.copy(c.from, c.to);
    return { flats: await builderFlats(services.db, services, user.id, ids) };
  },

  builderFlatOffer: async (ctx) => {
    const { services, user, params } = ctx;
    const input = ctx.body(offerInput);
    const now = services.now();
    await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      if (input.price === null) {
        await q.query("update flats set offer_price = null, offer_ends_at = null, updated_at = now() where id = $1", [f.id]);
        await audit(q, user.id, "offer.removed", "flat", f.id);
        return;
      }
      if (f.status !== "live") throw conflict("not_live", "Only a flat on the website can have an offer");
      await requireVerifiedBuilder(q, user.id);
      const days = (Date.parse(input.endsAt) - now.getTime()) / 86_400_000;
      if (days <= 0 || days > 90) throw new HttpError(400, "bad_input", "The offer must end within the next 90 days");
      const before = await priceForBuyer(q, f.id, null, now);
      if (input.price >= before.listTotal) throw new HttpError(400, "bad_input", "The offer must be lower than the normal price");
      if (input.price < before.listTotal / 2) throw new HttpError(400, "bad_input", "The offer is less than half the normal price. Check the number");
      await q.query("update flats set offer_price = $2, offer_ends_at = $3, updated_at = now() where id = $1", [f.id, input.price, input.endsAt]);
      await audit(q, user.id, "offer.set", "flat", f.id, { price: input.price, endsAt: input.endsAt });
      if (input.price < before.best.total) await emit(q, "flat.price_dropped", { flatId: f.id, from: before.best.total, to: input.price });
    });
    return oneFlat(ctx, params.id!);
  },

  builderPhotoUpload: async ({ services, user, params, body }) => {
    const { kind, contentType } = body(z.object({ kind: z.enum(["photo", "floor_plan", "brochure"]), contentType: z.string().max(100), sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES, "The file is larger than 8 MB") }));
    if (!photoTypes[kind].includes(contentType)) throw new HttpError(400, "bad_input", kind === "brochure" ? "A brochure must be a PDF" : `Use one of: ${photoTypes[kind].map((t) => EXTENSION[t]).join(", ")}`);
    const row = await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      editable(f.status);
      const [n] = await q.query<{ n: number }>("select count(*) as n from flat_photos where flat_id = $1", [f.id]);
      if (n!.n >= MAX_PHOTOS) throw conflict("too_many_photos", `A flat can have ${MAX_PHOTOS} files. Delete one first`);
      // Same clock as submitted_at, because approval covers the photos added before the builder pressed submit.
      const [p] = await q.query<{ id: string; file_key: string }>("insert into flat_photos (flat_id, kind, file_key, created_at) values ($1, $2, $3, $4) returning id, file_key", [f.id, kind, `flats/${f.id}/${randomUUID()}.${EXTENSION[contentType]}`, services.now().toISOString()]);
      return p!;
    });
    const [upload, url] = await Promise.all([services.files.uploadForm(row.file_key, contentType, MAX_UPLOAD_BYTES), services.files.link(row.file_key)]);
    return { photo: { id: row.id, kind, url, approved: false }, upload };
  },

  builderPhotoDelete: async ({ services, user, params }) => {
    const key = await services.db.tx(async (q) => {
      const f = await lockOwnFlat(q, params.id!, user.id);
      editable(f.status);
      const photos = await q.query<{ id: string; kind: PhotoKind; file_key: string }>("select id, kind, file_key from flat_photos where flat_id = $1", [f.id]);
      const photo = photos.find((p) => p.id === params.photoId);
      if (!photo) throw notFound("That photo");
      const lastPlan = photo.kind === "floor_plan" && photos.filter((p) => p.kind === "floor_plan").length === 1;
      if (lastPlan && (f.live_version !== null || f.latest.status === "pending")) throw conflict("floor_plan_needed", "Upload the new floor plan before you delete this one");
      await q.query("delete from flat_photos where id = $1", [photo.id]);
      return photo.file_key;
    });
    await services.files.remove(key);
    return { ok: true };
  },
};
