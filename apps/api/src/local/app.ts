import path from "node:path";
import { fileURLToPath } from "node:url";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { ROUTES, type FlatCard, type FunctionName, type RouteDef } from "@homefinder/core";
import { admin } from "../functions/admin";
import { assistant, filtersToQuery } from "../functions/assistant";
import { auth } from "../functions/auth";
import { deals } from "../functions/deals";
import { listings } from "../functions/listings";
import { reservations } from "../functions/reservations";
import { search } from "../functions/search";
import { visits } from "../functions/visits";
import { createHandler } from "../lib/http";
import { sendOnce } from "../lib/mailer";
import { migrate } from "../lib/migrate";
import { claimUnsent, expandEvents, markSent } from "../lib/outbox";
import { ensureUser } from "../lib/people";
import { sweep } from "../lib/sweep";
import type { Db, Mail, Services } from "../ports";
import { createLocalAuth } from "./auth-local";
import { createPgliteDb } from "./db-pglite";
import { createFolderFiles } from "./files-folder";
import { createFileKv } from "./kv-file";

export const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");
const KEEP_MAILS = 500;

export interface LocalOptions { dataDir: string; baseUrl: string; secret: string; adminEmail?: string; /** Keep saved flats and the database in memory. Files still go to dataDir. */ inMemory?: boolean; db?: Db; now?: () => Date }
export interface LocalRequest { method: string; path: string; query?: Record<string, string>; authorization?: string; body?: string }

/** The whole backend in one process. It calls the same handlers that run on Lambda. */
export async function createLocalApp(o: LocalOptions) {
  const db = o.db ?? (await createPgliteDb(o.inMemory ? undefined : path.join(o.dataDir, "db")));
  await migrate(db, MIGRATIONS);
  const kv = createFileKv(o.inMemory ? undefined : path.join(o.dataDir, "kv.json"));
  const store = createFolderFiles({ dir: path.join(o.dataDir, "files"), baseUrl: o.baseUrl, secret: o.secret });
  const services: Services = { db, kv, files: store.files, now: o.now ?? (() => new Date()) };

  const mailbox: (Mail & { at: string })[] = [];
  const mailer = { async send(m: Mail) { mailbox.unshift({ ...m, at: new Date().toISOString() }); mailbox.length = Math.min(mailbox.length, KEEP_MAILS); } };
  const login = createLocalAuth({ db, mailer, secret: o.secret, adminEmail: o.adminEmail ?? "admin@homefinder.test" });

  const inVpc = { listings, search, deals, visits, reservations, admin };
  const handlers = Object.fromEntries(Object.entries(inVpc).map(([k, table]) => [k, createHandler(table, () => services, ensureUser)])) as Record<keyof typeof inVpc, ReturnType<typeof createHandler>>;
  const all: Record<FunctionName, ReturnType<typeof createHandler>> = {
    ...handlers,
    auth: createHandler(auth, () => ({ auth: login.provider })),
    assistant: createHandler(assistant, () => ({
      assistant: { understand: async () => null },
      searchFlats: async (f) => (JSON.parse((await request({ method: "GET", path: ROUTES.listFlats.path, query: filtersToQuery(f) })).body) as { flats: FlatCard[] }).flats,
    })),
  };

  // Turns "/flats/{id}" into a pattern. Fixed paths come first, as in API Gateway.
  const table = (Object.values(ROUTES) as RouteDef[])
    .map((def) => ({ def, re: new RegExp(`^${def.path.replace(/\{\w+\}/g, "[^/]+")}$`) }))
    .sort((a, b) => Number(a.def.path.includes("{")) - Number(b.def.path.includes("{")));

  async function request(r: LocalRequest): Promise<{ status: number; body: string }> {
    const hit = table.find((t) => t.def.method === r.method && t.re.test(r.path));
    const notFound = { status: 404, body: JSON.stringify({ error: { code: "not_found", message: "That page was not found" } }) };
    if (!hit) return notFound;
    // API Gateway passes the claims only on routes that ask for a login.
    const claims = hit.def.auth === "public" ? undefined : await login.claims(r.authorization);
    const event = {
      version: "2.0", rawPath: r.path, queryStringParameters: r.query, body: r.body, isBase64Encoded: false, headers: {},
      requestContext: { http: { method: r.method, path: r.path }, authorizer: claims ? { jwt: { claims, scopes: [] } } : undefined },
    } as unknown as APIGatewayProxyEventV2;
    const out = await all[hit.def.fn](event);
    return { status: out.statusCode ?? 200, body: String(out.body ?? "") };
  }

  /** One round of the background work that EventBridge and SQS do in AWS. */
  async function tick(): Promise<void> {
    await sweep(services);
    while ((await expandEvents(services)) > 0);
    for (let items = await claimUnsent(services); items.length; items = await claimUnsent(services)) {
      for (const i of items) if (i.kind === "email") await sendOnce({ kv, mailer }, { id: i.id, ...(i.payload as Omit<Mail, "id">) });
      await markSent(services, items.map((i) => i.id));
    }
  }

  return { services, store, mailbox, request, tick, close: () => db.close() };
}
export type LocalApp = Awaited<ReturnType<typeof createLocalApp>>;
