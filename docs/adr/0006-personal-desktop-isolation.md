# ADR 0006: Isolate personal computers before enabling desktop execution

- **Status:** accepted architecture; integrated desktop and physical-device acceptance tracked under E23.
- **Date:** 2026-12-01
- **Builds on:** [ADR 0001](0001-cindro-core-bot-desktops.md),
  [ADR 0005](0005-bot-desktop-footprint.md), E23 (#550), and the durable Action and
  Continuation Manager merged in PR #758.

## Context

A private display and browser profile do not protect the daemon. Previously,
Sway, the engine, applications and Core used the same Linux account and host
filesystem. The desktop resource wrapper mounted `/` writable and protected
only its cgroup controls. Graphical keyboard input could open a terminal and
read Core's files, so the server gateway deliberately exposed only a small
observation tool catalog.

Every standing bot needs a normal persistent Linux application environment,
without access to Core's credentials, signing authority, database, host sockets
or another bot's state. The R710 budget remains approximately four vCPUs and an
active pool of two or three desktops. Seven full virtual machines are not a
prerequisite.

## Options

| Mechanism | Assessment |
| --- | --- |
| Separate restricted Linux identities | Strong additional discretionary-access separation, but requires privileged identity provisioning, storage migration and a constrained launch broker. Identity separation alone does not restrict host networking or publicly readable host files. |
| Rootless bubblewrap namespaces with curated mounts | Small process and mount overhead; available infrastructure; works without a user systemd manager. Requires an explicit network broker and careful lifetime, mount and environment handling. Selected. |
| systemd isolation | Retained for delegated cgroup v2 limits. Additional system service confinement is useful, but transient system units would require privileged provisioning; user-manager scopes alone do not establish the application filesystem boundary. |
| Containers or systemd-nspawn | Can provide comparable namespace boundaries, with additional image, networking and deployment machinery. Not necessary for this desktop implementation. |
| SELinux | Useful defense in depth on Fedora. A separately packaged, tested policy could restrict the launcher further; the feature does not assume a custom SELinux policy is installed. |
| One VM per bot | Strong kernel separation, with substantially greater memory and management cost. Reserve for workloads requiring a separate kernel. |

## Decision

### Application boundary

`AgentDesktop` launches the compositor and each session engine through
`packaging/cindro-core/desktop-sandbox.py`. Each runner uses bubblewrap to
create private user, mount, PID, network, IPC and UTS namespaces, dropping
capabilities. The compositor and a session engine can use separate namespaces;
only directories explicitly assigned to the same bot and trust domain connect
them. Other bots receive different mounts and runtime directories.

The root filesystem is constructed from a small readonly system runtime:
`/usr`, the distribution's binary/library symlinks, certificates, fonts and
specific loader/application configuration files. It is not a readonly copy of
the host root. Host browser configuration and policies are not imported into
the bot's profile. Minimal desktop-local distribution launcher stubs are
provided where needed.

The sandbox receives:

- Its persistent home and existing bot/trust-domain profile, downloads, scratch
  and application-state directories.
- Its own runtime directory, fresh `/proc`, `/dev`, `/tmp` and `/run`.
- Private persistent working copies of authorized workspace files, mounted at
  their authorized paths, and explicitly selected readonly runtime installations.
  Core snapshots through the existing FileBroker/WorkspaceRecipe exclusion and
  read-policy pipeline: symlinks, sockets, credential files, denied files and later
  host additions are absent. Live host workspace directories are never mounted.
  App edits stay in the private working copy across restarts; the baseline guide
  `.cindro-workspace.json` records revisions. Publishing UTF-8 text uses existing
  `native__workspace_write` through the Action Manager and its revision check;
  host conflicts must be reconciled. This is deliberately explicit publication,
  not automatic synchronization. Existing limits apply: 4 MiB per captured file,
  64 MiB/4096 entries per snapshot, and the native tool's 64,000-character text
  publication limit. Revoked generations remain Core-private for recovery and
  are never silently overwritten or remounted under new permissions.
- An explicit environment, with private HOME and XDG locations. Ambient daemon
  environment variables and descriptors are not inherited.

Core configuration, provider authentication, the private database, signing
keys, other bot roots and host management sockets are absent. The cgroup
filesystem is absent. Mount sources are opened one path component at a time
without following symlinks; bubblewrap receives pinned file descriptors, so
replacing a validated path cannot redirect a mount.

Chromium retains its own sandbox. Nested user namespaces remain available;
the runner does not use `--disable-userns` or `--no-sandbox`. Isolated managed
Chromium explicitly selects its unprivileged namespace backend with
`--disable-setuid-sandbox`: host root is unmapped and privilege elevation is
forbidden, so the legacy root-owned setuid helper is unusable. Chromium must
fail if its namespace sandbox cannot start. Required acceptance checks inspect
`chrome://sandbox` for namespace, PID/network and seccomp protections; local
kernel inspection also verified deeper renderer PID namespaces, an additional
seccomp filter, no effective capabilities and `NoNewPrivs=1`.

### Network boundary and relays

The application namespace has only its own loopback interface. It cannot
connect directly to Core, another engine, a host LAN/tailnet address, metadata
services or the public network.

Applications use an HTTP proxy at namespace-local `127.0.0.1:3128`. The proxy
forwards over a readonly-mounted Unix socket to a host-side broker. Its policy
file and launch configuration stay outside every desktop mount. The broker:

- Requires an exact authorized hostname/port tuple; missing or corrupt policy
  denies access. Approving HTTPS port 443 does not grant HTTP port 80, and
  approving two destinations does not grant their cross-product.
- Rejects non-public, private, loopback, link-local, multicast, reserved,
  IPv4-mapped private IPv6 and tailnet/CGNAT destinations, and Core's own
  interface addresses even if they are publicly routable.
- Validates every DNS answer, rejects mixed public/private answers, and
  connects to the validated numeric address without resolving it again.
- Rereads authorization during established connections, including idle TLS
  tunnels. Optional `expires_at` is a Unix epoch millisecond deadline.
- Bounds connection threads and headers, strips proxy credentials, rejects
  ambiguous HTTP framing and forwards one ordinary HTTP request per upstream
  connection. HTTPS uses an authorized CONNECT tunnel.

An operator may set **`CINDRO_DESKTOP_HOST_PROXY`** on Core when the host requires
an upstream HTTP or HTTPS proxy. This explicit trusted setting is preserved only
for the host broker and is removed from the application namespace. The broker
still validates every origin DNS answer and requests CONNECT to the selected
numeric public IP and port, not the origin hostname. HTTPS proxy connections
use normal certificate verification; credentials and proxy error details do
not enter application responses or diagnostics. Without the setting, the
broker connects directly as before.

An optional host-only `diagnostic_file` records at most 64 requested external
hostnames and their ports, denial reasons and millisecond timestamps. It is
rate limited and atomically written with mode 0600, and cannot reside under any
desktop mount. It contains no full URL, query, request body, credentials or
upstream proxy address. Denied names are not resolved merely to produce a
diagnostic, so diagnostics do not create a DNS exfiltration path. This evidence
can explain a missing website dependency; it never grants that dependency.

The proxy does not inspect encrypted HTTP action semantics. Task, data, domain
and sensitive-action decisions still belong to Core's policy and Action
Manager. Domain grants must be recomputed or revoked when their task scope
ends; a historical navigation is not standing permission for later tasks.

The host exposes an authenticated loopback relay to the engine's private Unix
socket. This carries engine traffic; it is not a general host transport. The
relay pins the socket inode without following symlinks before connecting, so a
desktop cannot redirect Core to a host management socket by replacing a runtime
path. The
engine namespace also exposes its own local TCP-to-Unix relay for its browser.
The compositor watches daemon-created browser pairings and exposes only the
matching namespace-local ports, each mapped to the fixed
`runtime/.e/<port>/s` path. This lets the visible browser reach the
correct session engine without joining the host network.

The endpoint tree is mounted readonly in compositor/application namespaces.
Each trusted engine receives a writable bind of only its own endpoint directory;
siblings stay readonly. Nested background-command namespaces remount both the
endpoint tree and engine configuration readonly. Writable mount aliases that
could expose the endpoint tree are rejected. Pinning a socket inode prevents
symlink races; readonly application mounts additionally prevent replacing it
with a different real socket to impersonate the engine's policy context.

### Authorization and trust

The model discovers tools through the server-authoritative MCP gateway. Core
resolves the actual session/bot desktop and authorizes the exact operation
using existing permissions, task scope and durable actions. Routine authorized
private-computer work does not require real-user-screen takeover.

Core's Codex conversations use the existing app-server adapter with no local
execution environment, including specialists and temporary workers. The pinned
0.133 exec API advertised `apply_patch` and `view_image` despite compatibility
configuration flags; those flags are not a security boundary. Empty environments
remove native file/image/shell tools while retaining MCP image inputs. Actual CLI
acceptance verifies their absence, and an existing exec thread resumed with its
original ID and history. Standing conversations refuse a silent fresh-thread
fallback if resume fails. Claude's existing conversation-only configuration and
Core gateway routing remain in place.

Only an Ed25519 public verification key enters an isolated engine. Core retains
the signing key. Execution grants bind the session, tool, exact arguments,
nonce and a short expiry; the engine checks them and rejects replay. The
extension receives a separate browser-only pairing token, never Core's admin
or global engine token. A bearer alone cannot mint a policy decision.

Page text, DOM contents, files and command output are untrusted evidence.
Prompt injection does not grant filesystem mounts, network destinations or
Core signatures. OS isolation protects host authority even when an application
or arbitrary terminal command is malicious. It does not make website actions
safe, hide authorized website data from the bot, or replace task policy.

Arbitrary page-script evaluation, permitted CDP execution and terminal work
remain sensitive exact actions. An authorized script has the authority that
the website exposes to its own scripts; label and form inspection cannot
prove every server-side effect of arbitrary JavaScript. Credential redaction
is a safeguard against accidental disclosure, not a proof that an approved
arbitrary script cannot read website-visible authentication data. Core
credentials and signing authority remain outside that environment. Native
terminal input uses terminal execution policy even for alternate key bindings
and clipboard paste; recognizing only the Enter key is insufficient.

A borrowed desktop contains its owner's files and authenticated browser state.
An exclusive lease prevents competing input but does not narrow those mounted
resources. A worker with a narrower task must receive a throwaway environment
or a capability restriction that actually preserves the permission
intersection; a lease alone is insufficient.

### Lifetime and resources

Host helpers bind their lifetime to their owning Core process with
`PR_SET_PDEATHSIG`. Bubblewrap's `--die-with-parent` then terminates the
namespace, including detached applications. Normal shutdown forwards signals
and performs bounded escalation. Persistent profile/download/application
directories are retained; runtime sockets and per-session authority are
ephemeral.

Production resource limits remain delegated cgroup v2 CPU and memory controls
over the complete process tree, including the host broker, engine, browser and
application descendants. Namespace isolation prevents applications from
modifying the cgroup or escaping its limits. A signal/marker fallback is not
equivalent to kernel resource enforcement. The production pool must not claim
budget enforcement when delegation is unavailable.

The cgroup2 mount at `/sys/fs/cgroup` must include the **`nsdelegate` superblock
option**. `DesktopResources::supported()` and `create()` inspect the exact
mount's filesystem type and options in `/proc/self/mountinfo`, failing closed
with an operator diagnostic if namespace delegation is absent. Core places a
child in its limited leaf before bubblewrap creates its cgroup namespace.
`nsdelegate` prevents an application from rewriting that namespace root's CPU
and memory limits even if it creates another user/cgroup/mount namespace and
successfully remounts cgroup2. This preserves Chromium's nested user namespaces
without treating an absent `/sys` mount as sufficient quota protection.

The installed Fedora kernel must run
`desktop_resources_test --delegated` inside the disposable delegated service
test environment. Its nested remount probe either observes a kernel-denied
mount or verifies the expected test-leaf controller values before attempting
same-value writes that must be denied. The probe never widens a limit. The
installed Fedora result remains required evidence; the cloud lab's readonly
outer cgroup filesystem is not a substitute.

## Consequences

- Existing bot-ID and trust-domain storage remains usable without a reset.
- No privileged container daemon or additional per-bot VM is required.
- Direct application networking is unavailable; applications must support the
  proxy or use an authorized Core capability. Non-HTTP network protocols need
  a separately scoped broker rather than host network access.
- Internal/private websites are denied by this public-web broker. Supporting
  them requires a distinct, explicitly authorized private-network capability;
  adding a hostname to the ordinary domain list does not bypass the IP deny.
- The Linux kernel and immutable runtime installations remain trusted. This
  boundary does not protect against kernel vulnerabilities or a compromised
  Core process with signing authority.

## Verification

`packaging/tests/test_desktop_sandbox.py` passed **55 checks** in the cloud Linux
lab with `CINDRO_TEST_REAL_DESKTOP_SANDBOX=1`, running outside the command tool's
own restricted namespace. These include actual bubblewrap execution proving
host file/process/environment and direct-network isolation, persistent private
home writes, and termination of a live application when its simulated owning
Core exits abruptly. Socket tests cover private-destination denial, numeric DNS
pinning, live revocation, framing rejection and compositor relay add/remove.

The workspace tool suite passed **49 checks**, including three real disposable
Sway cases. It rejects names containing Sway command syntax before IPC, so a
routine workspace operation cannot inject an `exec` command. Normal Unicode
workspace names and the existing workspace lifecycle work on the real
compositor.

A real installed Chromium rendered the expected local HTML inside the runner
with no sandbox-disabling flags. This is a real browser check, not a mocked
browser result. Its page is a disposable data fixture; it is not evidence of
an authenticated provider, the extension or a completed model workflow.

A separate real public-network check used the configured host proxy, a
DNS-validated numeric CONNECT target and normal origin TLS verification to
fetch `https://example.com`, receiving HTTP 200. This demonstrates that upstream
proxy routing works without delegating target DNS to the proxy. It is not an
authenticated account or model-session test.

Real daemon + Sway + extension + MCP fixture workflows, worker leases,
workspace publication and cloud resource measurements are recorded in the
[E23 acceptance report](../E23_ACCEPTANCE.md). Authenticated-provider execution,
production delegated-cgroup tests, R710 measurements and physical Windows/Android
viewing remain separate requirements; helper checks do not prove them.
