import type { Metadata } from "next";
import { Suspense } from "react";
import { Compare } from "@/components/compare";
import { Loading, Page } from "@/components/ui";

export const metadata: Metadata = { title: "Compare two flats" };
export default function ComparePage() { return <Page title="Compare two flats"><Suspense fallback={<Loading />}><Compare /></Suspense></Page>; }
