import { createHash, randomInt, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Me, Role } from "@homefinder/core";
import type { AuthProvider, Db, Mailer } from "../ports";
import { HttpError } from "../lib/http";

const CODE_MINUTES = 5;
const MAX_TRIES = 3;
const LOGIN_HOURS = 12;

/** The same email always gets the same id, so a login survives a restart. */
function idFor(email: string): string {
  const h = createHash("sha256").update(`homefinder:${email}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Stands in for Cognito: a six digit code by email, then a signed token with the same claims. */
export function createLocalAuth({ db, mailer, secret, adminEmail }: { db: Db; mailer: Mailer; secret: string; adminEmail: string }) {
  const key = new TextEncoder().encode(secret);
  const waiting = new Map<string, { email: string; code: string; until: number; tries: number }>();
  const bad = () => new HttpError(401, "bad_code", "That code is wrong or too old. Ask for a new one");

  const provider: AuthProvider = {
    async start({ email }) {
      for (const [k, w] of waiting) if (w.until < Date.now()) waiting.delete(k);
      const session = randomUUID();
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      waiting.set(session, { email, code, until: Date.now() + CODE_MINUTES * 60_000, tries: 0 });
      await mailer.send({ id: randomUUID(), to: email, subject: "Your login code", text: `Your code is ${code}. It works for ${CODE_MINUTES} minutes.` });
      return { session };
    },
    async verify({ email, code, session, role }) {
      const w = waiting.get(session);
      if (!w || w.email !== email || w.until < Date.now()) throw bad();
      if (++w.tries >= MAX_TRIES || w.code === code) waiting.delete(session);
      if (w.code !== code) throw bad();
      const id = idFor(email);
      // The first login decides the role. Choosing the other one later does not change it.
      const [known] = await db.query<{ role: Role }>("select role from users where id = $1", [id]);
      const me: Me = { id, email, role: email === adminEmail ? "admin" : (known?.role ?? role) };
      const expiresAt = new Date(Date.now() + LOGIN_HOURS * 3_600_000);
      const token = await new SignJWT({ email, "cognito:groups": [me.role] }).setProtectedHeader({ alg: "HS256" }).setSubject(id).setIssuedAt().setExpirationTime(expiresAt).sign(key);
      return { token, expiresAt: expiresAt.toISOString(), me };
    },
  };
  return {
    provider,
    async claims(header: string | undefined): Promise<Record<string, unknown> | undefined> {
      const token = header?.match(/^Bearer (.+)$/i)?.[1];
      if (!token) return undefined;
      return jwtVerify(token, key, { algorithms: ["HS256"] }).then((r) => r.payload as Record<string, unknown>, () => undefined);
    },
  };
}
