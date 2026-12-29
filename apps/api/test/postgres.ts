import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const freePort = () => new Promise<number>((resolve, reject) => { const s = createServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });

/** A real PostgreSQL server in a temporary folder. */
export async function realPostgres() {
  const dir = mkdtempSync(path.join(tmpdir(), "homefinder-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({ databaseDir: path.join(dir, "data"), user: "postgres", password: "test", port, persistent: false, onLog: () => {}, onError: () => {} });
  await pg.initialise();
  await pg.start();
  return {
    config: { host: "127.0.0.1", port, user: "postgres", password: "test", database: "postgres" },
    async stop() { await pg.stop(); rmSync(dir, { recursive: true, force: true }); },
  };
}
export type RealPostgres = Awaited<ReturnType<typeof realPostgres>>;
