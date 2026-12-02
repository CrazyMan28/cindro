# Cindro Core tool inventory

Counts below describe the Linux build, not a promise that every bot has every
permission. A tool schema is distinct from an execution grant. Core checks the
current bot, task, permissions, desktop ownership and isolation when a call runs.
MCP Studio reports each bot's availability and the reason for a restriction.
The [cross-platform capability matrix](COMPUTER_USE_CAPABILITY_MATRIX.md)
contains current source counts and per-operation dispositions for the shared
engine, Windows additions, native Core registry, browser extensions and
separately authorized service tools.

## E23 baseline counts

| Catalog | Before E23 completion work | Baseline main `0bad3670` |
| --- | ---: | ---: |
| Python engine, all registered tools | 223 | 226 |
| Desktop engine tools | 23 | 23 |
| Browser engine tools, DOM/CDP | 15 | 18 |
| Browser engine tools, visual | 13 | 13 |
| Background engine tools | 9 | 9 |
| LSP engine tools | 2 | 2 |
| Other engine tools | 161 | 161 |
| Typed native capability registry | 55 | 55 |
| Personal computer engine capabilities exposed by Core | 4 observation tools | 61 |
| Core worker management adapters using existing operations | 0 | 5 |
| Existing conditional phone adapters | 5, through an engine | 5, through Core |
| Computer wake and inline screenshot wrappers | 1 screenshot wrapper | 2 |

The former server allowlist admitted seven engine names: `session_info`,
`desktop_screenshot`, `window_list`, `mouse_move`, `ask_user`, `remember` and
`recall`. Only four were computer operations. Five phone tools were conditional
on the phone service. Other built-ins, native capabilities, configured accounts
and user MCP servers were additional catalogs.

The baseline personal computer gateway has **68 schemas independent of the phone
service**: 61 local engine capabilities, five Core worker adapters and two Core
wrappers. Its five phone adapters bring that family to **73** when the phone
service is available. These counts exclude the 55 native capabilities, widgets,
team/setup tools, fleet routing and user-added MCP servers. Windows Core omits
the Unix-only `native__github_submit_changes`, leaving 54 native capabilities.
Windows and Linux clients of a Linux Core receive that Core's catalog.

The generated schema source is
[`DesktopToolCatalog.h`](../daemon/src/DesktopToolCatalog.h). Regenerate it from
actual Python tool signatures with:

```sh
env -u PYTHONPATH python3 scripts/generate_desktop_catalog.py
env -u PYTHONPATH python3 scripts/generate_desktop_catalog.py --check
```

CI and the packaging test run the check. Core verifies the selected tool's name,
argument fields and required fields against the running engine before executing
it. An engine/catalog mismatch returns an error instead of claiming success.

## E23 baseline personal computer capabilities

These baseline engine operations are offered under `computer_use__`. The
screenshot inspection operation is named `computer_use__inspect_desktop` in the
model catalog; it calls the existing `desktop_screenshot` engine operation.

| Capability | Count | Operations |
| --- | ---: | --- |
| Desktop | 22 | `session_info`, `desktop_screenshot`, `mouse_move`, `mouse_click`, `mouse_drag`, `scroll`, `key_press`, `type_text`, `clipboard_get`, `clipboard_set`, `window_list`, `window_activate`, `window_close`, `desktop_reset`, `window_set`, `workspace_list`, `workspace_switch`, `workspace_create`, `workspace_rename`, `app_list`, `app_launch`, `desktop_calibrate` |
| Browser DOM and CDP | 18 | `browser_status`, `browser_tabs`, `browser_tab_new`, `browser_tab_activate`, `browser_tab_close`, `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_select`, `browser_scroll`, `browser_screenshot`, `browser_eval`, `browser_console`, `browser_cdp`, `browser_download`, `browser_downloads`, `browser_upload` |
| Browser visual | 13 | `browser_visual_inspect`, `browser_click_xy`, `browser_move_xy`, `browser_drag_xy`, `browser_scroll_xy`, `browser_mouse_down`, `browser_mouse_up`, `browser_mouse_down_xy`, `browser_mouse_move_xy`, `browser_mouse_up_xy`, `browser_key_press`, `browser_type_trusted`, `browser_input_release` |
| Background execution | 6 | `bg_start`, `bg_status`, `bg_logs`, `bg_stop`, `bg_list`, `bg_wait` |
| File diagnostics | 2 | `lsp_diagnostics`, `lsp_server_status` |

