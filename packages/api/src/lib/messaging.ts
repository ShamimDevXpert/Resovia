import type { MessageChannel, MessageLocale } from "@resovia/core/messaging";
import type { SendOutcome } from "@resovia/db";
import { sendEmail } from "./email";
import { sendSms } from "./sms";

/**
 * Message drivers: one per channel, chosen by environment variable.
 *
 *   SMS_PROVIDER       log (default). A Bangladeshi SMS gateway plugs in here.
 *   WHATSAPP_PROVIDER  log (default). WhatsApp Business (Cloud API) plugs in here.
 *   EMAIL_PROVIDER     log (default). An email API or SMTP relay plugs in here.
 *
 * The "log" driver sends nothing: it prints the message to the server log and
 * the delivery log marks it sent by "log", so the whole flow can be tried
 * before a provider account exists. Adding a provider = one driver below.
 */
export type OutgoingMessage = {
  channel: MessageChannel;
  to: string;
  subject: string | null;
  body: string;
  locale: MessageLocale;
};

export type MessageDriver = {
  name: string;
  /** False for the log driver: nothing reaches the guest. */
  live: boolean;
  send: (msg: OutgoingMessage) => Promise<SendOutcome>;
};

const whatsappOutbox: OutgoingMessage[] = [];

const logDriver = (channel: MessageChannel): MessageDriver => ({
  name: "log",
  live: false,
  send: async (msg) => {
    if (channel === "sms") await sendSms({ to: msg.to, text: msg.body });
    else if (channel === "email")
      await sendEmail({ to: msg.to, subject: msg.subject ?? "", text: msg.body });
    else {
      whatsappOutbox.push(msg);
      if (whatsappOutbox.length > 100) whatsappOutbox.shift();
      console.info(`[whatsapp:stub] to=${msg.to} text=${JSON.stringify(msg.body)}`);
    }
    return { ok: true, provider: "log", providerMessageId: null };
  },
});

const missingDriver = (channel: MessageChannel, name: string): MessageDriver => ({
  name,
  live: false,
  send: async () => ({
    ok: false,
    provider: name,
    error: `No ${channel} driver named "${name}" is installed.`,
    retry: false,
  }),
});

const ENV: Record<MessageChannel, string> = {
  sms: "SMS_PROVIDER",
  whatsapp: "WHATSAPP_PROVIDER",
  email: "EMAIL_PROVIDER",
};

let overrides: Partial<Record<MessageChannel, MessageDriver>> = {};

/** Tests swap a driver in (for example one that fails). */
export const setMessageDriver = (channel: MessageChannel, driver: MessageDriver | null) => {
  overrides = { ...overrides, [channel]: driver ?? undefined };
};

export const driverFor = (channel: MessageChannel): MessageDriver => {
  const forced = overrides[channel];
  if (forced) return forced;
  const name = (process.env[ENV[channel]] ?? "log").trim().toLowerCase() || "log";
  return name === "log" ? logDriver(channel) : missingDriver(channel, name);
};

/** What the Communication Center shows about each channel. */
export const providerStatus = () =>
  (["sms", "whatsapp", "email"] as const).map((channel) => {
    const d = driverFor(channel);
    return { channel, driver: d.name, live: d.live, envVar: ENV[channel] };
  });

export const whatsappLog = (): readonly OutgoingMessage[] => whatsappOutbox;
