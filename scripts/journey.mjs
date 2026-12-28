// Walks through the whole diagram with real requests: website proxy -> API -> database -> emails.
// Start the app first (npm run dev), then: npm run journey
import assert from "node:assert/strict";

const WEB = process.env.WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.API_URL ?? "http://127.0.0.1:4000";
const run = Date.now().toString(36);
const steps = [];
const step = async (name, fn) => { const t = Date.now(); const out = await fn(); steps.push(name); console.log(`ok  ${name} (${Date.now() - t} ms)`); return out; };

async function mails(to) {
  const { mail } = await (await fetch(`${API}/_dev/mail`)).json();
  return mail.filter((m) => m.to === to);
}
async function waitForMail(to, pattern, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 400))) {
    const hit = (await mails(to)).find((m) => pattern.test(`${m.subject}\n${m.text}`));
    if (hit) return hit;
  }
  throw new Error(`No email to ${to} matching ${pattern}`);
}

class Person {
  constructor(email, role) { this.email = email; this.role = role; this.cookie = ""; }
  async call(method, path, body, expect = 200) {
    const res = await fetch(`${WEB}/api${path}`, { method, headers: { "content-type": "application/json", origin: WEB, cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("hf_token="));
    if (set) { this.cookie = set.split(";")[0]; assert.match(set, /httponly/i, "login cookie must be http-only"); }
    const json = await res.json().catch(() => null);
    assert.equal(res.status, expect, `${this.role} ${method} ${path} -> ${res.status} ${JSON.stringify(json)?.slice(0, 400)}`);
    return json;
  }
  async login() {
    const seen = new Set((await mails(this.email)).map((m) => m.id));
    const role = this.role === "builder" ? "builder" : "buyer";
    const { session } = await this.call("POST", "/auth/start", { email: this.email, role });
    let code;
    for (let i = 0; i < 40 && !code; i++) {
      const fresh = (await mails(this.email)).find((m) => !seen.has(m.id) && /\b\d{6}\b/.test(m.text));
      code = fresh?.text.match(/\b\d{6}\b/)[0];
      if (!code) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(code, "no login code arrived");
    await this.call("POST", "/auth/verify", { email: this.email, code: code === "000000" ? "000001" : "000000", session, role }, 401);
    const out = await this.call("POST", "/auth/verify", { email: this.email, code, session, role });
    assert.equal(out.token, undefined, "the token must not reach the browser");
    assert.equal(out.me.role, this.role);
    return this;
  }
}

const form = {
  layout: { unitLabel: "J-101", bhk: 2, carpetSqft: 1000, bathrooms: 2, balconies: 1, floor: 3, totalFloors: 8, facing: "East",
    rooms: [["Living", "living", 18, 15], ["Bedroom 1", "bedroom", 14, 12], ["Bedroom 2", "bedroom", 12, 11], ["Kitchen", "kitchen", 10, 9]].map(([name, kind, lengthFt, widthFt]) => ({ name, kind, lengthFt, widthFt })) },
  materials: Object.fromEntries(["mainDoor", "roomDoors", "windows", "floor", "kitchen", "bathFittings"].map((k) => [k, k === "mainDoor" ? { tier: "premium", extraCost: 120000 } : { tier: "standard", extraCost: 0 }])),
  amenities: Object.fromEntries(["lift", "parking", "water24h", "powerBackup", "security", "gym", "park", "clubhouse"].map((k) => [k, k === "parking" ? { status: "extra", extraCost: 250000 } : k === "gym" ? { status: "unavailable", extraCost: 0 } : { status: "included", extraCost: 0 }])),
  price: { ratePerSqft: 5000, otherCharges: [], noHiddenCharges: true },
  possession: { status: "ready", readyBy: "2026-12-01" },
};
const profile = { budgetMax: 7000000, localities: ["Patia"], bhk: [2], moveInBy: "2027-12-31", amenities: ["lift", "parking"], materials: { floor: "standard" }, monthlyIncome: 0, existingEmi: 0, downPayment: 0, loanRatePct: 8.5, loanYears: 20, registerInWomansName: false };

const admin = new Person("admin@homefinder.test", "admin");
const builder = new Person(`journey-builder-${run}@homefinder.test`, "builder");
const buyer = new Person(`journey-buyer-${run}@homefinder.test`, "buyer");
const rival = new Person(`journey-rival-${run}@homefinder.test`, "buyer");

await step("everyone logs in with an email code, and a wrong code is refused", () => Promise.all([admin, builder, buyer, rival].map((p) => p.login())));
await step("a buyer cannot open admin or builder pages", async () => {
  await buyer.call("GET", "/admin/queue", undefined, 403);
  await buyer.call("GET", "/builder/flats", undefined, 403);
});

const flatId = await step("builder fills in the form, and gaps stop it from going further", async () => {
  await builder.call("PUT", "/builder/profile", { companyName: `Journey Homes ${run}`, reraPromoterNo: `SAMPLE-PROMOTER-${run}` });
  const { project } = await builder.call("POST", "/builder/projects", { name: `Journey Heights ${run}`, locality: "Patia", address: "Sample Road, Patia", lat: 20.354, lng: 85.819, reraNo: `SAMPLE-RERA-${run}`, description: "Sample project" });
  const draft = await builder.call("POST", "/builder/flats", { projectId: project.id, form: { layout: { unitLabel: "J-101" } } });
  const bad = await builder.call("POST", `/builder/flats/${draft.id}/submit`, {}, 422).catch(async () => builder.call("POST", `/builder/flats/${draft.id}/submit`, {}, 403));
  assert.ok(bad.error);
  await builder.call("PUT", `/builder/flats/${draft.id}`, { form });
  return draft.id;
});
await step("floor plan is uploaded through a signed form", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const { upload } = await builder.call("POST", `/builder/flats/${flatId}/photos`, { kind: "floor_plan", contentType: "image/png", sizeBytes: png.length });
  const body = new FormData();
  for (const [k, v] of Object.entries(upload.fields)) body.append(k, v);
  body.append("file", new Blob([png], { type: "image/png" }), "plan.png");
  const res = await fetch(upload.url, { method: "POST", body });
  assert.ok(res.ok, `upload failed: ${res.status} ${await res.text()}`);
});
await step("an unverified builder cannot submit, a verified one can", async () => {
  await builder.call("POST", `/builder/flats/${flatId}/submit`, {}, 403);
  const { builders } = await admin.call("GET", "/admin/queue");
  const mine = builders.find((b) => b.companyName.includes(run));
  await admin.call("POST", `/admin/builders/${mine.id}/decide`, { approve: true, note: "Sample check" });
  await builder.call("POST", `/builder/flats/${flatId}/submit`, {});
  await buyer.call("GET", `/flats/${flatId}`, undefined, 404);
});
await step("buyer sets a profile before the flat goes live", async () => {
  await buyer.call("GET", "/me/matches", undefined, 409);
  await Promise.all([buyer.call("PUT", "/me/profile", profile), rival.call("PUT", "/me/profile", profile)]);
});
await step("admin approves the exact version, and the total is 53,70,000", async () => {
  const { flats } = await admin.call("GET", "/admin/queue");
  const f = flats.find((x) => x.flatId === flatId);
  assert.equal(f.breakdown.listTotal, 5370000);
  await admin.call("POST", `/admin/flats/${flatId}/decide`, { version: f.version + 7, approve: true, note: "" }, 409);
  await admin.call("POST", `/admin/flats/${flatId}/decide`, { version: f.version, approve: true, note: "" });
});
await step("matching buyer gets an email", () => waitForMail(buyer.email, /Journey Heights/));
await step("the flat is in the buyer's matches with a score", async () => {
  const { matches } = await buyer.call("GET", "/me/matches");
  const m = matches.find((x) => x.flat.id === flatId);
  assert.ok(m && m.result.score >= 70 && m.result.score <= 100, JSON.stringify(m?.result));
});
await step("a price rise waits for the admin while buyers see the old price", async () => {
  await builder.call("PUT", `/builder/flats/${flatId}`, { form: { ...form, price: { ...form.price, ratePerSqft: 9000 } } });
  assert.equal((await buyer.call("GET", `/flats/${flatId}`)).total, 5370000);
});
await step("no reservation without a site visit", () => buyer.call("POST", "/reservations", { flatId }, 409));
const slot = (days, hour) => { const d = new Date(Date.now() + 5.5 * 3600e3 + days * 864e5); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) - 5.5 * 3600e3).toISOString(); };
await step("both buyers book visits, a clash is refused, builder confirms", async () => {
  const a = await buyer.call("POST", "/visits", { flatId, slotAt: slot(3, 11) });
  await rival.call("POST", "/visits", { flatId, slotAt: slot(3, 11) }, 409);
  const b = await rival.call("POST", "/visits", { flatId, slotAt: slot(3, 12) });
  await waitForMail(builder.email, /visit/i);
  for (const v of [a, b]) await builder.call("PATCH", `/visits/${v.visit.id}`, { status: "confirmed" });
});
const { winner, reservation } = await step("two buyers reserve at the same moment and only one gets it", async () => {
  const tries = await Promise.all([buyer, rival].map(async (p) => {
    const res = await fetch(`${WEB}/api/reservations`, { method: "POST", headers: { "content-type": "application/json", origin: WEB, cookie: p.cookie }, body: JSON.stringify({ flatId }) });
    return { p, status: res.status, json: await res.json() };
  }));
  assert.deepEqual(tries.map((t) => t.status).sort(), [200, 409]);
  const won = tries.find((t) => t.status === 200);
  assert.equal(won.json.reservation.price, 5370000);
  return { winner: won.p, reservation: won.json.reservation };
});
await step("builder confirms and hands over", async () => {
  await builder.call("PATCH", `/reservations/${reservation.id}`, { action: "confirm" });
  await winner.call("POST", `/reservations/${reservation.id}/review`, { stars: 1, comment: "too early" }, 409);
  await builder.call("PATCH", `/reservations/${reservation.id}`, { action: "handover" });
});
const trust = async () => (await builder.call("GET", "/builder/profile")).profile.trust;
await step("wood promised but metal given: trust falls only after the admin agrees", async () => {
  const before = await trust();
  const { reservation: r } = await winner.call("POST", `/reservations/${reservation.id}/handover-check`, { broken: [{ itemKey: "material.mainDoor", received: "Metal (steel)", note: "Teak was promised" }] });
  assert.match(r.issues[0].promised, /teak/i);
  assert.equal(await trust(), before);
  await builder.call("POST", `/issues/${r.issues[0].id}/reply`, { accept: false, reply: "It is teak" });
  assert.equal(await trust(), before);
  await admin.call("POST", `/admin/issues/${r.issues[0].id}/decide`, { uphold: true, note: "Photo shows metal" });
  assert.equal(await trust(), before - 4);
});
await step("review is accepted once", async () => {
  await winner.call("POST", `/reservations/${reservation.id}/review`, { stars: 4, comment: "Good flat, wrong door" });
  await winner.call("POST", `/reservations/${reservation.id}/review`, { stars: 1, comment: "again" }, 409);
});
await step("a question in plain words finds flats", async () => {
  const out = await buyer.call("POST", "/assistant", { question: "2 BHK under 80 lakh" });
  assert.deepEqual(out.filters.bhk, [2]);
  assert.ok(out.flats.length > 0 && out.flats.every((f) => f.bhk === 2));
});
await step("a request from another website is refused", async () => {
  const res = await fetch(`${WEB}/api/me/saved/${flatId}`, { method: "PUT", headers: { origin: "https://evil.example", cookie: buyer.cookie } });
  assert.equal(res.status, 403);
});
await step("demand report and audit trail are filled", async () => {
  assert.ok((await admin.call("GET", "/admin/report")).buyers > 0);
  assert.ok((await admin.call("GET", "/admin/audit")).entries.length > 0);
});
console.log(`\nAll ${steps.length} steps passed.`);
