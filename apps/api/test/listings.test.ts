import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminQueue, BuilderFlat, FlatCard } from "@homefinder/core";
import { sampleForm, sampleProfile, testApp, type Client, type TestApp } from "./helpers";

let t: TestApp;
let builder: Client;
beforeAll(async () => { t = await testApp(); builder = await t.verifiedBuilder(); });
afterAll(() => t.close());

describe("who may do what", () => {
  it("asks for a login, and keeps each role on its own routes", async () => {
    expect((await t.anyone.fails(401, "GET", "/me")).code).toBe("login_needed");
    const buyer = await t.buyer(null);
    await buyer.fails(403, "GET", "/admin/queue");
    await buyer.fails(403, "GET", "/builder/flats");
    await builder.fails(403, "GET", "/me/matches");
    await builder.fails(403, "POST", "/reservations", { flatId: crypto.randomUUID() });
  });
  it("treats a forged token as no login", async () => { await t.client("x", "Bearer a.b.c").fails(401, "GET", "/me"); });
  it("hides another builder's flat completely", async () => {
    const other = await t.verifiedBuilder();
    const flat = await t.draft(builder, (await t.project(builder, "Private")).id);
    await other.fails(404, "GET", `/builder/flats/${flat.id}`);
    await other.fails(404, "PUT", `/builder/flats/${flat.id}`, { form: {} });
    await other.fails(404, "POST", `/builder/flats/${flat.id}/submit`, {});
    await other.fails(404, "DELETE", `/builder/flats/${flat.id}/photos/${flat.id}`);
    await other.fails(404, "POST", "/builder/flats", { projectId: flat.projectId, form: sampleForm() });
  });
  it("answers 404 to ids that are not ids", async () => { await t.anyone.fails(404, "GET", "/flats/1%27%20or%201=1"); await t.anyone.fails(404, "GET", "/flats/%E0%A4%A"); });
});

