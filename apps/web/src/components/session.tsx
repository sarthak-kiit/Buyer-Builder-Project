"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { Me, Role } from "@homefinder/core";
import { api } from "@/lib/api";
import { Button, ButtonLink, Empty, Page, cx } from "./ui";

const Session = createContext<Me | null>(null);
export const useMe = () => useContext(Session);
export const SessionProvider = ({ me, children }: { me: Me | null; children: ReactNode }) => <Session value={me}>{children}</Session>;

const LINKS: Record<Role | "visitor", [string, string][]> = {
  visitor: [["/", "Flats"]],
  buyer: [["/", "Flats"], ["/matches", "Matches"], ["/saved", "Saved"], ["/deals", "Group deals"], ["/visits", "Visits"], ["/reservations", "Reservations"], ["/profile", "My needs"]],
  builder: [["/builder", "My flats"], ["/visits", "Visits"], ["/reservations", "Reservations"], ["/", "All flats"]],
  admin: [["/admin", "Approvals"], ["/admin/flats", "Flats"], ["/admin/report", "Demand"], ["/admin/audit", "History"], ["/", "Website"]],
};
const UNDERLINE: Record<Role | "visitor", string> = { visitor: "border-ink", buyer: "border-buyer text-buyer", builder: "border-builder text-builder", admin: "border-admin text-admin" };

export function Header() {
  const me = useMe();
  const path = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const kind = me?.role ?? "visitor";
  const logout = async () => { setBusy(true); try { await api("POST", "/auth/logout"); } finally { setBusy(false); router.push("/"); router.refresh(); } };
  return (
    <header className="border-b border-line bg-card">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Skip to content</a>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 px-4 sm:px-6">
        <Link href="/" className="py-3 text-lg font-bold tracking-tight">Home Finder <span className="font-normal text-muted">Bhubaneswar</span></Link>
        <nav aria-label="Main" className="order-last -mx-4 flex w-[calc(100%+2rem)] gap-5 overflow-x-auto px-4 lg:order-none lg:mx-0 lg:w-auto lg:flex-1 lg:px-0">
          {LINKS[kind].map(([href, text]) => {
            const on = href === path || (href === "/builder" && path.startsWith("/builder/"));
            return <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cx("whitespace-nowrap border-b-3 py-3", on ? `font-semibold ${UNDERLINE[kind]}` : "border-transparent hover:border-line")}>{text}</Link>;
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {me ? <><span className="hidden max-w-48 truncate text-sm text-muted sm:block" title={me.email}>{me.email}</span><Button kind="outline" small busy={busy} onClick={logout}>Log out</Button></>
            : path !== "/login" && <ButtonLink href="/login" tone="buyer" small>Log in</ButtonLink>}
        </div>
      </div>
    </header>
  );
}

/** Shows the page only to the right people. The API checks the role again on every request. */
export function Only({ role, children }: { role: Role | Role[]; children: ReactNode }) {
  const me = useMe();
  const path = usePathname();
  const allowed = ([] as Role[]).concat(role);
  if (me && allowed.includes(me.role)) return children;
  return (
    <Page>
      {me ? <Empty title={`This page is for a ${allowed.join(" or ")}`} action={<ButtonLink href="/" kind="outline">See all flats</ButtonLink>}>You are logged in as a {me.role}.</Empty>
        : <Empty title="Log in to see this page" action={<ButtonLink href={`/login?next=${encodeURIComponent(path)}`} tone="buyer">Log in</ButtonLink>}>We send a code to your email. There is no password.</Empty>}
    </Page>
  );
}
