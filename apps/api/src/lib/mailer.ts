import type { Kv, Mail, Mailer } from "../ports";

const REMEMBER_SECONDS = 14 * 86_400;

/** Queues may deliver a message twice. The id is claimed first, and given back if sending fails so that a retry can work. */
export async function sendOnce({ kv, mailer }: { kv: Pick<Kv, "claimOnce" | "releaseClaim">; mailer: Mailer }, mail: Mail): Promise<boolean> {
  const key = `mail:${mail.id}`;
  if (!(await kv.claimOnce(key, REMEMBER_SECONDS))) return false;
  try {
    await mailer.send(mail);
    return true;
  } catch (e) {
    await kv.releaseClaim(key);
    throw e;
  }
}
