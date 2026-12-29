import { AMENITY_KEYS, LOCALITIES, MATERIAL_KEYS, type AmenityKey, type BuilderFlat, type FlatForm, type Locality, type MaterialKey, type ProjectView, type Role, type Tier } from "@homefinder/core";
import type { LocalApp } from "./app";

/** Made-up builders and flats. Everything goes through the real API, so sample data obeys the same rules as typed data. */

interface FlatSpec { unit: string; bhk: 1 | 2 | 3 | 4; carpet: number; rate: number; floor: number; facing: FlatForm["layout"]["facing"]; tier: Tier; premium?: MaterialKey[]; extra?: AmenityKey[]; without?: AmenityKey[]; offerPct?: number }
interface ProjectSpec { name: string; locality: Locality; address: string; floors: number; readyBy: string; ready: boolean; about: string; flats: FlatSpec[]; deal?: { discountPct: number; minBuyers: number; days: number } }

const BUILDERS: { email: string; company: string; projects: ProjectSpec[] }[] = [
  { email: "builder.kalinga@homefinder.test", company: "Kalinga Sample Homes", projects: [
    { name: "Kalinga Greens", locality: "Patia", address: "Sample Plot 12, near Patia Square", floors: 9, ready: true, readyBy: "2026-10-01", about: "Two towers around a garden. Ready to move in.", deal: { discountPct: 6, minBuyers: 10, days: 45 }, flats: [
      { unit: "A-301", bhk: 2, carpet: 1000, rate: 5000, floor: 3, facing: "East", tier: "standard", premium: ["mainDoor"], extra: ["parking"], without: ["gym"] },
      { unit: "A-504", bhk: 3, carpet: 1380, rate: 5200, floor: 5, facing: "North-East", tier: "standard", premium: ["mainDoor", "windows"], extra: ["parking", "clubhouse"] },
      { unit: "B-202", bhk: 2, carpet: 940, rate: 4850, floor: 2, facing: "South", tier: "basic", extra: ["parking"], without: ["gym", "clubhouse"], offerPct: 5 },
    ] },
    { name: "Temple View Residency", locality: "Old Town", address: "Sample Lane 4, Old Town", floors: 5, ready: false, readyBy: "2027-09-30", about: "A small building on a quiet lane.", flats: [
      { unit: "101", bhk: 1, carpet: 520, rate: 4300, floor: 1, facing: "East", tier: "basic", without: ["gym", "clubhouse", "park"] },
      { unit: "304", bhk: 2, carpet: 860, rate: 4450, floor: 3, facing: "West", tier: "standard", without: ["gym", "clubhouse"] },
    ] },
  ] },
  { email: "builder.mahanadi@homefinder.test", company: "Mahanadi Sample Estates", projects: [
    { name: "Mahanadi Heights", locality: "Chandrasekharpur", address: "Sample Road 7, Chandrasekharpur", floors: 14, ready: true, readyBy: "2026-08-15", about: "High floors with an open view to the north.", flats: [
      { unit: "T1-1102", bhk: 3, carpet: 1520, rate: 6100, floor: 11, facing: "North", tier: "premium", extra: ["clubhouse"] },
      { unit: "T1-603", bhk: 2, carpet: 1050, rate: 5600, floor: 6, facing: "North-East", tier: "standard", premium: ["kitchen", "floor"], extra: ["parking"] },
      { unit: "T2-1401", bhk: 4, carpet: 2300, rate: 6500, floor: 14, facing: "East", tier: "premium" },
    ] },
    { name: "Airport Enclave", locality: "Sundarpada", address: "Sample Plot 90, Sundarpada", floors: 6, ready: false, readyBy: "2027-06-30", about: "Lower prices, twenty minutes from the station.", flats: [
      { unit: "G-04", bhk: 2, carpet: 820, rate: 3600, floor: 0, facing: "South-East", tier: "basic", extra: ["parking"], without: ["gym", "clubhouse"] },
      { unit: "505", bhk: 3, carpet: 1190, rate: 3750, floor: 5, facing: "North", tier: "standard", premium: ["windows"], extra: ["parking"], without: ["clubhouse"], offerPct: 4 },
    ] },
  ] },
  { email: "builder.chilika@homefinder.test", company: "Chilika Sample Builders", projects: [
    { name: "Chilika Court", locality: "Patia", address: "Sample Plot 3, Infocity Road", floors: 11, ready: false, readyBy: "2027-12-31", about: "Close to the tech park.", flats: [
      { unit: "C-702", bhk: 2, carpet: 980, rate: 5300, floor: 7, facing: "West", tier: "standard", premium: ["bathFittings"], extra: ["parking", "gym"] },
      { unit: "C-905", bhk: 3, carpet: 1420, rate: 5450, floor: 9, facing: "South-West", tier: "standard", premium: ["floor", "kitchen"], extra: ["parking"] },
    ] },
    { name: "Station Square", locality: "Rasulgarh", address: "Sample Road 22, Rasulgarh", floors: 8, ready: true, readyBy: "2026-11-01", about: "Near the bus stand and the highway.", flats: [
      { unit: "R-401", bhk: 2, carpet: 900, rate: 4600, floor: 4, facing: "North-West", tier: "standard", extra: ["parking"], without: ["park", "clubhouse"] },
      { unit: "R-802", bhk: 1, carpet: 560, rate: 4700, floor: 8, facing: "East", tier: "standard", without: ["gym", "clubhouse"] },
    ] },
  ] },
];

