import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MyFlat, ReservationView } from "@homefinder/core";
import { sampleForm, slot, testApp, type Client, type TestApp } from "./helpers";

let t: TestApp;
let builder: Client;
let projectId: string;
let unit = 0;
const newFlat = (pid = projectId) => { const f = sampleForm(); f.layout.unitLabel = `U-${++unit}`; return t.liveFlat(builder, pid, f); };
beforeAll(async () => { t = await testApp(); builder = await t.verifiedBuilder(); projectId = (await t.project(builder)).id; });
afterAll(() => t.close());

describe("site visits", () => {
  it("accepts only sensible slots and refuses clashes", async () => {
    const [a, b] = [await t.buyer(), await t.buyer()];
    const [f, g] = [await newFlat(), await newFlat()];
    for (const bad of [slot(-1), slot(40), slot(2, 9), new Date(Date.parse(slot(2)) + 60_000).toISOString()]) await a.fails(400, "POST", "/visits", { flatId: f, slotAt: bad });
    const { visit } = await a.ok("POST", "/visits", { flatId: f, slotAt: slot(2) });
    expect(visit.contact).toMatch(/^Company of/);
    expect((await b.fails(409, "POST", "/visits", { flatId: g, slotAt: slot(2) })).code).toBe("slot_taken");
    expect((await a.fails(409, "POST", "/visits", { flatId: f, slotAt: slot(3) })).code).toBe("visit_exists");
    await a.fails(403, "PATCH", `/visits/${visit.id}`, { status: "confirmed" });
    await b.fails(404, "PATCH", `/visits/${visit.id}`, { status: "cancelled" });
    await builder.ok("PATCH", `/visits/${visit.id}`, { status: "confirmed" });
    await builder.fails(409, "PATCH", `/visits/${visit.id}`, { status: "done" });
    expect((await builder.ok("GET", "/visits")).visits.find((v: { id: string }) => v.id === visit.id).contact).toBe(a.email);
    await a.ok("PATCH", `/visits/${visit.id}`, { status: "cancelled" });
    await b.ok("POST", "/visits", { flatId: g, slotAt: slot(2) });
  });
});

describe("reservations", () => {
  it("needs a confirmed visit, holds one flat per buyer and pins the version", async () => {
    const c = await t.buyer();
    const [f, g] = [await newFlat(), await newFlat()];
    expect((await c.fails(409, "POST", "/reservations", { flatId: f })).code).toBe("visit_needed");
    expect(await c.ok<MyFlat>("GET", `/me/flats/${f}`)).toMatchObject({ canReserve: false, blocked: expect.stringMatching(/visit/) });
    await t.visit(c, builder, f, slot(4)); await t.visit(c, builder, g, slot(4, 1));
    expect((await c.ok<MyFlat>("GET", `/me/flats/${f}`)).canReserve).toBe(true);
    const { reservation } = await c.ok<{ reservation: ReservationView }>("POST", "/reservations", { flatId: f });
    expect(reservation).toMatchObject({ status: "held", price: 53_70_000, priceSource: "list" });
    expect(reservation.promised.find((p) => p.itemKey === "material.mainDoor")?.value).toBe("Teak wood");
    expect((await c.fails(409, "POST", "/reservations", { flatId: g })).code).toBe("one_at_a_time");
    await builder.fails(409, "PUT", `/builder/flats/${f}`, { form: sampleForm() });
    await t.admin.fails(409, "POST", `/admin/flats/${f}/visibility`, { hidden: true, note: "no" });
    await (await t.buyer()).fails(404, "PATCH", `/reservations/${reservation.id}`, { action: "cancel" });
    await c.fails(403, "PATCH", `/reservations/${reservation.id}`, { action: "confirm" });
    await c.ok("PATCH", `/reservations/${reservation.id}`, { action: "cancel" });
    expect((await t.anyone.ok("GET", `/flats/${f}`)).status).toBe("live");
    await c.ok("POST", "/reservations", { flatId: g });
  });
  it("ends a hold after 48 hours and frees the flat", async () => {
    const c = await t.buyer();
    const f = await newFlat();
    await t.visit(c, builder, f, slot(5));
    const { reservation } = await c.ok("POST", "/reservations", { flatId: f });
    const before = t.clock.now;
    t.later(49);
    await builder.fails(409, "PATCH", `/reservations/${reservation.id}`, { action: "confirm" });
    expect((await c.ok("GET", "/reservations")).reservations[0].status).toBe("expired");
    expect((await t.anyone.ok("GET", `/flats/${f}`)).status).toBe("live");
    t.clock.now = before;
  });
  it("lets trust fall only when the promise was really broken, and reviews count once", async () => {
    const b = await t.verifiedBuilder();
    const f = await t.liveFlat(b, (await t.project(b, "Handover House")).id);
    const c = await t.buyer();
    await t.visit(c, b, f, slot(6));
    const { reservation: r } = await c.ok("POST", "/reservations", { flatId: f });
    const url = `/reservations/${r.id}`;
    const trust = async () => (await b.ok("GET", "/builder/profile")).profile.trust;
    await b.ok("PATCH", url, { action: "confirm" });
    await b.fails(409, "PATCH", url, { action: "cancel" });
    await c.fails(409, "POST", `${url}/handover-check`, { broken: [] });
    await b.ok("PATCH", url, { action: "handover" });
    await c.fails(409, "PATCH", url, { action: "cancel" });
    await c.fails(400, "POST", `${url}/handover-check`, { broken: [{ itemKey: "material.roof", received: "x", note: "" }] });
    const broken = ["material.mainDoor", "material.floor", "amenity.lift"].map((itemKey) => ({ itemKey, received: "Something else", note: "" }));
    const { reservation } = await c.ok<{ reservation: ReservationView }>("POST", `${url}/handover-check`, { broken });
    await c.fails(409, "POST", `${url}/handover-check`, { broken: [] });
    expect(await trust()).toBe(70);
    const [door, floor, lift] = broken.map((x) => reservation.issues.find((i) => i.itemKey === x.itemKey)!.id);
    await b.ok("POST", `/issues/${door}/reply`, { accept: true, reply: "Sorry" });
    expect(await trust()).toBe(66);
    await b.ok("POST", `/issues/${floor}/reply`, { accept: false, reply: "No" });
    await b.fails(409, "POST", `/issues/${floor}/reply`, { accept: true, reply: "" });
    await t.admin.ok("POST", `/admin/issues/${floor}/decide`, { uphold: false, note: "Photo shows it is right" });
    expect(await trust()).toBe(66);
    await t.admin.ok("POST", `/admin/issues/${lift}/decide`, { uphold: true, note: "" });
    await t.admin.fails(409, "POST", `/admin/issues/${lift}/decide`, { uphold: true, note: "" });
    expect(await trust()).toBe(62);
    await c.fails(400, "POST", `${url}/review`, { stars: 6, comment: "" });
    await c.ok("POST", `${url}/review`, { stars: 5, comment: "Fine" });
    expect((await c.fails(409, "POST", `${url}/review`, { stars: 1, comment: "" })).code).toBe("already_reviewed");
    expect(await trust()).toBe(67);
  });
});

