import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Kv } from "../ports";

interface State {
  /** user id -> flat id -> when it was saved */
  saved: Record<string, Record<string, string>>;
  views: Record<string, number>;
  /** key -> time in ms when the claim ends */
  claims: Record<string, number>;
}

/** Stands in for the DynamoDB table. Pass a file to keep the data, or nothing to keep it in memory only. */
export function createFileKv(file?: string): Kv {
  const state: State = { saved: {}, views: {}, claims: {} };
  if (file && existsSync(file)) Object.assign(state, JSON.parse(readFileSync(file, "utf8")) as State);

  const persist = () => {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    // Write next to the real file and rename, so a crash cannot leave half a file behind.
    writeFileSync(`${file}.tmp`, JSON.stringify(state));
    renameSync(`${file}.tmp`, file);
  };

  return {
    async save(userId, flatId, at) {
      (state.saved[userId] ??= {})[flatId] ??= at;
      persist();
    },
    async unsave(userId, flatId) {
      delete state.saved[userId]?.[flatId];
      persist();
    },
    async savedBy(userId) {
      return Object.entries(state.saved[userId] ?? {}).map(([flatId, at]) => ({ flatId, at })).sort((a, b) => b.at.localeCompare(a.at));
    },
    async saversOf(flatId) {
      return Object.keys(state.saved).filter((userId) => state.saved[userId]![flatId] !== undefined);
    },
    async addView(flatId) {
      state.views[flatId] = (state.views[flatId] ?? 0) + 1;
      persist();
    },
    async viewCounts(flatIds) {
      return Object.fromEntries(flatIds.map((id) => [id, state.views[id] ?? 0]));
    },
    async claimOnce(key, ttlSeconds) {
      const now = Date.now();
      for (const [k, until] of Object.entries(state.claims)) if (until <= now) delete state.claims[k];
      if (state.claims[key] !== undefined) return false;
      state.claims[key] = now + ttlSeconds * 1000;
      persist();
      return true;
    },
    async releaseClaim(key) {
      delete state.claims[key];
      persist();
    },
  };
}
