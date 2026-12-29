"use client";
import type { BuilderFlat } from "@homefinder/core";
import { useApi } from "@/lib/api";
import { FlatEditor } from "./flat-editor";
import { Only } from "./session";
import { ButtonLink, Loading, Notice, Page } from "./ui";

function Load({ id }: { id: string }) {
  const { data, error, reload } = useApi<BuilderFlat>(`/builder/flats/${id}`);
  if (error) return <Page><Notice tone="bad">{error.message}</Notice></Page>;
  if (!data) return <Loading />;
  return <Page wide title={`Flat ${data.unitLabel}`} intro={data.projectName} actions={<ButtonLink href="/builder" kind="outline">All my flats</ButtonLink>}><FlatEditor flat={data} reload={reload} /></Page>;
}
export const BuilderFlatPage = ({ id }: { id: string }) => <Only role="builder"><Load id={id} /></Only>;
