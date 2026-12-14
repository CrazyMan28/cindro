/**
 * Devices, the browser extension's code, Sharing and coding agents (P04). Shapes as a live jarvisd
 * answers them (PLAN P04 build notes): ControlServer devices.* / extension.pair_start,
 * core/src/{PairingManager,LendPolicyStore}, ControlServerDeviceProvider (mcp.provider.self.status)
 * and ControlServerCodingWorkers (coding.*). Rows are loose: Core adds fields over time.
 *
 * A pairing code is a short-lived secret: it is never kept in a query or a store, only shown.
 * The host-security hold answers a lend change with `needs_approval` and `approval_id`.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();

/** A change Core may hold for an OK (ControlServerSecurityApproval). */
const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};

/** A code, or (on an exposed host) a held answer with no code: `needs_approval` and an `approval_id`. */
export const pairCode = z
  .object({
    code: z.string().default(""),
    payload: z.string().default(""),
    qr_svg: z.string().default(""),
    expires_at: z.number().default(0),
    ...held,
  })
  .loose();
export type PairCode = z.infer<typeof pairCode>;
export const pairStart = defineMethod("devices.pair_start", z.object({ role: z.enum(["phone", "client"]) }), pairCode);

export const lend = z
  .object({
    files: z.boolean().default(false),
    desktop: z.boolean().default(false),
    claude: z.boolean().default(false),
    exec: z.boolean().default(false),
    real: z.string().default("never"),
    paused: z.boolean().default(false),
    revision: z.number().default(0),
  })
  .loose();
export type DeviceLend = z.infer<typeof lend>;
export const lendGet = defineMethod("devices.lend.get", z.object({ device_id: z.string() }), z.object({ lend: lend.optional() }).loose());
export const lendSet = defineMethod(
  "devices.lend.set",
  z.object({ device_id: z.string(), patch: z.record(z.string(), z.unknown()) }),
  z.object({ lend: lend.optional(), ...held }).loose(),
);
export const revoke = defineMethod("devices.revoke", z.object({ id: z.string() }), z.object({ ok: z.boolean().optional(), ...held }).loose());

export const extensionPairStart = defineMethod(
  "extension.pair_start",
  empty,
  z.object({ code: z.string().default(""), expires_at: z.number().default(0), control_port: z.number().optional(), ...held }).loose(),
);

// ------------------------------------------------------------------ Sharing (Windows)

export const sharingEnvironment = z.object({ id: z.string(), type: z.string().default(""), label: z.string().default("") }).loose();
export const sharingDevice = z
  .object({
    device_id: z.string(),
    name: z.string().default(""),
    environments: z.array(sharingEnvironment).default([]),
    lend: z.object({ provider_environments: z.record(z.string(), z.string()).default({}), paused: z.boolean().default(false) }).loose().optional(),
  })
  .loose();
export type SharingDevice = z.infer<typeof sharingDevice>;
export const sharingStatus = defineMethod("mcp.provider.self.status", empty, z.object({ devices: z.array(sharingDevice).default([]) }).loose());

// ------------------------------------------------------------------ coding agents

export const codingAgent = z
  .object({
    agent: z.string(),
    label: z.string().default(""),
    installed: z.boolean().default(false),
    version: z.string().default(""),
    signed_in: z.boolean().nullable().optional(),
  })
  .loose();
export type CodingAgent = z.infer<typeof codingAgent>;
export const codingComputer = z
  .object({
    device_id: z.string(),
    name: z.string().default(""),
    online: z.boolean().default(false),
    agents: z.array(codingAgent).default([]),
    shared: z.boolean().default(false),
  })
  .loose();
export type CodingComputer = z.infer<typeof codingComputer>;
export const codingAgents = defineMethod("coding.agents", empty, z.object({ devices: z.array(codingComputer).default([]) }).loose());
const agentName = z.string();
const started = z.object({ started: z.boolean().optional(), action: z.string().optional(), approval_id: z.string().optional() }).loose();
export const codingInstall = defineMethod("coding.install", z.object({ device_id: z.string(), agent: agentName }), started);
export const codingLogin = defineMethod("coding.login", z.object({ device_id: z.string(), agent: agentName }), started);

declare module "../registry" {
  interface Methods {
    "devices.pair_start": typeof pairStart;
    "devices.lend.get": typeof lendGet;
    "devices.lend.set": typeof lendSet;
    "devices.revoke": typeof revoke;
    "extension.pair_start": typeof extensionPairStart;
    "mcp.provider.self.status": typeof sharingStatus;
    "coding.agents": typeof codingAgents;
    "coding.install": typeof codingInstall;
    "coding.login": typeof codingLogin;
  }
}
