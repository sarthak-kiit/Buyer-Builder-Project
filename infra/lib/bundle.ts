import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DIST = path.join(root, "infra/dist");

/** Makes one small folder for each Lambda. */
export async function bundleFunctions(): Promise<void> {
  const from = path.join(root, "apps/api/src/aws/handlers");
  rmSync(DIST, { recursive: true, force: true });
  await Promise.all(readdirSync(from).map((f) => build({
    entryPoints: [path.join(from, f)], outfile: path.join(DIST, path.parse(f).name, "index.cjs"), bundle: true, platform: "node", target: "node24", format: "cjs", minify: true, keepNames: true, sourcemap: "linked", sourcesContent: false,
    external: ["pg-native"], logLevel: "warning",
  })));
  mkdirSync(path.join(DIST, "migrate/migrations"), { recursive: true });
  cpSync(path.join(root, "apps/api/migrations"), path.join(DIST, "migrate/migrations"), { recursive: true });
}
