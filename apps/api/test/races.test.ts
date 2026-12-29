import { afterAll, beforeAll, expect, it } from "vitest";
import { createPgDb } from "../src/lib/db-pg";
import { claimUnsent, expandEvents } from "../src/lib/outbox";
import { realPostgres, type RealPostgres } from "./postgres";
import { sampleForm, slot, testApp, type Client, type TestApp } from "./helpers";

// PGlite runs one statement at a time, so it can never show a race. These tests use a real PostgreSQL server with many connections.
let pg: RealPostgres;
let t: TestApp;
let builder: Client;
beforeAll(async () => {
  pg = await realPostgres();
  t = await testApp(createPgDb({ ...pg.config, max: 20 }));
  builder = await t.verifiedBuilder();
});
afterAll(async () => { await t?.close(); await pg?.stop(); });

const flat = async (project: string, label = "R-1") => { const f = sampleForm(); f.layout.unitLabel = label; return t.liveFlat(builder, project, f); };

it("one flat goes to exactly one of eight buyers", async () => {
  const f = await flat((await t.project(builder, "Race One")).id);
  const buyers = await Promise.all(Array.from({ length: 8 }, () => t.buyer()));
  for (const [i, b] of buyers.entries()) await t.visit(b, builder, f, slot(2 + Math.floor(i / 4), i % 4));
  const out = await Promise.all(buyers.map((b) => b.raw("POST", "/reservations", { flatId: f })));
  expect(out.map((r) => r.status).sort()).toEqual([200, ...Array(7).fill(409)]);
});
it("one buyer who presses reserve on two flats at once gets one", async () => {
  const p = (await t.project(builder, "Race Two")).id;
  const [a, b] = [await flat(p, "1"), await flat(p, "2")];
  const c = await t.buyer();
  await t.visit(c, builder, a, slot(5)); await t.visit(c, builder, b, slot(5, 1));
  const out = await Promise.all([a, b].map((flatId) => c.raw("POST", "/reservations", { flatId })));
  expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await Promise.all([a, b].map((id) => t.anyone.ok("GET", `/flats/${id}`)))).map((f) => f.status).sort()).toEqual(["live", "reserved"]);
});
it("a deal unlocks once when twelve buyers join together", async () => {
  const p = (await t.project(builder, "Race Three")).id;
  await flat(p);
  const { deal } = await builder.ok("POST", `/builder/projects/${p}/deal`, { discountPct: 5, minBuyers: 10, days: 10 });
  const buyers = await Promise.all(Array.from({ length: 12 }, () => t.buyer(null)));
  await Promise.all(buyers.map((b) => b.ok("POST", `/deals/${deal.id}/join`)));
  expect((await t.anyone.ok("GET", `/projects/${p}/deal`)).deal).toMatchObject({ status: "unlocked", members: 12 });
  const events = await t.app.services.db.query("select 1 from outbox where type = 'deal.unlocked' and payload ->> 'dealId' = $1", [deal.id]);
  expect(events).toHaveLength(1);
});
it("two visits cannot take the same slot of one builder", async () => {
  const f = await flat((await t.project(builder, "Race Four")).id);
  const buyers = await Promise.all(Array.from({ length: 5 }, () => t.buyer()));
  const out = await Promise.all(buyers.map((b) => b.raw("POST", "/visits", { flatId: f, slotAt: slot(9) })));
  expect(out.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
});
it("cancel and confirm at the same moment end in one clear state", async () => {
  const f = await flat((await t.project(builder, "Race Five")).id);
  const c = await t.buyer();
  await t.visit(c, builder, f, slot(10));
  const { reservation: r } = await c.ok("POST", "/reservations", { flatId: f });
  await Promise.all([c.raw("PATCH", `/reservations/${r.id}`, { action: "cancel" }), builder.raw("PATCH", `/reservations/${r.id}`, { action: "confirm" })]);
  const status = (await c.ok("GET", "/reservations")).reservations[0].status;
  expect(status).toBe("cancelled");
  expect((await t.anyone.ok("GET", `/flats/${f}`)).status).toBe("live");
});
it("two relays never expand or claim the same message", async () => {
  const s = t.app.services;
  const [due] = await s.db.query<{ n: number }>("select count(*) as n from outbox where kind = 'domain' and expanded_at is null", []);
  const drain = async () => { let n = 0; for (let k = await expandEvents(s); k; k = await expandEvents(s)) n += k; return n; };
  expect((await drain()) + (await drain())).toBe(due!.n);
  const [a, b] = await Promise.all([claimUnsent(s, 30), claimUnsent(s, 30)]);
  const ids = [...a, ...b].map((x) => x.id);
  expect(ids.length).toBeGreaterThan(30);
  expect(new Set(ids).size).toBe(ids.length);
});
