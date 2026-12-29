"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useRef, useState, type FormEvent } from "react";
import type { Me } from "@homefinder/core";
import { Button, Card, Choice, Field, Input, Notice, Page } from "@/components/ui";
import { api, useAction } from "@/lib/api";

/** Only addresses inside this website, so a link cannot send people somewhere else after login. */
const safeNext = (s: string | null) => (s && /^\/(?![/\\])/.test(s) ? s : null);
const HOME = { buyer: "/matches", builder: "/builder", admin: "/admin" } as const;

function Login() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"buyer" | "builder">("buyer");
  const [code, setCode] = useState("");
  const [session, setSession] = useState<string | null>(null);
  const codeBox = useRef<HTMLInputElement>(null);
  const { busy, error, run, clear } = useAction();

  const start = (e: FormEvent) => { e.preventDefault(); void run(async () => { const r = await api<{ session: string }>("POST", "/auth/start", { email, role }); setSession(r.session); setCode(""); setTimeout(() => codeBox.current?.focus()); }); };
  const verify = (e: FormEvent) => { e.preventDefault(); void run(async () => { const { me } = await api<{ me: Me }>("POST", "/auth/verify", { email, role, code: code.trim(), session }); router.push(next ?? HOME[me.role]); router.refresh(); }); };

  return (
    <Page>
      <div className="mx-auto max-w-md">
        <h1 className="text-3xl">Log in or sign up</h1>
        <p className="mt-2 mb-6 text-muted">We send a code to your email. There is no password.</p>
        <Card>
          {session === null ? (
            <form onSubmit={start} className="space-y-5">
              <fieldset><legend className="mb-1 font-semibold">I am a</legend><div className="flex gap-2">
                <Choice type="radio" name="role" checked={role === "buyer"} onChange={() => setRole("buyer")}>Buyer</Choice>
                <Choice type="radio" name="role" checked={role === "builder"} onChange={() => setRole("builder")}>Builder</Choice>
              </div><p className="mt-1 text-sm text-muted">Your first login decides this for good.</p></fieldset>
              <Field label="Email" htmlFor="email"><Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              {error && <Notice tone="bad">{error.message}</Notice>}
              <Button type="submit" tone={role} busy={busy} className="w-full">Send me a code</Button>
            </form>
          ) : (
            <form onSubmit={verify} className="space-y-5">
              <Field label="Code from the email" htmlFor="code" hint={`Sent to ${email}`}><Input ref={codeBox} id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} required value={code} onChange={(e) => setCode(e.target.value)} className="text-2xl tracking-widest" /></Field>
              {error && <Notice tone="bad">{error.message}</Notice>}
              <Button type="submit" tone={role} busy={busy} className="w-full">Log in</Button>
              <Button kind="text" onClick={() => { setSession(null); clear(); }}>Use another email or get a new code</Button>
            </form>
          )}
        </Card>
        {process.env.NODE_ENV !== "production" && <p className="mt-4 text-sm text-muted">On this computer, emails land in the <a className="underline" href="http://127.0.0.1:4000/_dev/mailbox" target="_blank" rel="noreferrer">local mailbox</a>. The admin is admin@homefinder.test.</p>}
      </div>
    </Page>
  );
}
export default function LoginPage() { return <Suspense><Login /></Suspense>; }
