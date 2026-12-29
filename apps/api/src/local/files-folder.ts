import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Files } from "../ports";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
const KEY = /^flats\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/;

/** A folder that behaves like a private S3 bucket: uploads and links are signed and stop working after a while. */
export function createFolderFiles({ dir, baseUrl, secret }: { dir: string; baseUrl: string; secret: string }) {
  const sign = (...parts: (string | number)[]) => createHmac("sha256", secret).update(parts.join("\n")).digest("hex");
  const valid = (sig: string, ...parts: (string | number)[]) => {
    const want = Buffer.from(sign(...parts));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  };
  const at = (key: string) => {
    if (!KEY.test(key)) throw new Error(`Bad file key: ${key}`);
    return path.join(dir, key);
  };
  const files: Files = {
    async uploadForm(key, contentType, maxBytes) {
      const expires = Date.now() + 5 * 60_000;
      return { url: `${baseUrl}/_dev/upload`, fields: { key, "Content-Type": contentType, maxBytes: String(maxBytes), expires: String(expires), signature: sign("put", key, contentType, maxBytes, expires) } };
    },
    async link(key) {
      // Rounded, so a page that reloads gets the same link and the browser can reuse the picture.
      const expires = (Math.floor(Date.now() / 600_000) + 2) * 600_000;
      return `${baseUrl}/_dev/files/${key}?expires=${expires}&signature=${sign("get", key, expires)}`;
    },
    async remove(key) { await rm(at(key), { force: true }); },
    async exists(key) { return existsSync(at(key)); },
    async copy(from, to) {
      await mkdir(path.dirname(at(to)), { recursive: true });
      await copyFile(at(from), at(to));
    },
  };
  return {
    files,
    async put(key: string, bytes: Uint8Array) {
      await mkdir(path.dirname(at(key)), { recursive: true });
      await writeFile(at(key), bytes);
    },
    /** Returns an error message, or null when the file was stored. */
    async receive(form: FormData): Promise<string | null> {
      const f = (name: string) => String(form.get(name) ?? "");
      const file = form.get("file");
      if (!valid(f("signature"), "put", f("key"), f("Content-Type"), f("maxBytes"), f("expires")) || Number(f("expires")) < Date.now()) return "This upload form is not valid any more";
      if (!(file instanceof Blob) || file.size === 0) return "No file was sent";
      if (file.size > Number(f("maxBytes"))) return "The file is too large";
      if (existsSync(at(f("key")))) return "This upload form was already used";
      await this.put(f("key"), new Uint8Array(await file.arrayBuffer()));
      return null;
    },
    async serve(key: string, query: URLSearchParams): Promise<{ type: string; bytes: Buffer } | null> {
      const expires = query.get("expires") ?? "";
      if (!valid(query.get("signature") ?? "", "get", key, expires) || Number(expires) < Date.now() || !existsSync(at(key))) return null;
      return { type: TYPES[key.split(".").pop()!]!, bytes: await readFile(at(key)) };
    },
  };
}