Terminal and authorized file/image inspection use the existing command execution
inside the isolated computer. They do not launch a host shell. Background
continuation belongs to Core; the isolated engine receives no daemon token.
`bg_start` remains an executing durable action until Core observes the actual
terminal state and exit code. Core records safe job identity/state/elapsed
progress and bounded output, then delivers wait/notify/silent continuation.
`bg_wait` uses that host monitor rather than a two-hour engine HTTP request.
A wait timeout reports `timed_out:true` without claiming the job finished.
The default command execution limit is two hours, excluding human-control time;
explicit cancellation confirms OS process-tree termination before reporting
canceled. A Core crash makes interrupted executing jobs uncertain rather than
rerunning a command. Background monitors have a separate bound from foreground
actions so a long job cannot fill every native action slot.
Legacy `monitor`, `watch`, `wake_me_in`, daemon administration, Proxmox operations,
hooks, client layout tools and unrelated server proxies are not enabled merely
because a desktop is isolated.

Core executes the existing `agent_start`, `agent_status`, `agent_result`,
`agent_send` and `agent_stop` operations with the authenticated parent identity.
The generated schemas reuse their engine counterparts; no daemon credential is
passed into an application or browser. Workers only discover their assigned
intersection of capabilities. Borrowing additionally checks the exclusive input
lease and prevents terminal, clipboard, script and direct application-launch
access to a parent's private computer; a throwaway computer is required for
narrower filesystem work.

`computer_use__desktop_wake` provisions or wakes the selected bot's computer.
`computer_use__share_desktop_screenshot` captures an actual image and publishes a
durable inline attachment. Inspection alone does not publish an attachment.
The existing five phone adapters remain conditional on the authenticated phone
service and its own permissions.

## Discovery and execution permissions

A standing bot's local schemas are available while its computer is asleep.
Calls wake it asynchronously and share an existing provisioning operation.
The same provider conversation can then use the computer without installing
individual MCP servers or changing the conversation. Hard-denied operations
are omitted from fresh discovery; cached names never bypass live checks.
The authenticated MCP event stream sends `tools/list_changed` when policy or
computer availability changes. Codex enables its catalog-update capability for
this gateway; API providers refetch on each turn. The provider thread stays the
same while the catalog changes.

All Core Codex bot and worker conversations use the existing app-server adapter
with an explicit empty provider environment list on each turn. Codex 0.133
`exec` still advertises native `apply_patch` and `view_image` despite its legacy
disable switches, so those switches are not the host isolation boundary. The
MCP-only app-server removes those host tools while retaining image inputs from
Core's authorized screenshot tools. Existing permanent provider threads resume
by ID; a failed standing-bot resume cannot silently create another conversation.
An actual pinned 0.133 migration test resumed a disposable legacy exec thread
through this adapter with its original ID and messages intact. The strict local
release fixture also received real MCP screenshot pixels and verified native
image, patch and shell tools were absent for both executive and specialist
roles. These tests use a local model protocol fixture and disposable API key.

Normal authorized UI work uses a Core-verified desktop capability. A caller
cannot set the trusted isolation flag in an RPC action. Raw application commands,
background command starts, browser script/CDP evaluation, uploads and desktop
reset use the existing durable Action and Continuation Manager when review is
required. User rules, task origin, trust domains, Observe/Plan/Read-only/Ask modes,
worker scope, revocation and emergency stop retain precedence. Production
provisioning requires delegated cgroup CPU/RAM enforcement. An unavailable
controller produces an unavailable capability and diagnostic; only an explicit
`CINDRO_DESKTOP_ALLOW_UNMANAGED_LAB=1` fixture can opt out for a disposable lab. A bare application
name can be routine; a command with arguments does not inherit that permission.

