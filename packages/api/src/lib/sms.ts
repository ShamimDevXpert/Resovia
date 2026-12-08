/**
 * SMS sender. Phase 0 is a stub: it logs to the console in every environment
 * and never sends. A real provider (for example SSL Wireless or BulkSMSBD) plugs in here.
 */
export type SmsMessage = { to: string; text: string };

const outbox: SmsMessage[] = [];

export async function sendSms(message: SmsMessage): Promise<void> {
  outbox.push(message);
  if (outbox.length > 100) outbox.shift();
  console.info(`[sms:stub] to=${message.to} text=${JSON.stringify(message.text)}`);
}

/** Test/dev helper: the last messages "sent". */
export function smsOutbox(): readonly SmsMessage[] {
  return outbox;
}
