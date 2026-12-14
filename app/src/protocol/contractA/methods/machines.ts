/**
 * Remote machines and their Virtual machines (P05). Core proxies outpost.* to outpost-mcp
 * (:8798) and runs proxmox.* through a paired machine's exec; shapes as daemon ControlServer
 * outpost/proxmox handlers answer them (PLAN P05 build notes).
 *
 * outpost-mcp's own refusals come back as a *result* (`{error: "Unauthorized", message}`), so every
 * result here is loose and keeps `error`; services/machines.ts turns those into errors. Only a
 * dead outpost-mcp is an RPC error (`outpost_unreachable`). Core sends no event for any of this.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
/** outpost-mcp's refusal inside a result: a code (or a message) and maybe its words. */
const refused = { error: z.union([z.string(), z.looseObject({})]).optional(), message: z.string().optional() };
const machineOnly = z.object({ machine: z.string() });

export const remoteMachine = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    os: z.string().default(""),
    status: z.string().default("offline"),
    last_seen: z.number().optional(),
    caps: z.array(z.string()).default([]),
  })
  .loose();
export type RemoteMachine = z.infer<typeof remoteMachine>;

export const outpostList = defineMethod("outpost.list", empty, z.object({ machines: z.array(remoteMachine).optional(), ...refused }).loose());
export const outpostPairStart = defineMethod(
  "outpost.pair_start",
  z.object({ name: z.string().optional(), os_hint: z.string().optional() }),
  z
    .object({
      pairing_code: z.string().optional(),
      bootstrap_id: z.string().optional(),
      expires_at: z.number().optional(),
      install_cmd_linux: z.string().optional(),
      install_cmd_windows: z.string().optional(),
      ...refused,
    })
    .loose(),
  { mutating: true },
);
export const outpostPairStatus = defineMethod(
  "outpost.pair_status",
  z.object({ bootstrap_id: z.string() }),
  z.object({ status: z.string().default("unknown"), machine_id: z.string().optional(), ...refused }).loose(),
);
export const outpostExec = defineMethod(
  "outpost.exec",
  z.object({ machine: z.string(), cmd: z.string(), timeout: z.number().optional() }),
  z.object({ ok: z.boolean().optional(), exit_code: z.number().optional(), output: z.string().default(""), ...refused }).loose(),
  // outpost-mcp stops a command after `timeout` s (30 when none is sent) and Core waits
  // clamp(timeout + 10, 60, 600) s; the app sends 590 (services/machines.ts) and waits 620 s.
  { timeoutMs: 620_000 },
);
export const outpostScreenshot = defineMethod(
  "outpost.screenshot",
  machineOnly,
  z.object({ ok: z.boolean().optional(), image_base64: z.string().default(""), width: z.number().optional(), height: z.number().optional(), ...refused }).loose(),
);
export const outpostRevoke = defineMethod("outpost.revoke", machineOnly, z.object({ ok: z.boolean().optional(), revoked: z.boolean().optional(), ...refused }).loose(), { mutating: true });

export const vm = z
  .object({
    vmid: z.number(),
    name: z.string().default(""),
    status: z.string().default(""),
    cpu_pct: z.number().optional(),
    mem_pct: z.number().optional(),
    blocklisted: z.boolean().default(false),
    pending_restart: z.boolean().default(false),
  })
  .loose();
export type Vm = z.infer<typeof vm>;
export const proxmoxStatus = defineMethod("proxmox.status", machineOnly, z.object({ vms: z.array(vm).default([]), ...refused }).loose());
const ok = z.object({ ok: z.boolean().optional(), ...refused }).loose();
// Each change is marked mutating, so a resend after a reconnect carries the same request_id (X4).
export const proxmoxRestart = defineMethod("proxmox.restart_vm", z.object({ machine: z.string(), vmid: z.number() }), ok, { mutating: true });
export const proxmoxBlocklist = defineMethod("proxmox.set_blocklist", z.object({ machine: z.string(), vmids: z.array(z.number()) }), ok, { mutating: true });
export const proxmoxDirective = defineMethod("proxmox.send_directive", z.object({ machine: z.string(), text: z.string() }), ok, { mutating: true });

