"use client";
import type { FlatCard } from "@homefinder/core";
import { FlatTile } from "@/components/flat";
import { Only } from "@/components/session";
import { Button, ButtonLink, Empty, Loading, Notice, Page } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";

function Saved() {
  const { data, error, reload } = useApi<{ flats: FlatCard[] }>("/me/saved");
  const act = useAction();
  if (error) return <Notice tone="bad">{error.message}</Notice>;
  if (!data) return <Loading />;
  if (data.flats.length === 0) return <Empty title="Nothing saved yet" action={<ButtonLink href="/" tone="buyer">See all flats</ButtonLink>}>Save a flat to get an email when its price drops.</Empty>;
  const [a, b] = data.flats;
  return <>
    {act.error && <Notice tone="bad">{act.error.message}</Notice>}
    {a && b && <ButtonLink className="mb-5" kind="outline" href={`/compare?a=${a.id}&b=${b.id}`}>Compare the last two</ButtonLink>}
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">{data.flats.map((f) => <FlatTile key={f.id} flat={f}><Button kind="outline" small disabled={act.busy} onClick={() => act.run(async () => { await api("DELETE", `/me/saved/${f.id}`); await reload(); })}>Remove</Button></FlatTile>)}</div>
  </>;
}
export default function SavedPage() { return <Only role="buyer"><Page title="Saved flats" intro="We email you when the price of one of these drops."><Saved /></Page></Only>; }
