"""Prototype scenario `fleet` — MCP tools & VM enrollment (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="fleet",
    title="MCP tools & VM enrollment",
    dirs=('017', '018'),
    blurb="A tampered MCP package is refused; a clean one is pinned and sandboxed; one asking for write access waits for you; a schema change quarantines it. A VM discovered in Proxmox is enrolled only after you approve, with read-only tools.",
    steps=[
        step("Register an MCP server whose hash doesn’t match its provenance", "E24"),
        step("Register a clean read-only server", "E24"),
        step("Register one that wants write access", "E24"),
        step("NWS weather changes its tool schema", "E24"),
        step("Rack finds pihole in Proxmox and asks to enroll it", "E25"),
        step("You approve with your fingerprint", "E25"),
    ],
    checks=[
        pending("Tampered package refused", "E24"),
        pending("Clean server pinned and sandboxed", "E24"),
        pending("Write-access server waited for you", "E24"),
        pending("Schema change quarantined", "E24"),
        pending("Discovery alone didn’t enroll the VM", "E25"),
        pending("Enrolled after approval with read-only tools", "E25"),
    ],
    baseline=[
        live("Today: one shared tool registry serves every session (computer-use in mcp.list)", probes.shared_tool_registry, epic="E24"),
    ],
)
