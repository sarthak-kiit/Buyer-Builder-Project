import { NextResponse, type NextRequest } from "next/server";
import { ROUTES, type AuthResult, type RouteDef } from "@homefinder/core";
import { API_URL, TOKEN_COOKIE } from "@/lib/server";

/**
 * The only door from the browser to the API. It keeps the login token in an http-only cookie, so page scripts can never read it,
 * and it lets through only the routes in the contract.
 */
const routes = (Object.values(ROUTES) as RouteDef[]).map((r) => ({ ...r, re: new RegExp(`^${r.path.replace(/\{\w+\}/g, "[^/]+")}$`) }));
const MAX_BODY = 200_000;
const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status });

/** Browsers always send Origin with a change. Another website cannot fake it, so this stops requests made behind the user's back. */
function sameSite(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  if (process.env.SITE_URL) return new URL(origin).origin === new URL(process.env.SITE_URL).origin;
  return new URL(origin).host === req.headers.get("host");
}

async function handle(req: NextRequest) {
  const path = req.nextUrl.pathname.replace(/^\/api/, "");
  if (req.method !== "GET" && !sameSite(req)) return fail(403, "bad_origin", "This request came from another website");
  if (req.method === "POST" && path === "/auth/logout") {
    const out = NextResponse.json({ ok: true });
    out.cookies.delete(TOKEN_COOKIE);
    return out;
  }
  const route = routes.find((r) => r.method === req.method && r.re.test(path));
  if (!route) return fail(404, "not_found", "That page was not found");

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return fail(413, "too_large", "That request is too large");
  const text = req.method === "GET" ? undefined : await req.text();
  if (text && text.length > MAX_BODY) return fail(413, "too_large", "That request is too large");

  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token && route.auth !== "public") headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}${req.nextUrl.search}`, { method: req.method, headers, body: text, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(29_000) });
  } catch {
    return fail(502, "api_down", "The server is not answering. Try again in a minute.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    // API Gateway answers some errors itself, in its own format.
    const out = json?.error ? NextResponse.json(json, { status: res.status })
      : res.status === 401 ? fail(401, "login_needed", "Log in first")
      : res.status === 429 ? fail(429, "too_many", "Too many requests. Wait a moment and try again")
      : fail(res.status, "server_error", "Something went wrong. Try again.");
    if (res.status === 401 && token && route.auth !== "public") out.cookies.delete(TOKEN_COOKIE);
    return out;
  }
  if (path === ROUTES.authVerify.path) {
    const { token: fresh, expiresAt, me } = json as unknown as AuthResult;
    const out = NextResponse.json({ me, expiresAt });
    out.cookies.set(TOKEN_COOKIE, fresh, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !/^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.get("host") ?? ""), path: "/", expires: new Date(expiresAt) });
    return out;
  }
  return NextResponse.json(json, { headers: { "cache-control": "no-store" } });
}
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
