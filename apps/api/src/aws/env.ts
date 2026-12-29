export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`The setting ${name} is missing`);
  return v;
}
/** Builds a value on first use and keeps it while this Lambda instance lives. A failed build is tried again next time. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () => (kept ??= make().catch((e) => { kept = null; throw e; }));
}
