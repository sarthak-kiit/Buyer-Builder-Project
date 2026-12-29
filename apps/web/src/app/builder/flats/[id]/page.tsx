import type { Metadata } from "next";
import { BuilderFlatPage } from "@/components/builder-flat-page";

export const metadata: Metadata = { title: "Edit a flat" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <BuilderFlatPage id={(await params).id} />; }
