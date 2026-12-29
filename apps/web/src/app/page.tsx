import { Suspense } from "react";
import { Browse } from "@/components/browse";
import { Loading, Page } from "@/components/ui";

export default function Home() {
  return <Page wide title="Flats in Bhubaneswar, with the full cost" intro="Every builder fills in the same form. You see the price with materials, parking, taxes and registration before you visit."><Suspense fallback={<Loading />}><Browse /></Suspense></Page>;
}
