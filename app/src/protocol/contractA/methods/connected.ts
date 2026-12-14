/**
 * The Connected tile (P03): Accounts and Tools & add-ons. Shapes as a live jarvisd answers them
 * (PLAN P03 build notes): ControlServerConnectors + core/src/ConnectorBroker (connector.*),
 * ControlServerChief (the mail watch), ControlServer (mcp.*, plugins.*, the old connectors.*).
 * Secrets are write-only: no list ever carries one, only `has_token`. Rows are loose: Core adds
 * fields over time.
 *
 * `mutating` (X4) only where a retry would do it twice: adding a tool connection and installing
 * an add-on. Core replays the first answer for a repeated request_id.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const okResult = z.object({ ok: z.boolean().optional() }).loose();

/**
 * A change Core may hold for an OK: the host-security hold or an install ask (an unchecked
 * add-on, a package with a known problem). Both carry the approval's id; an install ask its reason.
 */
const held = {
  ok: z.boolean().optional(),
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
  reason: z.string().optional(),
};

// ------------------------------------------------------------------ Accounts (connector.*)

export const connection = z
  .object({
    id: z.string(),
    provider: z.string().default(""),
    account: z.string().default(""),
    scopes: z.array(z.string()).default([]),
    status: z.string().default(""),
  })
  .loose();
export type Connection = z.infer<typeof connection>;

const grants = z.record(z.string(), z.array(z.string()));
export type Grants = z.infer<typeof grants>;

export const connectorList = defineMethod(
  "connector.list",
  empty,
  z
    .object({
      connections: z.array(connection).default([]),
      grants: grants.default({}),
      scopes: z.array(z.string()).default([]),
      google_oauth_configured: z.boolean().optional(),
    })
    .loose(),
);
const grantResult = z.object({ grants: grants.optional(), ...held }).loose();
export const connectorGrant = defineMethod("connector.grant", z.object({ bot: z.string(), scope: z.string() }), grantResult);
export const connectorUngrant = defineMethod("connector.ungrant", z.object({ bot: z.string(), scope: z.string() }), grantResult);
export const connectorRevoke = defineMethod("connector.revoke", z.object({ id: z.string() }), okResult);
export const githubTokenSet = defineMethod(
  "connector.github.token.set",
  z.object({ token: z.string(), webhook_secret: z.string().optional(), account: z.string().optional() }),
  z.object({ id: z.string().optional(), ...held }).loose(),
);
export const canvasSet = defineMethod(
  "connector.canvas.set",
  z.object({ base_url: z.string(), token: z.string(), account: z.string().optional() }),
  z.object({ ...held }).loose(),
);

export const mailWatch = z
  .object({
    mode: z.string().default("poll"),
    project: z.string().default(""),
    watch_expiry: z.number().default(0),
    last_sync: z.number().default(0),
    error: z.string().default(""),
  })
  .loose();
export type MailWatch = z.infer<typeof mailWatch>;
export const watchStatus = defineMethod("connector.google.watch.status", empty, mailWatch);
export const watchSetup = defineMethod("connector.google.watch.setup", z.object({ project: z.string() }), mailWatch, { timeoutMs: 60_000 });
export const watchStop = defineMethod("connector.google.watch.stop", empty, mailWatch);

// ------------------------------------------------------------------ Tool connections (mcp.*)

export const toolServer = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    transport: z.string().default("http"),
    endpoint: z.string().default(""),
    enabled: z.boolean().default(true),
    builtin: z.boolean().default(false),
    has_token: z.boolean().default(false),
    risk: z.string().default("medium"),
  })
  .loose();
export type ToolServer = z.infer<typeof toolServer>;

export const mcpList = defineMethod("mcp.list", empty, z.object({ servers: z.array(toolServer).default([]) }).loose());
export const mcpAdd = defineMethod(
  "mcp.add",
  z.object({
    name: z.string(),
    transport: z.enum(["stdio", "http"]),
    endpoint: z.string(),
    token: z.string().optional(),
    enabled: z.boolean().optional(),
    risk: z.string().optional(),
  }),
  z.object({ id: z.string().optional(), ...held }).loose(),
  { mutating: true },
);
export const mcpRemove = defineMethod("mcp.remove", z.object({ id: z.string() }), okResult);
export const mcpSetEnabled = defineMethod("mcp.set_enabled", z.object({ id: z.string(), enabled: z.boolean() }), z.object({ ...held }).loose());
export const mcpTest = defineMethod(
  "mcp.test",
  z.object({ id: z.string() }),
  z.object({ ok: z.boolean().default(false), tools_count: z.number().default(0), error: z.string().optional() }).loose(),
  { timeoutMs: 60_000 },
);

