/**
 * The desktop's way to the agent-phone server (F13; daemon ControlServer::handlePhoneEventSubscribe,
 * handlePhoneHttp, handlePhoneMcp). Core holds the phone token and the /ws socket; it forwards the
 * call, message and screening frames as `phone.event` to subscribed clients.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

/** STT and speech synthesis on the phone server can take a while. */
const PHONE_MS = 60_000;

export const phoneEventSubscribe = defineMethod(
  "phone.event.subscribe",
  z.object({ on: z.boolean() }),
  z.object({ ok: z.boolean(), subscribed: z.boolean(), bridge_connected: z.boolean() }).loose(),
);

export const phoneHttp = defineMethod(
  "phone.http",
  z.object({
    method: z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]),
    path: z.string().startsWith("/"),
    body: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ status: z.number(), data: z.unknown().optional(), text: z.string().optional() }).loose(),
  { timeoutMs: PHONE_MS },
);

export const phoneMcp = defineMethod(
  "phone.mcp",
  z.object({ name: z.string().min(1), arguments: z.record(z.string(), z.unknown()) }),
  z.unknown(),
  { timeoutMs: PHONE_MS },
);

declare module "../registry" {
  interface Methods {
    "phone.event.subscribe": typeof phoneEventSubscribe;
    "phone.http": typeof phoneHttp;
    "phone.mcp": typeof phoneMcp;
  }
}
