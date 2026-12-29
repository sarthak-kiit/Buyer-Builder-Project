import type { Metadata } from "next";
import { FlatPage } from "@/components/flat-page";

export const metadata: Metadata = { title: "Flat" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <FlatPage id={(await params).id} />; }
