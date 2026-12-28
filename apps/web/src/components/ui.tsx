import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------- buttons ---------- */
export type Tone = "buyer" | "builder" | "admin" | "good" | "bad" | "score" | "neutral";
const SOLID: Record<Tone, string> = {
  buyer: "bg-buyer text-white hover:bg-[#0c4a8b]", builder: "bg-builder text-white hover:bg-[#944207]", admin: "bg-admin text-white hover:bg-[#642667]",
  good: "bg-good text-white hover:bg-[#125a32]", bad: "bg-bad text-white hover:bg-[#93201a]", score: "bg-score text-ink hover:bg-[#dca312]", neutral: "bg-ink text-white hover:bg-black",
};
const btn = (tone: Tone, kind: "solid" | "outline" | "text", small?: boolean) =>
  cx("inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
    kind === "text" ? "min-h-9 px-1 underline underline-offset-4 decoration-line hover:decoration-current" : small ? "min-h-9 px-3 text-sm" : "min-h-11 px-4",
    kind === "solid" && SOLID[tone], kind === "outline" && "border border-line bg-card text-ink hover:border-ink");

type BtnProps = { tone?: Tone; kind?: "solid" | "outline" | "text"; small?: boolean; busy?: boolean };
export function Button({ tone = "neutral", kind = "solid", small, busy, className, children, disabled, type = "button", ...p }: BtnProps & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={cx(btn(tone, kind, small), className)} disabled={disabled || busy} aria-busy={busy || undefined} {...p}>{busy ? "Working..." : children}</button>;
}
export function ButtonLink({ tone = "neutral", kind = "solid", small, className, ...p }: Omit<BtnProps, "busy"> & ComponentProps<typeof Link>) {
  return <Link className={cx(btn(tone, kind, small), className)} {...p} />;
}

/* ---------- layout ---------- */
export function Page({ title, intro, actions, children, wide }: { title?: ReactNode; intro?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <main id="main" className={cx("mx-auto w-full px-4 py-8 sm:px-6", wide ? "max-w-7xl" : "max-w-5xl")}>
      {title && (
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div><h1 className="text-3xl sm:text-4xl">{title}</h1>{intro && <p className="mt-2 max-w-2xl text-muted">{intro}</p>}</div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </main>
  );
}
export function Card({ className, children, ...p }: ComponentProps<"section">) {
  return <section className={cx("rounded-card border border-line bg-card p-5", className)} {...p}>{children}</section>;
}
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  const t: Record<Tone, string> = { buyer: "bg-buyer-soft text-buyer", builder: "bg-builder-soft text-builder", admin: "bg-admin-soft text-admin", good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad", score: "bg-score-soft text-[#6b4e00]", neutral: "bg-paper text-muted" };
  return <span className={cx("inline-flex items-center rounded-md px-2 py-0.5 text-sm font-semibold", t[tone])}>{children}</span>;
}
export function Notice({ tone = "neutral", title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  const t: Record<Tone, string> = { buyer: "bg-buyer-soft", builder: "bg-builder-soft", admin: "bg-admin-soft", good: "bg-good-soft", bad: "bg-bad-soft", score: "bg-score-soft", neutral: "bg-card border border-line" };
  return <div role={tone === "bad" ? "alert" : "status"} className={cx("rounded-card px-4 py-3", t[tone])}>{title && <p className="font-semibold">{title}</p>}{children && <div className="text-ink/85">{children}</div>}</div>;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-card border border-dashed border-line bg-card px-6 py-10 text-center"><p className="text-lg font-semibold">{title}</p>{children && <div className="mx-auto mt-1 max-w-md text-muted">{children}</div>}{action && <div className="mt-4">{action}</div>}</div>;
}
export function Loading({ label = "Loading" }: { label?: string }) {
  return <div role="status" className="py-16 text-center text-muted">{label}...</div>;
}

/* ---------- form controls: 16px text so phones do not zoom in ---------- */
const field = "w-full rounded-lg border border-line bg-card px-3 min-h-11 text-base text-ink placeholder:text-muted/70 focus:border-buyer aria-invalid:border-bad";
export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return <div><label htmlFor={htmlFor} className="mb-1 block font-semibold">{label}</label>{children}{hint && !error && <p className="mt-1 text-sm text-muted">{hint}</p>}{error && <p className="mt-1 text-sm font-semibold text-bad">{error}</p>}</div>;
}
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cx(field, className)} {...p} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cx(field, className)} {...p} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={cx(field, "py-2", className)} rows={3} {...p} />;
/** A checkbox or radio drawn as a pill. */
export function Choice({ type = "checkbox", children, className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <label className={cx("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line bg-card px-3 has-checked:border-buyer has-checked:bg-buyer-soft has-checked:font-semibold has-focus-visible:outline-3 has-focus-visible:outline-buyer", className)}><input type={type} className="size-4 accent-buyer" {...p} />{children}</label>;
}
