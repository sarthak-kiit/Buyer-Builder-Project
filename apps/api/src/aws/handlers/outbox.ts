import { claimUnsent, expandEvents, markSent, type OutboxItem } from "../../lib/outbox";
import { sweep } from "../../lib/sweep";
import { vpcServices } from "../services";

export type OutboxRequest = { action: "next" } | { action: "done"; ids: string[] };

/** The part of the relay that needs the database. It runs inside the private network and cannot reach the internet. */
export async function handler(req: OutboxRequest): Promise<{ items: OutboxItem[] }> {
  const services = await vpcServices();
  if (req.action === "done") { await markSent(services, req.ids); return { items: [] }; }
  await sweep(services);
  await expandEvents(services);
  return { items: await claimUnsent(services) };
}