export const toolPin = z
  .object({ schema_hash: z.string().optional(), state: z.string().default("approved"), reason: z.string().default("") })
  .loose();
export const pinsList = defineMethod("mcp.pins.list", empty, z.object({ pins: z.record(z.string(), toolPin).default({}) }).loose());
export const pinsApprove = defineMethod("mcp.pins.approve", z.object({ server_id: z.string(), tool: z.string() }), okResult);

export const brainTool = z
  .object({ brain: z.string(), name: z.string(), transport: z.string().default(""), endpoint: z.string().default(""), enabled: z.boolean().default(false) })
  .loose();
export type BrainTool = z.infer<typeof brainTool>;
export const cliList = defineMethod("mcp.cli_list", empty, z.object({ servers: z.array(brainTool).default([]) }).loose());
export const cliSetEnabled = defineMethod(
  "mcp.cli_set_enabled",
  z.object({ brain: z.string(), name: z.string(), enabled: z.boolean() }),
  z.object({ enabled: z.boolean().optional(), ...held }).loose(),
);
export const gatewayStatus = defineMethod("mcp.gateway.status", empty, z.object({ port: z.number().default(0), sessions: z.number().default(0) }).loose());

// ------------------------------------------------------------------ Add-ons (plugins.*)

export const addOn = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    author: z.string().default(""),
    description: z.string().default(""),
    permissions: z.array(z.string()).default([]),
    installed: z.boolean().default(false),
    enabled: z.boolean().default(false),
    verified: z.boolean().default(false),
  })
  .loose();
export type AddOn = z.infer<typeof addOn>;
export const pluginsCatalog = defineMethod("plugins.catalog", empty, z.object({ plugins: z.array(addOn).default([]) }).loose());
export const pluginsInstall = defineMethod(
  "plugins.install",
  z.object({ id: z.string() }),
  z.object({ verified: z.boolean().optional(), permissions: z.array(z.string()).optional(), ...held }).loose(),
  { mutating: true },
);
export const pluginsSetEnabled = defineMethod("plugins.set_enabled", z.object({ id: z.string(), enabled: z.boolean() }), z.object({ ...held }).loose());
export const pluginsRemove = defineMethod("plugins.remove", z.object({ id: z.string() }), okResult);

// ------------------------------------------------------------------ old Google links (connectors.*)

export const oldLink = z.object({ id: z.string(), name: z.string().default(""), service: z.string().default("") }).loose();
export const oldLinksList = defineMethod("connectors.list", empty, z.object({ connectors: z.array(oldLink).default([]) }).loose());
export const oldLinksRemove = defineMethod("connectors.remove", z.object({ service: z.string() }), z.object({ removed: z.number().optional() }).loose());

declare module "../registry" {
  interface Methods {
    "connector.list": typeof connectorList;
    "connector.grant": typeof connectorGrant;
    "connector.ungrant": typeof connectorUngrant;
    "connector.revoke": typeof connectorRevoke;
    "connector.github.token.set": typeof githubTokenSet;
    "connector.canvas.set": typeof canvasSet;
    "connector.google.watch.status": typeof watchStatus;
    "connector.google.watch.setup": typeof watchSetup;
    "connector.google.watch.stop": typeof watchStop;
    "mcp.list": typeof mcpList;
    "mcp.add": typeof mcpAdd;
    "mcp.remove": typeof mcpRemove;
    "mcp.set_enabled": typeof mcpSetEnabled;
    "mcp.test": typeof mcpTest;
    "mcp.pins.list": typeof pinsList;
    "mcp.pins.approve": typeof pinsApprove;
    "mcp.cli_list": typeof cliList;
    "mcp.cli_set_enabled": typeof cliSetEnabled;
    "mcp.gateway.status": typeof gatewayStatus;
    "plugins.catalog": typeof pluginsCatalog;
    "plugins.install": typeof pluginsInstall;
    "plugins.set_enabled": typeof pluginsSetEnabled;
    "plugins.remove": typeof pluginsRemove;
    "connectors.list": typeof oldLinksList;
    "connectors.remove": typeof oldLinksRemove;
  }
}