describe("from draft to live", () => {
  it("lists the gaps, then needs a floor plan that was really uploaded", async () => {
    const p = await t.project(builder, "Gaps");
    const f = await builder.ok<BuilderFlat>("POST", "/builder/flats", { projectId: p.id, form: { layout: { unitLabel: "1" } } });
    expect(f.problems.length).toBeGreaterThan(5);
    const first = await builder.fails(422, "POST", `/builder/flats/${f.id}/submit`, {});
    expect(first.problems!.some((x) => x.message === "Upload the floor plan")).toBe(true);
    const form = sampleForm(); form.layout.unitLabel = "1";
    await builder.ok("PUT", `/builder/flats/${f.id}`, { form });
    await builder.ok("POST", `/builder/flats/${f.id}/photos`, { kind: "floor_plan", contentType: "image/png", sizeBytes: 10 });
    expect((await builder.fails(422, "POST", `/builder/flats/${f.id}/submit`, {})).problems).toEqual([{ step: 1, path: "photos.floor_plan", message: "Upload the floor plan" }]);
  });
  it("needs a verified builder, and checks again when the company changes", async () => {
    const b = await t.person("builder");
    const { profile } = await b.ok("PUT", "/builder/profile", { companyName: "New Co", reraPromoterNo: "NEW-1" });
    const f = await t.draft(b, (await t.project(b, "Unverified")).id);
    await b.fails(403, "POST", `/builder/flats/${f.id}/submit`, {});
    await t.admin.ok("POST", `/admin/builders/${profile.id}/decide`, { approve: true, note: "" });
    await b.ok("POST", `/builder/flats/${f.id}/submit`, {});
    expect((await b.ok("PUT", "/builder/profile", { companyName: "New Co", reraPromoterNo: "NEW-1" })).profile.status).toBe("verified");
    await t.admin.ok("POST", `/admin/flats/${f.id}/decide`, { version: 1, approve: true, note: "" });
    const shown = async () => (await t.anyone.ok("GET", `/flats/${f.id}`)).builderName;
    const rename = (companyName: string, reraPromoterNo = "NEW-1") => b.ok("PUT", "/builder/profile", { companyName, reraPromoterNo });
    expect((await rename("Famous Co")).profile).toMatchObject({ status: "pending", companyName: "Famous Co" });
    expect(await shown()).toBe("New Co");
    expect((await rename("New Co")).profile.status).toBe("verified");
    await rename("Famous Co");
    await t.admin.ok("POST", `/admin/builders/${profile.id}/decide`, { approve: false, note: "Not your company" });
    expect((await b.ok("GET", "/builder/profile")).profile).toMatchObject({ status: "verified", companyName: "New Co", reviewNote: "Not your company" });
    await rename("Newer Co", "NEW-2");
    await t.admin.ok("POST", `/admin/builders/${profile.id}/decide`, { approve: true, note: "" });
    expect(await shown()).toBe("Newer Co");
    await builder.fails(409, "PUT", "/builder/profile", { companyName: "Copy", reraPromoterNo: "NEW-2" });
  });
  it("shows buyers the approved version until the admin accepts the change", async () => {
    const id = await t.liveFlat(builder, (await t.project(builder, "Versions")).id);
    const form = sampleForm(); form.price.ratePerSqft = 9000;
    const v2 = await builder.ok<BuilderFlat>("PUT", `/builder/flats/${id}`, { form });
    expect(v2.version).toMatchObject({ version: 2, status: "draft", listTotal: 93_70_000 });
    await builder.ok("POST", `/builder/flats/${id}/submit`, {});
    expect((await t.anyone.ok("GET", `/flats/${id}`)).total).toBe(53_70_000);
    const q = await t.admin.ok<AdminQueue>("GET", "/admin/queue");
    expect(q.flats.find((f) => f.flatId === id)).toMatchObject({ previousTotal: 53_70_000, changes: ["Rate per sq ft: ₹5,000 → ₹9,000"] });

    // The builder edits again while the admin is reading version 2.
    form.price.ratePerSqft = 9900;
    await builder.ok("PUT", `/builder/flats/${id}`, { form });
    expect((await t.admin.fails(409, "POST", `/admin/flats/${id}/decide`, { version: 2, approve: true, note: "" })).code).toBe("version_changed");
    await t.approveLatest(builder, id);
    const flat = await t.anyone.ok("GET", `/flats/${id}`);
    expect(flat.listTotal).toBe(1_02_70_000);
    expect(flat.priceHistory.map((h: { version: number }) => h.version)).toEqual([1, 3]);
  });
  it("sends a refused flat back with the reason", async () => {
    const f = await t.draft(builder, (await t.project(builder, "Refused")).id);
    await builder.ok("POST", `/builder/flats/${f.id}/submit`, {});
    await t.admin.fails(400, "POST", `/admin/flats/${f.id}/decide`, { version: 1, approve: false, note: " " });
    await t.admin.ok("POST", `/admin/flats/${f.id}/decide`, { version: 1, approve: false, note: "Wrong floor" });
    expect((await builder.ok<BuilderFlat>("GET", `/builder/flats/${f.id}`)).version).toMatchObject({ status: "rejected", reviewNote: "Wrong floor" });
    await t.anyone.fails(404, "GET", `/flats/${f.id}`);
    expect((await builder.ok<BuilderFlat>("PUT", `/builder/flats/${f.id}`, { form: sampleForm() })).version).toMatchObject({ version: 2, status: "draft" });
  });
  it("refuses the same flat number twice, and copies a flat with its plan", async () => {
    const p = await t.project(builder, "Copies");
    const f = await t.draft(builder, p.id);
    expect((await builder.fails(409, "POST", "/builder/flats", { projectId: p.id, form: sampleForm() })).code).toBe("unit_exists");
    await builder.fails(409, "POST", `/builder/flats/${f.id}/copy`, { unitLabels: ["B-1", "A-301"] });
    const { flats } = await builder.ok<{ flats: BuilderFlat[] }>("POST", `/builder/flats/${f.id}/copy`, { unitLabels: ["B-1", "B-2"] });
    expect(flats.map((x) => [x.unitLabel, x.problems.length])).toEqual([["B-1", 0], ["B-2", 0]]);
    await builder.ok("POST", `/builder/flats/${flats[0]!.id}/submit`, {});
  });
  it("shows new photos only after the next check, and keeps the last floor plan", async () => {
    const id = await t.liveFlat(builder, (await t.project(builder, "Photos")).id);
    const { photo, upload } = await builder.ok("POST", `/builder/flats/${id}/photos`, { kind: "photo", contentType: "image/jpeg", sizeBytes: 9 });
    await t.app.store.put(upload.fields.key, new Uint8Array([1]));
    expect((await t.anyone.ok("GET", `/flats/${id}`)).photos).toHaveLength(1);
    const plan = (await builder.ok<BuilderFlat>("GET", `/builder/flats/${id}`)).photos.find((x) => x.kind === "floor_plan")!;
    await builder.fails(409, "DELETE", `/builder/flats/${id}/photos/${plan.id}`);
    await builder.ok("DELETE", `/builder/flats/${id}/photos/${photo.id}`);
    await builder.fails(400, "POST", `/builder/flats/${id}/photos`, { kind: "photo", contentType: "image/svg+xml", sizeBytes: 9 });
    await builder.fails(400, "POST", `/builder/flats/${id}/photos`, { kind: "photo", contentType: "image/png", sizeBytes: 9e9 });
  });
});