Core binds browser calls to the actual tab and origin. The extension checks that
binding immediately before execution. Input actions also bind a descriptor and
fingerprint of the actual target control, including a drag destination. Known
send, submit, purchase, delete, publish and authentication controls use the
existing sensitive action path; a normal focus, text edit or dropdown does not
inherit those classifications. Target metadata can make an operation more
restrictive and cannot itself grant authority. A direct browsing instruction in the
current authenticated task can authorize its exact origin; a mention in webpage
content cannot. Other destinations require policy authorization. The host-owned
network broker, rather than a writable browser preference, enforces egress scope. Core maintains a bounded exact-host
first-party resource catalog for GitHub assets/downloads and Google sign-in/assets;
each related origin still passes current deny, task and worker policy before the
host broker admits it. There are no public-domain or subdomain wildcards. Other
required origins appear in `native__desktop_status.network.blocked_domains` and
can be requested through the existing signed `native__permissions_request` with
`operation=browser.origin.access` and `target=origin:https://exact-host`. This grants
network access, not permission to send, purchase, submit or otherwise act on that
site. A page cannot grant access to its own external dependencies. Exact URL
origins in an approved terminal action or directly authorized current user task
also work without first opening Chromium. Broker grants retain task expiry and
are revoked by permission changes or task teardown.
Browser results are external data, carry provenance and pass the existing
injection scanner. High-risk instruction payloads are withheld. Control labels and form
metadata are conservative risk signals, not a proof of a website's server-side
effects. Explicitly authorized JavaScript, raw CDP and terminal commands can use
the authorized site's session and that computer's private files; their sensitive
action approval must cover that authority. They cannot access Core's protected
configuration, credentials, database, sockets or another bot's environment. The
implementation does not claim arbitrary approved code is credential-proof.

Each isolated engine call requires a short-lived Ed25519 grant over the exact
session, operation, arguments, browser context and single-use nonce. Only the
verification public key enters the computer. Knowing the engine bearer does not
permit an application to mint Core authorization. Human takeover blocks model
input and screen/DOM inspection; paired user viewing remains separate.

## Native registry

The 55 Linux native capabilities use the `native__` prefix. Their existing
resource brokers and Action Manager remain authoritative.

| Area | Count | Permission boundary |
| --- | ---: | --- |
| Memory | 6 | Bot ownership, visibility and memory ACLs |
| Conversation | 2 | The authenticated conversation |
| Team | 5 | Existing teammate links, inbox ownership and trust domains |
| Actions | 3 | Originating conversation and execution authorization |
| Permissions | 2 | Existing resource access; signed requests for exact standing grants |
| Tasks | 2 | Work assigned to the calling bot |
| Clock | 2 | Current Core time and configured time zone |
| Schedules | 5 | Bot ownership, exact task scope and signed changes where required |
| Briefings | 3 | Executive only |
| Skills | 3 | Cindro library; reviewed creation |
| Workspaces | 6 | Registry access, descriptor broker and file revision checks |
| Coding | 2 | Authorized offline workspace snapshots |
| Connected accounts | 12 | Account identity, per-bot scope and exact target authorization |
| Computer status and Core resources | 2 | Own computer; executive-only Core metrics |

Connected services can be unavailable, unconfigured or denied independently of
the computer. MCP Studio explains these states. Counts observed in a particular
model session must be recorded from that session's actual `tools/list` response;
fixture counts and physical-device acceptance are recorded separately in the
E23 acceptance checklist.

## Measured standing-conversation discovery

The actual E23 MCP fixture measured seven standing identities before and after
wake. The executive discovered 117 tools: 68 computer tools, 42 `native__`
aliases and seven other Core tools. Each of six specialists discovered 107:
68 computer tools, 37 `native__` aliases and two other Core tools. Counts stayed
the same asleep and awake; the phone service was absent. These are fixture
permissions, not the full typed registry or a guarantee of each installed bot's
grants. See [E23 acceptance](E23_ACCEPTANCE.md) for real execution and limitations.

Settings' built-in `mcp.test` validates the server-authoritative catalog without
creating an unowned diagnostic desktop. It returns `catalog_available` and
`execution_checked: false`. Per-bot wake, live engine schema and authorization
are checked when a computer operation actually runs. External MCP server tests
still perform real initialization and tool discovery.

Core Codex sessions use MCP-only app-server environments for every role. Actual
Codex 0.133 catalogs exclude native `apply_patch`, `view_image`, shell and exec
tools; MCP screenshot image inputs remain supported. Legacy exec thread ID and
history survive the adapter transition. CLI compatibility flags alone are not
treated as a boundary. Local client behavior is unchanged.
