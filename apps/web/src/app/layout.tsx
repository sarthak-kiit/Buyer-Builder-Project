import type { Metadata, Viewport } from "next";
import { Anek_Latin } from "next/font/google";
import type { ReactNode } from "react";
import { Header, SessionProvider } from "@/components/session";
import { currentUser } from "@/lib/server";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

const anek = Anek_Latin({ subsets: ["latin", "latin-ext"], variable: "--font-anek", display: "swap" });
export const metadata: Metadata = { title: { default: "Home Finder Bhubaneswar", template: "%s | Home Finder" }, description: "Compare flats in Bhubaneswar by their full cost. A practice project with sample data." };
export const viewport: Viewport = { themeColor: "#ffffff" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const me = await currentUser();
  return (
    // Browser extensions add attributes to <html> before React starts. This hides that warning for this one tag only.
    <html lang="en-IN" className={anek.variable} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col">
        <SessionProvider me={me}><Header /><div className="flex-1">{children}</div></SessionProvider>
        <footer className="border-t border-line px-4 py-6 text-center text-sm text-muted">Practice project. Builders and flats are made up, and no money is paid here.</footer>
      </body>
    </html>
  );
}
