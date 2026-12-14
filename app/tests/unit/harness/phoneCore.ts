/**
 * A Core for the Phone calls flow tests (P09), shaped like a live jarvisd's answers (PLAN P09
 * build notes): calling half set up (no Mistral key yet), two bot lines, no Twilio number yet,
 * one verified number, the seven phone permissions, screening over the phone line, texts off and
 * three voices. `phone.http` answers only the phone server paths the app may use.
 */
import { FakeCore } from "../../../src/protocol/link/FakeLink";
import { connectedCore, type Obj } from "./connectedCore";

export const STEP_IDS = ["mistral", "node", "server", "env", "reachable", "bots"] as const;

/** Core's own words, which name places and shell lines: the app never shows them. */
const CORE_FIX: Record<string, string> = {
  mistral: "Add a Mistral API key in Settings › API keys.",
  node: "Install Node.js 20 or newer.",
  server: "Run: cd phone/server && npm ci && npm run build",
  env: "Press Set up calling.",
  reachable: "Press Set up calling: Cindro starts the phone server itself.",
  bots: "Waits for the phone server; bots connect on their own.",
};

export const setupState = (ok: readonly string[]): Obj => ({
  ready: STEP_IDS.every((id) => ok.includes(id)),
  configured: ok.includes("env"),
  steps: STEP_IDS.map((id) => ({ id, label: `Core label ${id}`, ok: ok.includes(id), fix: ok.includes(id) ? "" : CORE_FIX[id] })),
  bots: [],
  user_extension: "100",
  server_port: 8801,
  managed: true,
});

export const LINES = [
  { bot_id: "exec", name: "Cindro", extension: "101", enabled: true, online: true },
  { bot_id: "scout", name: "Scout", extension: "2000", enabled: true, online: false },
];
export const CALL_SETTINGS = { answer_calls: true, user_extension: "100", bots: LINES, voice: "", configured: true };

export const CONFIG = {
  configured: true,
  server_port: 8801,
  server_url: "http://127.0.0.1:8801",
  has_admin_token: true,
  has_device_token: true,
  has_agent_token: true,
  twilio: { has_account_sid: false, has_auth_token: false, from_number: "", public_base_url: "", inbound_extension: "101", screening_extension: "", configured: false },
};

export const CALLER_IDS = { caller_ids: [{ phone_number: "+15551234567", friendly_name: "Sam's cell", sid: "PN0123456789abcdef" }] };

const tri = (value: string, def: string) => ({
  value,
  default: def,
  choices: ["allow", "ask", "deny"],
  choiceLabels: [
    { value: "allow", label: "Allow" },
    { value: "ask", label: "Ask" },
    { value: "deny", label: "Deny" },
  ],
});
export const POLICY = {
  version: 1,
  capabilities: [
    {
      id: "answer_calls",
      label: "Answer calls",
      value: "screen_unknown",
      default: "screen_unknown",
      enforcement: "config",
      note: "",
      choices: ["allowed_only", "screen_unknown"],
      choiceLabels: [
        { value: "allowed_only", label: "Allowed callers only" },
        { value: "screen_unknown", label: "Screen unknown callers" },
      ],
    },
    { id: "send_sms", label: "Send SMS", enforcement: "hard", note: "", ...tri("ask", "ask") },
    { id: "outbound_calls", label: "Outbound calls", enforcement: "hard", note: "", ...tri("allow", "allow") },
    { id: "spend_money", label: "Spend money", enforcement: "hard", note: "", ...tri("ask", "ask") },
    { id: "access_memory", label: "Access memory", enforcement: "hard", note: "", ...tri("allow", "allow") },
    { id: "computer_use_on_call", label: "Computer use on call", enforcement: "soft", note: "", ...tri("deny", "deny") },
    { id: "access_files", label: "Access files", enforcement: "soft", note: "", ...tri("ask", "ask") },
  ],
};

export const VOICES = { voices: [{ id: "piper:amy", name: "Amy" }, { id: "piper:ryan", name: "Ryan" }, { id: "mistral:nova", name: "Nova" }] };

/** The phone server's answers, by method and path. */
export function phoneServer(): (p: Obj) => Obj {
  const screening = { enabled: true, configured: true, inbound_extension: "101", screening_extension: "101", transport: "twilio", agents: [] };
  const sms = { enabled: false, configured: true, extension: "101", agents: [] };
  const voice: Record<string, Obj> = { "101": { voiceId: "piper:amy", speed: 1, name: "Cindro" }, "2000": { voiceId: null, speed: null, name: "Scout" } };
  return (p) => {
    const method = String(p.method);
    const path = String(p.path);
    const body = (p.body ?? {}) as Obj;
    if (path === "/api/screening") return { status: 200, data: method === "POST" ? Object.assign(screening, body) : screening };
    if (path === "/api/sms-agent") return { status: 200, data: method === "POST" ? Object.assign(sms, body) : sms };
    if (path === "/api/voices" && method === "GET") return { status: 200, data: VOICES };
    const ext = /^\/api\/extensions\/(\d+)\/voice$/.exec(path)?.[1];
    if (ext) {
      const v = voice[ext] ?? { voiceId: null, speed: null, name: null };
      if (method === "PUT") Object.assign(v, body);
      voice[ext] = v;
      return { status: 200, data: { extension: ext, ...v } };
    }
    return { status: 404, data: { error: "not_found" } };
  };
}

export function phoneCore(): FakeCore {
  const c = connectedCore();
  let setup = setupState(["node", "server"]);
  c.handle("phone.setup", (p) => {
    if (p.action === "apply") setup = setupState(["mistral", "node", "server", "env", "reachable", "bots"]);
    return p.action === "apply" ? { ...setup, restarted: true, note: "Phone server restarted with /home/sam/.config/jarvis/phone.env" } : setup;
  });
  c.handle("settings.set", () => {
    setup = setupState(["mistral", "node", "server"]);
    return { ok: true };
  });
  c.handle("phone.calls.settings", (p) => ({ ...CALL_SETTINGS, ...(p.action === "set" && typeof p.answer_calls === "boolean" ? { answer_calls: p.answer_calls } : {}) }));
  c.handle("phone.config", (p) => {
    if (p.action === "test") return { reachable: true, http_status: 200, auth_failed: false, twilio_configured: false };
    if (p.action === "set") return { ok: true, restarted: true, note: "Saved to /home/sam/.config/jarvis/phone.env" };
    return CONFIG;
  });
  c.handle("phone.twilio_caller_ids_list", () => CALLER_IDS);
  c.handle("phone.twilio_verify_start", (p) => ({ ok: true, phone_number: p.phone_number, validation_code: "482913", call_sid: "CA0011", allowlisted: true, note: "Twilio is calling" }));
  c.handle("phone.twilio_verify_status", (p) => ({ phone_number: p.phone_number, verified: true, caller_ids: [] }));
  c.handle("phone.policy.list", () => POLICY);
  c.handle("phone.policy.set", () => POLICY);
  c.handle("phone.policy.reset", () => POLICY);
  c.handle("phone.http", phoneServer());
  return c;
}
