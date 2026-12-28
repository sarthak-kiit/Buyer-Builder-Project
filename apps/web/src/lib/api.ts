"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, FormProblem } from "@homefinder/core";

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly problems: FormProblem[] = []) { super(message); }
}

/** Calls our own /api/... proxy, which adds the login token from an http-only cookie. Path is a contract path, e.g. "/flats". */
export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  } catch {
    throw new ApiFailure(0, "offline", "Cannot reach the server. Check your connection and try again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (json as ApiError | null)?.error;
    throw new ApiFailure(res.status, e?.code ?? "server_error", e?.message ?? "Something went wrong. Try again.", e?.problems);
  }
  return json as T;
}

/** Loads data for a page. Pass null to wait. `reload` fetches again and keeps the old data on screen. */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ data: T | null; error: ApiFailure | null; loading: boolean }>({ data: null, error: null, loading: path !== null });
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const n = ++seq.current;
    set((s) => ({ ...s, loading: true }));
    try {
      const data = await api<T>("GET", path);
      if (n === seq.current) set({ data, error: null, loading: false });
    } catch (e) {
      if (n === seq.current) set({ data: null, error: e as ApiFailure, loading: false });
    }
  }, [path]);
  useEffect(() => { void reload(); return () => { seq.current++; }; }, [reload]);
  return { ...state, reload };
}

/** Runs one action at a time and keeps its error for display. Returns undefined if it failed. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError(e instanceof ApiFailure ? e : new ApiFailure(0, "client_error", (e as Error).message)); return undefined; } finally { setBusy(false); }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}