const MATERIAL_COST: Record<MaterialKey, number> = { mainDoor: 1_20_000, roomDoors: 90_000, windows: 1_10_000, floor: 1_80_000, kitchen: 2_20_000, bathFittings: 75_000 };
const AMENITY_COST: Partial<Record<AmenityKey, number>> = { parking: 2_50_000, clubhouse: 80_000, gym: 60_000 };

/** Rooms that fit: 86% of the carpet area, split by share. The rest is walls and passages. */
function rooms(bhk: number, carpet: number): FlatForm["layout"]["rooms"] {
  const list: { name: string; kind: FlatForm["layout"]["rooms"][number]["kind"]; share: number }[] = [
    { name: "Living and dining", kind: "living", share: 3 },
    ...Array.from({ length: bhk }, (_, i) => ({ name: `Bedroom ${i + 1}`, kind: "bedroom" as const, share: i === 0 ? 1.9 : 1.5 })),
    { name: "Kitchen", kind: "kitchen", share: 1 },
    ...Array.from({ length: Math.max(1, bhk - 1) }, (_, i) => ({ name: `Bathroom ${i + 1}`, kind: "bathroom" as const, share: 0.5 })),
  ];
  const total = list.reduce((s, r) => s + r.share, 0);
  const half = (n: number) => Math.floor(n * 2) / 2;
  const sized = list.map(({ name, kind, share }) => { const area = (carpet * 0.86 * share) / total; const widthFt = half(Math.sqrt(area / 1.25)); return { name, kind, widthFt, lengthFt: half(area / widthFt) }; });
  return [...sized, { name: "Balcony", kind: "balcony", lengthFt: 10, widthFt: 4.5 }];
}

export function sampleFlatForm(p: Pick<ProjectSpec, "floors" | "ready" | "readyBy">, f: FlatSpec): FlatForm {
  return {
    layout: { unitLabel: f.unit, bhk: f.bhk, carpetSqft: f.carpet, rooms: rooms(f.bhk, f.carpet), bathrooms: Math.max(1, f.bhk - 1), balconies: 1, floor: f.floor, totalFloors: p.floors, facing: f.facing },
    materials: Object.fromEntries(MATERIAL_KEYS.map((k) => { const up = f.premium?.includes(k); return [k, { tier: up ? "premium" : f.tier, extraCost: up ? MATERIAL_COST[k] : 0 }]; })) as FlatForm["materials"],
    amenities: Object.fromEntries(AMENITY_KEYS.map((k) => f.without?.includes(k) ? [k, { status: "unavailable", extraCost: 0 }] : f.extra?.includes(k) ? [k, { status: "extra", extraCost: AMENITY_COST[k] ?? 50_000 }] : [k, { status: "included", extraCost: 0 }])) as FlatForm["amenities"],
    price: { ratePerSqft: f.rate, otherCharges: [{ label: "Electricity and water connection", amount: 45_000 }], noHiddenCharges: true },
    possession: { status: p.ready ? "ready" : "under_construction", readyBy: p.readyBy },
  };
}

