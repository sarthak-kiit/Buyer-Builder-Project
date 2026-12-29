import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LOCALITIES, type ApiError, type BuilderFlat, type BuyerProfile, type FlatForm, type Locality, type ProjectView, type Role } from "@homefinder/core";
import { sampleForm, sampleProfile } from "../../../packages/core/test/fixtures";
import { createLocalApp, type LocalApp } from "../src/local/app";
import type { Db } from "../src/ports";

export { sampleForm, sampleProfile };
export const START = new Date("2026-12-28T06:00:00Z");

export interface Client { email: string; ok<T = any>(method: string, path: string, body?: unknown): Promise<T>; fails(status: number, method: string, path: string, body?: unknown): Promise<ApiError["error"]>; raw(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> }

export async function testApp(db?: Db) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "homefinder-"));
  const clock = { now: START };
  const app = await createLocalApp({ dataDir, baseUrl: "http://files.test", secret: "test-secret-test-secret-test-secret", inMemory: true, db, now: () => clock.now });
  const client = (email: string, authorization?: string): Client => {
    const raw: Client["raw"] = async (method, url, body) => {
      const u = new URL(url, "http://x");
      const r = await app.request({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: body === undefined ? undefined : JSON.stringify(body), authorization });
      return { status: r.status, json: JSON.parse(r.body) };
    };
    return {
      email, raw,
      async ok(method, url, body) { const r = await raw(method, url, body); if (r.status !== 200) throw new Error(`${email} ${method} ${url} -> ${r.status} ${JSON.stringify(r.json)}`); return r.json; },
      async fails(status, method, url, body) { const r = await raw(method, url, body); if (r.status !== status) throw new Error(`${email} ${method} ${url} -> ${r.status}, expected ${status}: ${JSON.stringify(r.json)}`); return r.json.error; },
    };
  };
  const anyone = client("visitor");
  let n = 0;
  async function person(role: Role, name = `${role}${++n}`): Promise<Client> {
    const email = role === "admin" ? "admin@homefinder.test" : `${name}@test.example`;
    const asked = role === "admin" ? "buyer" : role;
    const { session } = await anyone.ok("POST", "/auth/start", { email, role: asked });
    const code = app.mailbox.find((m) => m.to === email)!.text.match(/\d{6}/)![0];
    const { token } = await anyone.ok("POST", "/auth/verify", { email, role: asked, session, code });
    return client(email, `Bearer ${token}`);
  }
  const admin = await person("admin");

  async function verifiedBuilder(name?: string) {
    const b = await person("builder", name);
    const { profile } = await b.ok("PUT", "/builder/profile", { companyName: `Company of ${b.email}`, reraPromoterNo: `P-${b.email}` });
    await admin.ok("POST", `/admin/builders/${profile.id}/decide`, { approve: true, note: "" });
    return b;
  }
  async function project(b: Client, name = "Test Towers", locality: Locality = "Patia"): Promise<ProjectView> {
    return (await b.ok("POST", "/builder/projects", { name, locality, address: "Sample Road 1", ...LOCALITIES[locality], reraNo: `R-${name}-${b.email}`, description: "" })).project;
  }
  async function draft(b: Client, projectId: string, form: FlatForm = sampleForm()): Promise<BuilderFlat> {
    const flat = await b.ok<BuilderFlat>("POST", "/builder/flats", { projectId, form });
    const { upload } = await b.ok("POST", `/builder/flats/${flat.id}/photos`, { kind: "floor_plan", contentType: "image/png", sizeBytes: 10 });
    await app.store.put(upload.fields.key, new Uint8Array([1, 2, 3]));
    return flat;
  }
  async function approveLatest(b: Client, flatId: string) {
    const f = await b.ok<BuilderFlat>("POST", `/builder/flats/${flatId}/submit`, {});
    await admin.ok("POST", `/admin/flats/${flatId}/decide`, { version: f.version.version, approve: true, note: "" });
  }
  async function liveFlat(b: Client, projectId: string, form: FlatForm = sampleForm()): Promise<string> {
    const f = await draft(b, projectId, form);
    await approveLatest(b, f.id);
    return f.id;
  }
  async function buyer(profile: Partial<BuyerProfile> | null = {}): Promise<Client> {
    const c = await person("buyer");
    if (profile) await c.ok("PUT", "/me/profile", sampleProfile(profile));
    return c;
  }
  /** Books a visit and has the builder confirm it, so the buyer may reserve. */
  async function visit(c: Client, b: Client, flatId: string, slotAt: string) {
    const { visit: v } = await c.ok("POST", "/visits", { flatId, slotAt });
    await b.ok("PATCH", `/visits/${v.id}`, { status: "confirmed" });
    return v;
  }
  const close = async () => { await app.close(); rmSync(dataDir, { recursive: true, force: true }); };
  const later = (hours: number) => { clock.now = new Date(clock.now.getTime() + hours * 3_600_000); };
  const mailsTo = (c: Client) => app.mailbox.filter((m) => m.to === c.email && m.subject !== "Your login code");
  return { app: app as LocalApp, anyone, admin, client, person, verifiedBuilder, project, draft, approveLatest, liveFlat, buyer, visit, clock, later, mailsTo, close };
}
export type TestApp = Awaited<ReturnType<typeof testApp>>;

/** 11 am India time, `days` after the test clock starts, plus `hour` hours. */
export const slot = (days: number, hour = 0) => new Date(Date.UTC(2026, 11, 28 + days, 5, 30) + hour * 3_600_000).toISOString();
