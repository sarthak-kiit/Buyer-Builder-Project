const opts = { timeZone: "Asia/Kolkata" } as const;
const day = new Intl.DateTimeFormat("en-IN", { ...opts, day: "numeric", month: "short", year: "numeric" });
const dayTime = new Intl.DateTimeFormat("en-IN", { ...opts, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const month = new Intl.DateTimeFormat("en-IN", { ...opts, month: "short", year: "numeric" });

export const showDate = (s: string) => day.format(new Date(s));
export const showDateTime = (s: string) => dayTime.format(new Date(s));
export const showMonth = (s: string) => month.format(new Date(s));
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
export const statusText = (s: string) => { const t = s.replace(/_/g, " "); return t[0]!.toUpperCase() + t.slice(1); };
export const floorText = (floor: number, total: number) => (floor === 0 ? `ground floor of ${total}` : `floor ${floor} of ${total}`);