/** A one page PDF floor plan with every room drawn to scale, so the sample link opens something real. */
export function floorPlanPdf(title: string, form: FlatForm): Uint8Array {
  const text = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, "\\$&");
  const scale = 9;
  const ops = [`BT /F1 16 Tf 40 800 Td (${text(title)}) Tj ET`, "BT /F1 10 Tf 40 784 Td (Sample drawing. Sizes in feet, rooms to scale, positions are not.) Tj ET"];
  let x = 40, y = 760, rowHeight = 0;
  for (const r of form.layout.rooms) {
    const w = r.lengthFt * scale, h = r.widthFt * scale;
    if (x + w > 560) { x = 40; y -= rowHeight + 6; rowHeight = 0; }
    ops.push(`${x} ${y - h} ${w} ${h} re S`, `BT /F1 8 Tf ${x + 4} ${y - 12} Td (${text(r.name)}) Tj 0 -10 Td (${r.lengthFt} x ${r.widthFt}) Tj ET`);
    x += w + 6; rowHeight = Math.max(rowHeight, h);
  }
  const stream = ops.join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const start = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return start; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

export async function loginAs(app: LocalApp, email: string, role: Exclude<Role, "admin">) {
  const call = async <T>(method: string, path: string, body?: unknown, authorization?: string): Promise<T> => {
    const res = await app.request({ method, path, body: body === undefined ? undefined : JSON.stringify(body), authorization });
    if (res.status !== 200) throw new Error(`${email}: ${method} ${path} -> ${res.status} ${res.body}`);
    return JSON.parse(res.body) as T;
  };
  const { session } = await call<{ session: string }>("POST", "/auth/start", { email, role });
  const code = app.mailbox.find((m) => m.to === email && m.subject === "Your login code")!.text.match(/\d{6}/)![0];
  const { token } = await call<{ token: string }>("POST", "/auth/verify", { email, role, session, code });
  return <T>(method: string, path: string, body?: unknown) => call<T>(method, path, body, `Bearer ${token}`);
}

export async function seedIfEmpty(app: LocalApp): Promise<boolean> {
  const [n] = await app.services.db.query<{ n: number }>("select count(*) as n from flats", []);
  if (n!.n > 0) return false;
  const admin = await loginAs(app, "admin@homefinder.test", "buyer");
  for (const [b, spec] of BUILDERS.entries()) {
    const builder = await loginAs(app, spec.email, "builder");
    const { profile } = await builder<{ profile: { id: string } }>("PUT", "/builder/profile", { companyName: spec.company, reraPromoterNo: `SAMPLE-PROMOTER-${b + 1}` });
    await admin("POST", `/admin/builders/${profile.id}/decide`, { approve: true, note: "Sample builder" });
    for (const [i, p] of spec.projects.entries()) {
      const { project } = await builder<{ project: ProjectView }>("POST", "/builder/projects", { name: p.name, locality: p.locality, address: p.address, reraNo: `SAMPLE-RERA-${b + 1}${i + 1}`, description: p.about, lat: LOCALITIES[p.locality].lat + 0.004 * (b - 1), lng: LOCALITIES[p.locality].lng + 0.005 * (i - 0.5 + b / 3) });
      for (const f of p.flats) {
        const form = sampleFlatForm(p, f);
        const flat = await builder<BuilderFlat>("POST", "/builder/flats", { projectId: project.id, form });
        const { upload } = await builder<{ upload: { fields: Record<string, string> } }>("POST", `/builder/flats/${flat.id}/photos`, { kind: "floor_plan", contentType: "application/pdf", sizeBytes: 5000 });
        await app.store.put(upload.fields.key!, floorPlanPdf(`${f.unit}, ${p.name}`, form));
        const sent = await builder<BuilderFlat>("POST", `/builder/flats/${flat.id}/submit`, {});
        await admin("POST", `/admin/flats/${flat.id}/decide`, { version: sent.version.version, approve: true, note: "" });
        if (f.offerPct) await builder("PUT", `/builder/flats/${flat.id}/offer`, { price: Math.round((sent.version.listTotal! * (1 - f.offerPct / 100)) / 1000) * 1000, endsAt: new Date(app.services.now().getTime() + 30 * 86_400_000).toISOString() });
      }
      if (p.deal) await builder("POST", `/builder/projects/${project.id}/deal`, p.deal);
    }
  }
  console.log("Sample builders and flats are ready.");
  return true;
}
