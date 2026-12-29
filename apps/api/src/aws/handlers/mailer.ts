import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import { sendOnce } from "../../lib/mailer";
import type { Mail } from "../../ports";
import { env, once } from "../env";
import { createDynamoKv } from "../kv-dynamo";

const ses = new SESv2Client({});
const services = once(async () => ({
  kv: createDynamoKv(env("TABLE_NAME")),
  mailer: { async send(m: Mail) { await ses.send(new SendEmailCommand({ FromEmailAddress: env("SENDER_EMAIL"), Destination: { ToAddresses: [m.to] }, Content: { Simple: { Subject: { Data: m.subject }, Body: { Text: { Data: m.text } } } } })); } },
}));

/** Each message succeeds or fails alone. SQS tries a failed one again, and after five tries keeps it in the dead-letter queue. */
export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const s = await services();
  const batchItemFailures: SQSBatchResponse["batchItemFailures"] = [];
  for (const r of event.Records) {
    try {
      const { id, to, subject, text } = (JSON.parse(r.body) as { detail: Mail }).detail;
      await sendOnce(s, { id, to, subject, text });
    } catch (e) {
      console.error(JSON.stringify({ level: "error", message: `mail ${r.messageId}: ${(e as Error).message}` }));
      batchItemFailures.push({ itemIdentifier: r.messageId });
    }
  }
  return { batchItemFailures };
}