describe("group deals", () => {
  it("unlocks at ten buyers, only for members, from the price frozen on opening day", async () => {
    const pid = (await t.project(builder, "Deal Towers")).id;
    const f = await newFlat(pid);
    const open = { discountPct: 10, minBuyers: 10, days: 30 };
    await builder.fails(400, "POST", `/builder/projects/${pid}/deal`, { ...open, minBuyers: 2 });
    const { deal } = await builder.ok("POST", `/builder/projects/${pid}/deal`, open);
    expect((await builder.fails(409, "POST", `/builder/projects/${pid}/deal`, open)).code).toBe("deal_exists");

    // The builder raises the price after opening the deal. The discount must still come off the old price.
    const form = sampleForm(); form.layout.unitLabel = `U-${unit}`; form.price.ratePerSqft = 6000;
    await builder.ok("PUT", `/builder/flats/${f}`, { form });
    await t.approveLatest(builder, f);

    const members = await Promise.all(Array.from({ length: 10 }, () => t.buyer(null)));
    for (const m of members.slice(0, 9)) await m.ok("POST", `/deals/${deal.id}/join`);
    await members[0]!.ok("POST", `/deals/${deal.id}/join`);
    expect((await t.anyone.ok("GET", `/projects/${pid}/deal`)).deal).toMatchObject({ status: "open", members: 9, joined: false });
    expect((await members[9]!.ok("POST", `/deals/${deal.id}/join`)).deal).toMatchObject({ status: "unlocked", members: 10, joined: true });

    expect((await members[0]!.ok<MyFlat>("GET", `/me/flats/${f}`)).price).toMatchObject({ total: 48_33_000, source: "group_deal" });
    expect((await (await t.buyer(null)).ok<MyFlat>("GET", `/me/flats/${f}`)).price).toMatchObject({ total: 63_70_000, source: "list" });
    expect((await members[9]!.ok("DELETE", `/deals/${deal.id}/join`)).deal).toMatchObject({ status: "unlocked", members: 9, joined: false });
    expect((await members[9]!.ok<MyFlat>("GET", `/me/flats/${f}`)).price.source).toBe("list");
    expect((await members[0]!.ok("GET", "/me/deals")).deals).toHaveLength(1);

    await t.visit(members[1]!, builder, f, slot(7));
    expect((await members[1]!.ok("POST", "/reservations", { flatId: f })).reservation).toMatchObject({ price: 48_33_000, priceSource: "group_deal" });
    const before = t.clock.now;
    t.later(15 * 24);
    expect((await members[0]!.ok<MyFlat>("GET", `/me/flats/${f}`)).price.source).toBe("list");
    expect((await (await t.buyer(null)).fails(409, "POST", `/deals/${deal.id}/join`)).code).toBe("deal_closed");
    t.clock.now = before;
  });
});
