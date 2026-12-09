/**
 * Email sender. Phase 0 is a stub like sendSms: it logs to the server console
 * and never sends. A real provider plugs in here.
 */
export type EmailMessage = { to: string; subject: string; text: string; html?: string };

const outbox: EmailMessage[] = [];

export async function sendEmail(message: EmailMessage): Promise<void> {
  outbox.push(message);
  if (outbox.length > 100) outbox.shift();
  console.info(`[email:stub] to=${message.to} subject=${JSON.stringify(message.subject)}`);
}

/** Test/dev helper: the last messages "sent". */
export function emailOutbox(): readonly EmailMessage[] {
  return outbox;
}