export const vmQuestion = z.object({ qid: z.string(), vmid: z.number().optional(), question: z.string().default(""), options: z.array(z.string()).default([]) }).loose();
export type VmQuestion = z.infer<typeof vmQuestion>;
export const proxmoxQuestions = defineMethod("proxmox.questions", machineOnly, z.object({ questions: z.array(vmQuestion).default([]), ...refused }).loose());
export const proxmoxAnswer = defineMethod("proxmox.answer", z.object({ machine: z.string(), qid: z.string(), answer: z.string() }), ok, { mutating: true });

export const proxmoxScout = defineMethod("proxmox.scout", z.object({ machine: z.string(), vmids: z.array(z.number()).optional() }), ok, { mutating: true });
/** One VM looked over (proxmox-mcp scout_runner): `summary` when it could, else `error`. */
export const scoutResult = z
  .object({ vmid: z.number().optional(), name: z.string().default(""), ok: z.boolean().default(false), summary: z.string().default(""), error: z.string().default("") })
  .loose();
export type ScoutResult = z.infer<typeof scoutResult>;
/** scout_status.json as Core reads it raw: `started_at` (the machine's clock) tells one run from the last. */
export const scoutState = z
  .object({
    state: z.string().default("idle"),
    started_at: z.number().nullable().optional(),
    total: z.number().optional(),
    done: z.number().optional(),
    current_name: z.string().nullable().optional(),
    results: z.array(scoutResult).default([]),
  })
  .loose();
export type ScoutState = z.infer<typeof scoutState>;
export const proxmoxScoutStatus = defineMethod("proxmox.scout_status", machineOnly, z.object({ scout: scoutState.default({ state: "idle", results: [] }), ...refused }).loose());

export const pingedRule = z
  .object({ id: z.string(), name: z.string().default(""), action: z.string().default(""), enabled: z.boolean().default(true), trigger: z.looseObject({}).optional() })
  .loose();
export type PingedRule = z.infer<typeof pingedRule>;
export const proxmoxPingedList = defineMethod("proxmox.pinged_list", machineOnly, z.object({ rules: z.array(pingedRule).default([]), ...refused }).loose());
export const proxmoxPingedAdd = defineMethod(
  "proxmox.pinged_add",
  z.object({ machine: z.string(), name: z.string(), action: z.string(), vmid: z.number().optional(), condition: z.string().optional(), time: z.string().optional() }),
  ok,
  { mutating: true },
);
export const proxmoxPingedRemove = defineMethod("proxmox.pinged_remove", z.object({ machine: z.string(), rule_id: z.string() }), ok, { mutating: true });

declare module "../registry" {
  interface Methods {
    "outpost.list": typeof outpostList;
    "outpost.pair_start": typeof outpostPairStart;
    "outpost.pair_status": typeof outpostPairStatus;
    "outpost.exec": typeof outpostExec;
    "outpost.screenshot": typeof outpostScreenshot;
    "outpost.revoke": typeof outpostRevoke;
    "proxmox.status": typeof proxmoxStatus;
    "proxmox.restart_vm": typeof proxmoxRestart;
    "proxmox.set_blocklist": typeof proxmoxBlocklist;
    "proxmox.send_directive": typeof proxmoxDirective;
    "proxmox.questions": typeof proxmoxQuestions;
    "proxmox.answer": typeof proxmoxAnswer;
    "proxmox.scout": typeof proxmoxScout;
    "proxmox.scout_status": typeof proxmoxScoutStatus;
    "proxmox.pinged_list": typeof proxmoxPingedList;
    "proxmox.pinged_add": typeof proxmoxPingedAdd;
    "proxmox.pinged_remove": typeof proxmoxPingedRemove;
  }
}
