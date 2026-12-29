import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { ROUTES, type FormProblem, type Me, type Role, type RouteName } from "@homefinder/core";
import type { z } from "zod";
import type { Services } from "../ports";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly problems?: FormProblem[]) {
    super(message);
  }
}
export const notFound = (what = "That page") => new HttpError(404, "not_found", `${what} was not found`);
export const conflict = (code: string, message: string) => new HttpError(409, code, message);
export const forbidden = (message = "You cannot do that") => new HttpError(403, "forbidden", message);

export interface Ctx<S = Services> {
  services: S;
  params: Record<string, string>;
  query: Record<string, string>;
  /** The signed-in person. Throws 401 on a public route without a login. */
  user: Me;
  body<T>(schema: z.ZodType<T>): T;
}
export type RouteHandler<S = Services> = (ctx: Ctx<S>) => Promise<unknown>;
export type RouteTable<S = Services> = Partial<Record<RouteName, RouteHandler<S>>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** API Gateway turns the groups list into the text "[buyer]", the local server passes a real list. */
export function userFromClaims(claims: Record<string, unknown> | undefined): Me | null {
  if (!claims || typeof claims.sub !== "string" || typeof claims.email !== "string") return null;
  const raw = claims["cognito:groups"];
  const groups = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").replace(/[[\]]/g, "").split(/[\s,]+/);
  const role = (["admin", "builder", "buyer"] as Role[]).find((g) => groups.includes(g));
  return role ? { id: claims.sub, email: claims.email.toLowerCase(), role } : null;
}

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/");
  const b = path.replace(/\/+$/, "").split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const seg = a[i]!;
    if (seg.startsWith("{")) params[seg.slice(1, -1)] = b[i]!; // Always an id, so there is nothing to decode.
    else if (seg !== b[i]) return null;
  }
  return params;
}

const reply = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body ?? { ok: true }),
});

/**
 * Makes one Lambda handler from a table of routes. The local server calls the very same handler.
 * API Gateway checks the login token first. The role check happens here.
 * `onUser` runs once per signed-in request, before the route (used to create the users row).
 */
export function createHandler<S>(table: RouteTable<S>, getServices: () => S | Promise<S>, onUser?: (user: Me, services: S) => Promise<void>) {
  const routes = (Object.keys(table) as RouteName[]).map((name) => ({ name, def: ROUTES[name], run: table[name]! }));
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const method = event.requestContext.http.method;
    try {
      let hit: { def: (typeof ROUTES)[RouteName]; run: RouteHandler<S>; params: Record<string, string> } | null = null;
      for (const { def, run } of routes) {
        const params = def.method === method ? match(def.path, event.rawPath) : null;
        if (params) { hit = { def, run, params }; break; }
      }
      if (!hit) throw notFound();
      for (const v of Object.values(hit.params)) if (!UUID.test(v)) throw notFound();

      const claims = (event.requestContext as { authorizer?: { jwt?: { claims?: Record<string, unknown> } } }).authorizer?.jwt?.claims;
      const user = userFromClaims(claims);
      if (hit.def.auth !== "public") {
        if (!user) throw new HttpError(401, "login_needed", "Log in first");
        if (hit.def.auth !== "user" && hit.def.auth !== user.role) throw forbidden(`Only a ${hit.def.auth} can do that`);
      }
      const services = await getServices();
      if (user && onUser) await onUser(user, services);

      const out = await hit.run({
        services,
        params: hit.params,
        query: (event.queryStringParameters ?? {}) as Record<string, string>,
        get user(): Me {
          if (!user) throw new HttpError(401, "login_needed", "Log in first");
          return user;
        },
        body<T>(schema: z.ZodType<T>): T {
          const text = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : (event.body ?? "");
          if (text.length > 200_000) throw new HttpError(413, "too_large", "That request is too large");
          let json: unknown;
          try { json = JSON.parse(text || "{}"); } catch { throw new HttpError(400, "bad_json", "The request is not valid JSON"); }
          const parsed = schema.safeParse(json);
          if (!parsed.success) {
            const first = parsed.error.issues[0];
            throw new HttpError(400, "bad_input", first ? `${first.path.join(".") || "Input"}: ${first.message}` : "Check your input");
          }
          return parsed.data;
        },
      });
      return reply(200, out);
    } catch (e) {
      if (e instanceof HttpError) return reply(e.status, { error: { code: e.code, message: e.message, problems: e.problems } });
      console.error(JSON.stringify({ level: "error", route: `${method} ${event.rawPath}`, message: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined }));
      return reply(500, { error: { code: "server_error", message: "Something went wrong on our side. Try again." } });
    }
  };
}
