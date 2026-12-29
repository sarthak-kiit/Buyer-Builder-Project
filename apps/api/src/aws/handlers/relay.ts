import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import type { OutboxItem } from "../../lib/outbox";
import { env } from "../env";
import { invoke } from "../invoke";
import type { OutboxRequest } from "./outbox";

const bus = new EventBridgeClient({});
const BATCH = 10; // The most that EventBridge takes in one call.
const STOP_BEFORE_MS = 15_000;

/** Runs every minute. Rows are marked as sent only after EventBridge accepted them, so a crash repeats a message and never loses one. */
export async function handler(_event: unknown, context: { getRemainingTimeInMillis(): number }): Promise<{ sent: number }> {
  const call = (req: OutboxRequest) => invoke<{ items: OutboxItem[] }>(env("OUTBOX_FUNCTION"), req);
  let sent = 0, refused = 0;
  while (context.getRemainingTimeInMillis() > STOP_BEFORE_MS) {
    const { items } = await call({ action: "next" });
    if (items.length === 0) break;
    const ok: string[] = [];
    for (let i = 0; i < items.length; i += BATCH) {
      const part = items.slice(i, i + BATCH);
      const res = await bus.send(new PutEventsCommand({ Entries: part.map((m) => ({ EventBusName: env("BUS_NAME"), Source: "homefinder", DetailType: m.type, Detail: JSON.stringify({ id: m.id, ...m.payload }) })) }));
      part.forEach((m, n) => { if (res.Entries?.[n]?.EventId) ok.push(m.id); else refused++; });
    }
    await call({ action: "done", ids: ok });
    sent += ok.length;
  }
  if (refused) console.error(JSON.stringify({ level: "error", message: `EventBridge refused ${refused} events. They go out again after the lease ends` }));
  return { sent };
}
