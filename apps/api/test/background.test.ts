import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimUnsent, expandEvents, markSent } from "../src/lib/outbox";
import { sendOnce } from "../src/lib/mailer";
import { createFileKv } from "../src/local/kv-file";
import { sampleForm, slot, testApp, type Client, type TestApp } from "./helpers";

let t: TestApp;
let builder: Client;
let projectId: string;
beforeAll(async () => { t = await testApp(); builder = await t.verifiedBuilder(); projectId = (await t.project(builder, "Mail Mansion")).id; });
afterAll(() => t.close());

describe("emails", () => {
  it("tells matching buyers about a new flat, once, and nobody else", async () => {
    const [match, wrongSize, poor] = [await t.buyer(), await t.buyer({ bhk: [4] }), await t.buyer({ budgetMax: 20_00_000 })];
    const id = await t.liveFlat(builder, projectId);
    await t.app.tick(); await t.app.tick();
    expect(t.mailsTo(match).map((m) => m.subject)).toEqual([expect.stringMatching(/^New match: A-301, Mail Mansion scores \d+/)]);
    expect([...t.mailsTo(wrongSize), ...t.mailsTo(poor)]).toEqual([]);

    await match.ok("PUT", `/me/saved/${id}`);
    await builder.ok("PUT", `/builder/flats/${id}/offer`, { price: 50_00_000, endsAt: new Date(t.clock.now.getTime() + 864e5).toISOString() });
    await t.app.tick();
    expect(t.mailsTo(match)[0]).toMatchObject({ subject: "Price dropped: A-301, Mail Mansion", text: expect.stringContaining("₹53,70,000 to ₹50,00,000") });

    await t.visit(match, builder, id, slot(2));
    await match.ok("POST", "/reservations", { flatId: id });
    await t.app.tick();
    expect(t.mailsTo(builder).map((m) => m.subject)).toEqual(expect.arrayContaining(["New site visit: A-301, Mail Mansion", "Flat reserved: A-301, Mail Mansion"]));
    t.later(49);
    await t.app.tick(); await t.app.tick();
    expect(t.mailsTo(match)[0]!.subject).toMatch(/^Reservation expired/);
  });
  it("offers a message again only after the lease ends, and never after it was sent", async () => {
    await t.app.tick();
    const { db } = t.app.services;
    await db.query("insert into outbox (kind, type, payload) values ('email', 'email.send', $1)", [JSON.stringify({ to: "a@b.c", subject: "s", text: "t" })]);
    const [first] = await claimUnsent(t.app.services);
    expect(first).toMatchObject({ attempts: 1, payload: { to: "a@b.c" } });
    expect(await claimUnsent(t.app.services)).toEqual([]);
    t.later(0.1);
    const [again] = await claimUnsent(t.app.services);
    expect(again).toMatchObject({ id: first!.id, attempts: 2 });
    await markSent(t.app.services, [first!.id]);
    t.later(1);
    expect(await claimUnsent(t.app.services)).toEqual([]);
  });
  it("loses the event together with the change when a transaction fails", async () => {
    const { db } = t.app.services;
    await expect(db.tx(async (q) => { await q.query("insert into outbox (kind, type, payload) values ('domain', 'flat.live', '{}')", []); throw new Error("stop"); })).rejects.toThrow("stop");
    expect(await expandEvents(t.app.services)).toBe(0);
  });
  it("sends one email for a repeated message, and tries again after a failure", async () => {
    const kv = createFileKv();
    const sent: string[] = [];
    let broken = true;
    const mailer = { async send(m: { id: string }) { if (broken) throw new Error("SES is down"); sent.push(m.id); } };
    const mail = { id: "1", to: "a@b.c", subject: "s", text: "t" };
    await expect(sendOnce({ kv, mailer }, mail)).rejects.toThrow("SES is down");
    broken = false;
    expect([await sendOnce({ kv, mailer }, mail), await sendOnce({ kv, mailer }, mail)]).toEqual([true, false]);
    expect(sent).toEqual(["1"]);
  });
});

describe("login", () => {
  const start = async (email: string, role = "buyer") => { const { session } = await t.anyone.ok("POST", "/auth/start", { email, role }); return { email, role, session, code: t.app.mailbox.find((m) => m.to === email)!.text.match(/\d{6}/)![0] }; };
  it("works once, for the right email only, and stops after three wrong codes", async () => {
    const a = await start("once@test.example");
    await t.anyone.fails(401, "POST", "/auth/verify", { ...a, email: "other@test.example" });
    await t.anyone.ok("POST", "/auth/verify", a);
    await t.anyone.fails(401, "POST", "/auth/verify", a);
    const b = await start("guess@test.example");
    const wrong = b.code === "111111" ? "222222" : "111111";
    for (let i = 0; i < 3; i++) await t.anyone.fails(401, "POST", "/auth/verify", { ...b, code: wrong });
    await t.anyone.fails(401, "POST", "/auth/verify", b);
  });
  it("keeps the first role, and never hands out admin", async () => {
    const first = await t.anyone.ok("POST", "/auth/verify", await start("role@test.example"));
    await t.client("x", `Bearer ${first.token}`).ok("GET", "/me");
    expect((await t.anyone.ok("POST", "/auth/verify", await start("role@test.example", "builder"))).me.role).toBe("buyer");
    await t.anyone.fails(400, "POST", "/auth/start", { email: "x@test.example", role: "admin" });
  });
});

describe("private files", () => {
  it("refuses changed, unsigned and oversized uploads, and paths outside the folder", async () => {
    const key = `flats/${crypto.randomUUID()}/${crypto.randomUUID()}.png`;
    const { fields } = await t.app.services.files.uploadForm(key, "image/png", 10);
    const send = (change: Record<string, string>, bytes = 3) => { const f = new FormData(); for (const [k, v] of Object.entries({ ...fields, ...change })) f.append(k, v); f.append("file", new Blob([new Uint8Array(bytes)])); return t.app.store.receive(f); };
    expect(await send({ key: key.replace("png", "pdf") })).toMatch(/not valid/);
    expect(await send({ maxBytes: "99999" })).toMatch(/not valid/);
    expect(await send({}, 11)).toMatch(/too large/);
    expect(await send({})).toBeNull();
    expect(await send({})).toMatch(/already used/);
    const link = new URL(await t.app.services.files.link(key));
    const at = decodeURIComponent(link.pathname.replace("/_dev/files/", ""));
    expect((await t.app.store.serve(at, link.searchParams))?.bytes).toHaveLength(3);
    expect(await t.app.store.serve(at, new URLSearchParams({ expires: "9999999999999", signature: "x" }))).toBeNull();
    await expect(t.app.services.files.remove("../../secret")).rejects.toThrow("Bad file key");
  });
});

it("a draft's form cannot be changed once it was submitted, not even by our own code", async () => {
  const form = sampleForm(); form.layout.unitLabel = "LOCK";
  const f = await t.draft(builder, projectId, form);
  await builder.ok("POST", `/builder/flats/${f.id}/submit`, {});
  await expect(t.app.services.db.query("update flat_versions set list_total = 1 where flat_id = $1", [f.id])).rejects.toThrow(/locked/);
});
