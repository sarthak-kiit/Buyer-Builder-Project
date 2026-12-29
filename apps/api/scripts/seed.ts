import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalApp } from "../src/local/app";
import { seedIfEmpty } from "../src/local/sample-data";

// Stop "npm run dev" first: only one program at a time can open the local database.
// To start over, delete apps/api/.data and run this again.
const dataDir = process.env.DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.data");
const app = await createLocalApp({ dataDir, baseUrl: "http://127.0.0.1:4000", secret: "seed-only-logins-end-with-this-program" });
if (!(await seedIfEmpty(app))) console.log("There are flats already, so nothing was added.");
await app.close();
