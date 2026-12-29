// Uses the website like three people would, in a real browser: builder, admin and buyer.
// Start the app first (npm run dev), then: npm run browser
// Pictures of every page go to e2e-shots/. Set CHANNEL=msedge to use Edge instead of Chrome.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const WEB = process.env.WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.API_URL ?? "http://127.0.0.1:4000";
const shots = path.join(path.dirname(fileURLToPath(import.meta.url)), "../e2e-shots");
mkdirSync(shots, { recursive: true });
const run = Date.now().toString(36);
const problems = [];
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? "chrome" });
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1360, height: 900 };

async function person(name) {
  const context = await browser.newContext({ viewport: DESKTOP });
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  page.on("console", (m) => {
    // Map tiles come from the internet, and a page may ask for something that is refused on purpose.
    if (m.type() === "error" && !/tile\.openstreetmap|Failed to load resource/.test(m.text() + m.location().url)) problems.push(`${name} ${page.url()}: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => problems.push(`${name} ${page.url()}: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  return {
    page,
    async shot(file, { phone = true } = {}) {
      for (const [size, view] of phone ? [["desktop", DESKTOP], ["phone", PHONE]] : [["desktop", DESKTOP]]) {
        await page.setViewportSize(view);
        await page.waitForTimeout(250);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wide > 1) problems.push(`${file} on ${size}: the page is ${wide}px too wide`);
        await page.screenshot({ path: path.join(shots, `${file}-${size}.png`), fullPage: true });
      }
      await page.setViewportSize(DESKTOP);
    },
    async login(email, role) {
      await page.goto(`${WEB}/login`);
      await page.getByLabel(role === "builder" ? "Builder" : "Buyer", { exact: true }).check();
      await page.getByLabel("Email").fill(email);
      await page.getByRole("button", { name: "Send me a code" }).click();
      await page.getByLabel("Code from the email").waitFor();
      const { mail } = await (await fetch(`${API}/_dev/mail`)).json();
      await page.getByLabel("Code from the email").fill(mail.find((m) => m.to === email).text.match(/\d{6}/)[0]);
      await page.getByRole("button", { name: "Log in" }).last().click();
      await page.getByRole("button", { name: "Log out" }).waitFor();
    },
  };
}
const step = async (name, fn) => { const t = Date.now(); const out = await fn(); console.log(`ok  ${name} (${Date.now() - t} ms)`); return out; };

try {
  const [visitor, builder, admin, buyer] = await Promise.all(["visitor", "builder", "admin", "buyer"].map(person));
  const project = `Browser Towers ${run}`;
  // The visitor needs nothing from the others, so this runs beside them.
  const browsing = step("a visitor searches, asks a question and compares two flats", async () => {
    const { page } = visitor;
    await page.goto(WEB);
    await page.getByRole("article").first().waitFor();
    await page.waitForTimeout(1500); // Lets the map draw before the picture.
    await visitor.shot("home");
    await page.getByLabel("Ask in your own words").fill("3 BHK in Patia under 1 crore");
    await page.getByRole("button", { name: "Find" }).click();
    await page.getByText(/fits?\. The lowest price is/).waitFor();
    await page.waitForURL(/bhk=3/);
    await page.locator("[aria-busy=false]").getByRole("heading", { name: /^3 BHK/ }).first().waitFor();
    await page.getByRole("article").first().getByRole("link").first().click();
    await page.getByRole("heading", { name: "What you pay" }).waitFor();
    await visitor.shot("flat");
    await page.getByLabel("Compare with another flat").selectOption({ index: 1 });
    await page.getByText(/costs .* more\. This is why/).waitFor();
    await visitor.shot("compare");
    await page.goto(`${WEB}/matches`);
    await page.getByText("Log in to see this page").waitFor();
  });
  browsing.catch(() => {}); // Reported by the await at the end.
  await step("the builder and the buyer sign up, the admin logs in", () => Promise.all([builder.login(`browser-builder-${run}@homefinder.test`, "builder"), buyer.login(`browser-buyer-${run}@homefinder.test`, "buyer"), admin.login("admin@homefinder.test", "buyer")]));
  await Promise.all([
    step("the builder fills in all four steps of the form", async () => {
      const { page } = builder;
      await page.getByLabel("Company name").fill(`Browser Homes ${run}`);
      await page.getByLabel("RERA promoter number").fill(`SAMPLE-B-${run}`);
      await page.getByRole("button", { name: "Save company" }).click();
      await page.getByRole("button", { name: "Add a project" }).click();
      await page.getByLabel("Project name").fill(project);
      await page.getByLabel("RERA project number").fill(`SAMPLE-R-${run}`);
      await page.getByLabel("Address").fill("Sample Road 5, Patia");
      await page.getByRole("button", { name: "Add project" }).click();
      await page.getByLabel("New flat number").fill("Z-1");
      await page.getByRole("button", { name: "Add flat" }).click();
      await page.getByRole("heading", { name: "Flat Z-1" }).waitFor();
      await builder.shot("editor-empty");
      for (const [label, v] of [["BHK", "2"], ["Carpet area (sq ft)", "1000"], ["Bathrooms", "2"], ["Balconies", "1"], ["Floors in the building", "8"], ["Ready by", "2026-12-01"]]) await page.getByLabel(label, { exact: true }).fill(v);
      await page.getByRole("spinbutton", { name: "Floor", exact: true }).fill("3");
      await page.getByLabel("Facing").selectOption("East");
      await page.getByLabel("Construction").selectOption("ready");
      for (const [i, [n, kind, l, w]] of [["Living", "living", 18, 15], ["Bedroom 1", "bedroom", 14, 12], ["Bedroom 2", "bedroom", 12, 11], ["Kitchen", "kitchen", 10, 9]].entries()) {
        await page.getByRole("button", { name: "Add a room" }).click();
        await page.getByLabel(`Room ${i + 1} name`).fill(n);
        await page.getByLabel(`Room ${i + 1} type`).selectOption(kind);
        await page.getByLabel(`Room ${i + 1} length in feet`).fill(String(l));
        await page.getByLabel(`Room ${i + 1} width in feet`).fill(String(w));
      }
      await page.getByRole("button", { name: "Next: Materials" }).click();
      for (const m of ["Teak wood", "Plywood", "Aluminium", "Vitrified tile", "Granite top", "Known brand"]) await page.getByLabel(m, { exact: true }).check();
      await page.locator("#mc-mainDoor").fill("120000");
      await builder.shot("editor-materials", { phone: false });
      await page.getByRole("button", { name: "Next: Amenities" }).click();
      for (const g of await page.getByRole("group").filter({ has: page.getByLabel("Included", { exact: true }) }).all()) if ((await g.getByLabel("Included", { exact: true }).count()) === 1) await g.getByLabel("Included", { exact: true }).check();
      await page.getByRole("group", { name: "Covered parking" }).getByLabel("Extra cost").check();
      await page.locator("#ac-parking").fill("250000");
      await page.getByRole("button", { name: "Next: Price" }).click();
      await page.getByLabel("Rate per sq ft of carpet area (₹)").fill("5000");
      await page.getByLabel(/I promise there are no charges/).check();
      await page.getByText("₹53,70,000").first().waitFor();
      await page.getByRole("button", { name: "Save draft" }).click();
      await page.getByRole("button", { name: "Saved" }).waitFor();
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      await page.getByLabel("Add floor plan").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: png });
      await page.getByRole("link", { name: "Floor plan" }).waitFor();
      await builder.shot("editor-price");
    }),
    step("the buyer describes the flat they want", async () => {
      const { page } = buyer;
      await page.getByText("Tell us what you need first").waitFor();
      await page.getByRole("link", { name: "Start" }).click();
      await page.getByLabel("2 BHK").check();
      await page.getByLabel("Patia").check();
      await page.getByLabel("Most you want to spend (₹)").fill("7000000");
      await page.getByLabel("Monthly income (₹)").fill("150000");
      await page.getByLabel("Your own savings for this (₹)").fill("1500000");
      await page.getByText(/You can afford about/).waitFor();
      await buyer.shot("profile");
      await page.getByRole("button", { name: "Save and see my matches" }).click();
      await page.getByRole("article").first().waitFor();
      await page.waitForTimeout(1200);
      await buyer.shot("matches");
      await page.goto(`${WEB}/deals`);
      await page.getByRole("button", { name: "Join the group" }).first().click();
      await page.getByRole("button", { name: "Leave the group" }).waitFor();
      await buyer.shot("deals");
    }),
  ]);
  const flatUrl = await step("the admin verifies the builder and approves the flat", async () => {
    await admin.page.goto(`${WEB}/admin`);
    const company = admin.page.locator("section.rounded-card").filter({ hasText: `Browser Homes ${run}` });
    await company.getByRole("button", { name: "Verify" }).click();
    await company.waitFor({ state: "detached" });
    await builder.page.getByRole("button", { name: "Submit for approval" }).click();
    await builder.page.getByText("Waiting for the admin").waitFor();
    await admin.page.reload();
    const flat = admin.page.locator("section.rounded-card").filter({ hasText: project });
    await flat.waitFor();
    await admin.shot("admin-queue");
    await flat.getByRole("button", { name: "Approve this version" }).click();
    await flat.waitFor({ state: "detached" });
    await builder.page.reload();
    return builder.page.getByRole("link", { name: "See the page that buyers see" }).getAttribute("href");
  });
  await step("the buyer saves the flat, visits and reserves it", async () => {
    const { page } = buyer;
    await page.goto(WEB + flatUrl);
    await page.getByRole("button", { name: /^Save, and email me/ }).click();
    await page.getByRole("button", { name: "Saved. Remove" }).waitFor();
    await page.getByRole("button", { name: "Ask for this visit" }).click();
    await page.getByText("Visit requested").waitFor();
    assert.ok(await page.getByRole("button", { name: "Reserve for 48 hours" }).isDisabled());
    await builder.page.goto(`${WEB}/visits`);
    await builder.page.getByRole("button", { name: "Confirm" }).click();
    await builder.page.getByText("Confirmed").waitFor();
    await builder.shot("visits");
    await page.reload();
    await page.getByRole("button", { name: "Reserve for 48 hours" }).waitFor();
    await buyer.shot("flat-buyer");
    await page.getByRole("button", { name: "Reserve for 48 hours" }).click();
    await page.getByRole("heading", { name: new RegExp(project) }).waitFor();
  });
  await step("handover: a metal door instead of teak, and trust goes down", async () => {
    const b = builder.page, c = buyer.page;
    await b.goto(`${WEB}/reservations`);
    await b.getByRole("button", { name: "Confirm reservation" }).click();
    await b.getByRole("button", { name: "Mark as handed over" }).click();
    await b.getByText("Handed over", { exact: true }).waitFor();
    await c.reload();
    const door = c.getByRole("listitem").filter({ hasText: "Main door" });
    await door.getByLabel("Different").check();
    await door.getByLabel("What you received").fill("Metal (steel)");
    await buyer.shot("handover");
    await c.getByRole("button", { name: "Report 1 difference" }).click();
    await c.getByText("Waiting for the builder").waitFor();
    await b.reload();
    await b.getByRole("button", { name: "Dispute" }).click();
    await b.getByText("Waiting for the admin").waitFor();
    await admin.page.goto(`${WEB}/admin`);
    const report = admin.page.locator("section.rounded-card").filter({ hasText: project });
    await report.getByRole("button", { name: "Promise was broken" }).click();
    await report.waitFor({ state: "detached" });
    await c.reload();
    await c.getByText("Promise broken").waitFor();
    await c.getByLabel("4 stars").check();
    await c.getByRole("button", { name: "Send review" }).click();
    await c.getByText("4 of 5 stars").waitFor();
    await b.goto(`${WEB}/builder`);
    await b.getByText("Trust 68 of 100").waitFor();
    await builder.shot("builder");
  });
  await step("the remaining pages open", async () => {
    await Promise.all([
      (async () => { for (const [url, text, file] of [["/admin/report", "By area", "report"], ["/admin/flats", "Builder", "admin-flats"], ["/admin/audit", "Details", "audit"]]) { await admin.page.goto(WEB + url); await admin.page.getByText(text).first().waitFor(); await admin.shot(file); } })(),
      (async () => { await buyer.page.goto(`${WEB}/saved`); await buyer.page.getByRole("article").first().waitFor(); await buyer.shot("saved"); await buyer.page.getByRole("button", { name: "Log out" }).click(); await buyer.page.getByRole("link", { name: "Log in" }).waitFor(); })(),
    ]);
  });
  await browsing;
  assert.deepEqual([...new Set(problems)], [], "problems in the browser");
  console.log("\nEvery page works. Pictures are in e2e-shots/.");
} finally {
  if (problems.length) console.log([...new Set(problems)].join("\n"));
  await browser.close();
}
