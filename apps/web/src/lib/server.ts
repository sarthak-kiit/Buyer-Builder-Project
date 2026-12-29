import "server-only";
import { cookies } from "next/headers";
import type { Me } from "@homefinder/core";

export const API_URL = (process.env.API_URL ?? "http://127.0.0.1:4000").replace(/\/+$/, "");
export const TOKEN_COOKIE = "hf_token";

/** Who is logged in, asked once when a page loads. A page still opens when the API is down. */
export async function currentUser(): Promise<Me | null> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) return null;
  try {
    const res = await fetch(`${API_URL}/me`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    return res.ok ? ((await res.json()) as Me) : null;
  } catch {
    return null;
  }
}
