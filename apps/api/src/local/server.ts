import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_UPLOAD_BYTES } from "../ports";
import { createLocalApp } from "./app";
import { seedIfEmpty } from "./sample-data";

// Only for your own computer: anyone who can reach this server can read the mailbox. That is why it listens on 127.0.0.1.
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 4000);
const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const dataDir = process.env.DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.data");

function localSecret(): string {
  const file = path.join(dataDir, "secret");
  mkdirSync(dataDir, { recursive: true });
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(file, "utf8");
}
async function read(req: IncomingMessage, max: number): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) { size += (p as Buffer).length; if (size > max) return null; parts.push(p as Buffer); }
  return Buffer.concat(parts);
}
const send = (res: ServerResponse, status: number, body: string | Buffer, type = "application/json", more: Record<string, string> = {}) =>
  res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", ...more }).end(body);
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const origins = new Set([WEB, "http://localhost:3000", "http://127.0.0.1:3000"]);

const app = await createLocalApp({ dataDir, baseUrl: `http://${HOST}:${PORT}`, secret: localSecret(), adminEmail: process.env.ADMIN_EMAIL });
if (process.env.SEED !== "0") await seedIfEmpty(app);

const mailPage = () => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="5"><title>Local mailbox</title>
<style>body{font:16px/1.5 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#17202b;background:#f3f5f7}article{background:#fff;border:1px solid #d8dee5;border-radius:10px;padding:1rem;margin:1rem 0}h2{font-size:1.1rem;margin:0}small{color:#566373}pre{white-space:pre-wrap;font:inherit;margin:.5rem 0 0}</style>
<h1>Local mailbox</h1><p>Every email the app sends on this computer lands here.</p>${app.mailbox.map((m) => `<article><h2>${escape(m.subject)}</h2><small>to ${escape(m.to)}, ${escape(new Date(m.at).toLocaleTimeString())}</small><pre>${escape(m.text)}</pre></article>`).join("") || "<p>No emails yet.</p>"}`;

const server = createServer(async (req, res) => {
  try {
    // A name other than this computer's means a website is trying to reach us through DNS tricks.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "")) return send(res, 403, "Forbidden", "text/plain");
    const url = new URL(req.url ?? "/", `http://${HOST}`);
    const cors: Record<string, string> = req.headers.origin && origins.has(req.headers.origin) ? { "access-control-allow-origin": req.headers.origin, vary: "origin" } : {};
    if (url.pathname === "/_dev/mail") return send(res, 200, JSON.stringify({ mail: app.mailbox }));
    if (url.pathname === "/_dev/mailbox") return send(res, 200, mailPage(), "text/html; charset=utf-8");
    if (url.pathname === "/_dev/upload" && req.method === "POST") {
      const body = await read(req, MAX_UPLOAD_BYTES + 100_000);
      if (!body) return send(res, 413, "The file is too large", "text/plain", cors);
      const form = await new Response(new Uint8Array(body), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
      const problem = await app.store.receive(form);
      return send(res, problem ? 403 : 200, problem ?? "ok", "text/plain", cors);
    }
    if (url.pathname.startsWith("/_dev/files/")) {
      const file = await app.store.serve(url.pathname.slice("/_dev/files/".length), url.searchParams).catch(() => null);
      return file ? send(res, 200, file.bytes, file.type, { "cache-control": "private, max-age=600" }) : send(res, 404, "Not found", "text/plain");
    }
    const body = await read(req, 300_000);
    if (!body) return send(res, 413, JSON.stringify({ error: { code: "too_large", message: "That request is too large" } }));
    const out = await app.request({ method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: req.headers.authorization, body: body.toString("utf8") });
    send(res, out.status, out.body);
  } catch (e) {
    console.error(e);
    send(res, 500, JSON.stringify({ error: { code: "server_error", message: "Something went wrong on our side. Try again." } }));
  }
});
server.listen(PORT, HOST, () => console.log(`API      http://${HOST}:${PORT}\nMailbox  http://${HOST}:${PORT}/_dev/mailbox`));

let busy: Promise<void> | null = null;
const timer = setInterval(() => { busy ??= app.tick().catch((e) => console.error("background work:", e)).finally(() => { busy = null; }); }, 1000);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  server.close();
  server.closeAllConnections();
  await busy;
  await app.close(); // Closing the database cleanly keeps its files usable next time.
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