describe("search, offers and comparison", () => {
  it("filters, compares two flats and explains the whole difference", async () => {
    const b = await t.verifiedBuilder();
    const p = await t.project(b, "Search Court", "Hanspal");
    const cheap = sampleForm(); cheap.layout.unitLabel = "S-1"; cheap.price.ratePerSqft = 4000;
    const big = sampleForm(); Object.assign(big.layout, { unitLabel: "S-2", bhk: 3, carpetSqft: 1500 }); big.layout.rooms.push({ name: "Bedroom 3", kind: "bedroom", lengthFt: 11, widthFt: 10 }); big.possession.status = "under_construction";
    const [a, c] = [await t.liveFlat(b, p.id, cheap), await t.liveFlat(b, p.id, big)];
    const find = async (q: string) => (await t.anyone.ok<{ flats: FlatCard[] }>("GET", `/flats?localities=Hanspal&${q}`)).flats.map((f) => f.id);
    expect(await find("")).toEqual([a, c]);
    expect(await find("bhk=3")).toEqual([c]);
    expect(await find("bhk=2,3&maxPrice=5000000")).toEqual([a]);
    expect(await find("readyOnly=1")).toEqual([a]);
    expect(await find("amenities=lift")).toEqual([a, c]);
    expect(await find("amenities=lift,gym")).toEqual([]);
    await t.anyone.fails(400, "GET", "/flats?bhk=99");
    const { comparison, a: left, b: right } = await t.anyone.ok("GET", `/compare?a=${a}&b=${c}`);
    expect(comparison.totalDiff).toBe(right.allIn - left.allIn);
    expect(comparison.rows.reduce((s: number, r: { diff: number }) => s + r.diff, 0)).toBe(comparison.totalDiff);
    await t.anyone.fails(400, "GET", `/compare?a=${a}&b=${a}`);
  });
  it("checks offers and lets them end by themselves", async () => {
    const id = await t.liveFlat(builder, (await t.project(builder, "Offers")).id);
    const end = (d: number) => new Date(t.clock.now.getTime() + d * 864e5).toISOString();
    await builder.fails(400, "PUT", `/builder/flats/${id}/offer`, { price: 53_70_000, endsAt: end(5) });
    await builder.fails(400, "PUT", `/builder/flats/${id}/offer`, { price: 1000, endsAt: end(5) });
    await builder.fails(400, "PUT", `/builder/flats/${id}/offer`, { price: 50_00_000, endsAt: end(-1) });
    await builder.ok("PUT", `/builder/flats/${id}/offer`, { price: 50_00_000, endsAt: end(5) });
    expect(await t.anyone.ok("GET", `/flats/${id}`)).toMatchObject({ total: 50_00_000, priceSource: "offer", listTotal: 53_70_000 });
    const before = t.clock.now;
    t.later(6 * 24);
    expect(await t.anyone.ok("GET", `/flats/${id}`)).toMatchObject({ total: 53_70_000, priceSource: "list", offerEndsAt: null });
    t.clock.now = before;
  });
  it("warns the admin about a price far from other builders nearby", async () => {
    for (let i = 0; i < 3; i++) { const b = await t.verifiedBuilder(); await t.liveFlat(b, (await t.project(b, `Near ${i}`, "Tamando")).id); }
    const b = await t.verifiedBuilder();
    const form = sampleForm(); form.price.ratePerSqft = 12_000;
    const f = await t.draft(b, (await t.project(b, "Pricey", "Tamando")).id, form);
    const sent = await b.ok<BuilderFlat>("POST", `/builder/flats/${f.id}/submit`, {});
    expect(sent.version.warnings[0]).toMatchObject({ check: { level: "high", comparables: 3 } });
    expect(sent.version.warnings[0]!.message).toMatch(/above similar flats/);
  });
  it("answers a plain question with real flats only", async () => {
    const out = await t.anyone.ok("POST", "/assistant", { question: "2 BHK in Patia under 80 lakh" });
    expect(out).toMatchObject({ usedAi: false, filters: { bhk: [2], localities: ["Patia"], maxPrice: 80_00_000 } });
    expect(out.flats.length).toBeGreaterThan(0);
    expect((await t.anyone.ok("POST", "/assistant", { question: "hello there" })).flats).toEqual([]);
  });
  it("saves flats per buyer, and counts views and wishes for the admin", async () => {
    const id = await t.liveFlat(builder, (await t.project(builder, "Saved", "Nayapalli")).id);
    const [a, b] = [await t.buyer({ localities: ["Nayapalli"] }), await t.buyer()];
    await a.ok("PUT", `/me/saved/${id}`);
    await t.anyone.ok("GET", `/flats/${id}`);
    expect((await a.ok("GET", "/me/saved")).flats.map((f: FlatCard) => f.id)).toEqual([id]);
    expect((await b.ok("GET", "/me/saved")).flats).toEqual([]);
    expect((await builder.ok<BuilderFlat>("GET", `/builder/flats/${id}`)).saves).toBe(1);
    const report = await t.admin.ok("GET", "/admin/report");
    expect(report.byLocality.find((l: { locality: string }) => l.locality === "Nayapalli")).toEqual({ locality: "Nayapalli", buyersWant: 1, liveFlats: 1, views: 1 });
    await t.admin.ok("POST", `/admin/flats/${id}/visibility`, { hidden: true, note: "Test" });
    await t.anyone.fails(404, "GET", `/flats/${id}`);
    expect((await a.ok("GET", "/me/saved")).flats).toEqual([]);
    await t.admin.ok("POST", `/admin/flats/${id}/visibility`, { hidden: false, note: "" });
    await t.anyone.ok("GET", `/flats/${id}`);
  });
  it("ranks matches and says how many were left out", async () => {
    const c = await t.buyer({ budgetMax: 70_00_000 });
    const m = await c.ok("GET", "/me/matches");
    const scores = m.matches.map((x: { result: { score: number } }) => x.result.score);
    expect(scores.length).toBeGreaterThan(0);
    expect(scores).toEqual([...scores].sort((a: number, b: number) => b - a));
    expect(m.skipped.bhk + m.skipped.budget).toBeGreaterThan(0);
    await c.fails(400, "PUT", "/me/profile", { ...sampleProfile(), localities: ["Atlantis"] });
  });
});
