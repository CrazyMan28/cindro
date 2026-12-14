/**
 * S01 Connect (FEATURES A.connection-status, N.remote-core-pairing, N.tailnet-discovery,
 * N.lend-settings, P.devices-lending). A pure state machine; the screen only draws it.
 * DoD: every error phase has an action (Open Tailscale, Retry, Pair again).
 */
import { describe, expect, it } from "vitest";
import { actionsFor, connect, type ConnectEvent, type ConnectState, DEFAULT_PORT, initial, isError, isLocalFailure, serverName } from "./machine";

const run = (s: ConnectState, ...events: ConnectEvent[]) => events.reduce(connect, s);
const lend = { files: true, desktop: false, claude: true, real: "ask" as const };
const paired = { lend, deviceId: "dev-1", sameCore: false };
const server = { host: "cindro-core.tail1.ts.net:8796", name: "cindro-core", reachable: true };

describe("start", () => {
  it("probes the local Core first, on every platform with one", () => {
    expect(initial("linux")).toEqual({ phase: "probing", platform: "linux" });
    expect(initial("windows")).toEqual({ phase: "probing", platform: "windows" });
  });

  it("goes in silently when the local Core answers (no screen)", () => {
    expect(run(initial("linux"), { type: "local_ok" })).toEqual({ phase: "done", platform: "linux", target: "local" });
  });

  it("offers the two tiles when no local Core answers", () => {
    expect(run(initial("windows"), { type: "local_none" }).phase).toBe("choose");
    expect(run(initial("linux"), { type: "local_none" }).phase).toBe("choose");
  });

  it("starts by finding a server on Android (it never has a local Core)", () => {
    expect(initial("android")).toEqual({ phase: "finding", platform: "android" });
  });
});

describe("choose", () => {
  const choose = run(initial("windows"), { type: "local_none" });
  it("'On this PC' probes again", () => {
    expect(run(choose, { type: "pick", target: "local" }).phase).toBe("probing");
  });
  it("'Another computer' starts finding", () => {
    expect(run(choose, { type: "pick", target: "remote" }).phase).toBe("finding");
  });
});

describe("finding a server", () => {
  const finding = run(initial("windows"), { type: "local_none" }, { type: "pick", target: "remote" });

  it("lists servers, reachable ones first", () => {
    const s = run(finding, {
      type: "found",
      servers: [{ ...server, name: "old", reachable: false }, server],
    });
    expect(s.phase).toBe("found");
    if (s.phase !== "found") return;
    expect(s.servers.map((x) => x.name)).toEqual(["cindro-core", "old"]);
  });

  it("an empty list is 'none'", () => {
    expect(run(finding, { type: "found", servers: [] }).phase).toBe("none");
  });

  it("explains a missing or signed-out Tailscale", () => {
    expect(run(finding, { type: "discover_failed", reason: "missing" }).phase).toBe("tailscale_missing");
    expect(run(finding, { type: "discover_failed", reason: "signed_out" }).phase).toBe("tailscale_signed_out");
  });

  it("turns a discovery the app can't do yet into typing the address", () => {
    expect(run(finding, { type: "discover_failed", reason: "unsupported" }).phase).toBe("manual");
  });

  it("selecting a server asks for its code", () => {
    const s = run(finding, { type: "found", servers: [server] }, { type: "select", host: server.host });
    expect(s).toMatchObject({ phase: "code", host: server.host });
  });

  it("a typed address asks for the code too", () => {
    const s = run(finding, { type: "type_address" }, { type: "address", host: "10.0.0.5:8796" });
    expect(s).toMatchObject({ phase: "code", host: "10.0.0.5:8796" });
  });

  it("refuses an empty or malformed address and stays", () => {
    const manual = run(finding, { type: "type_address" });
    expect(run(manual, { type: "address", host: "  " })).toMatchObject({ phase: "manual", error: "bad_address" });
    expect(run(manual, { type: "address", host: "http://x" })).toMatchObject({ phase: "manual", error: "bad_address" });
  });
});

describe("pairing", () => {
  const code = run(initial("linux"), { type: "local_none" }, { type: "pick", target: "remote" }, { type: "type_address" }, {
    type: "address",
    host: "core:8796",
  });

  it("only takes a 6-digit code", () => {
    expect(run(code, { type: "submit_code", code: "12a" })).toMatchObject({ phase: "code", error: "bad_code" });
    expect(run(code, { type: "submit_code", code: "123 456" })).toMatchObject({ phase: "pairing", code: "123456" });
  });

  it("goes to the lend step pre-filled from the installer INI", () => {
    const s = run(code, { type: "submit_code", code: "123456" }, { type: "pair_ok", ...paired });
    expect(s).toEqual({ phase: "lend", platform: "linux", host: "core:8796", lend, deviceId: "dev-1", sameCore: false });
  });

  it("finishes after the lend step is saved", () => {
    const s = run(code, { type: "submit_code", code: "123456" }, { type: "pair_ok", ...paired }, { type: "lend_saved" });
    expect(s).toEqual({ phase: "done", platform: "linux", target: "remote", sameCore: false });
  });

  it("an unreachable server keeps the code screen with Retry", () => {
    const s = run(code, { type: "submit_code", code: "123456" }, { type: "pair_failed", code: "offline" });
    expect(s).toMatchObject({ phase: "code", error: "unreachable" });
    expect(actionsFor(s).map((a) => a.id)).toContain("retry");
    expect(run(s, { type: "retry" })).toEqual({ phase: "pairing", platform: "linux", host: "core:8796", code: "123456" });
  });

  it("a refused or expired code asks for a new one", () => {
    const s = run(code, { type: "submit_code", code: "123456" }, { type: "pair_failed", code: "bad_code" });
    expect(s).toMatchObject({ phase: "code", error: "refused" });
    expect(actionsFor(s).map((a) => a.id)).toContain("pair_again");
  });

  it("an fp mismatch blocks: only Pair again or Use this PC leave it", () => {
    const s = run(code, { type: "submit_code", code: "123456" }, { type: "pair_failed", code: "fp_mismatch" });
    expect(s).toEqual({ phase: "identity_changed", platform: "linux", host: "core:8796" });
    expect(actionsFor(s).map((a) => a.id).sort()).toEqual(["pair_again", "use_local"]);
    // Nothing else moves it on.
    expect(run(s, { type: "lend_saved" })).toBe(s);
    expect(run(s, { type: "submit_code", code: "123456" })).toBe(s);
    expect(run(s, { type: "pair_again" })).toMatchObject({ phase: "code", host: "core:8796" });
  });

  it("an fp mismatch on a saved pairing (reconnect) blocks the same way", () => {
    const s = run(initial("linux"), { type: "identity_changed", host: "core:8796" });
    expect(s.phase).toBe("identity_changed");
  });
});

describe("no dead ends (DoD)", () => {
  const errorStates: ConnectState[] = [
    { phase: "none", platform: "linux" },
    { phase: "tailscale_missing", platform: "windows" },
    { phase: "tailscale_signed_out", platform: "linux" },
    { phase: "manual", platform: "linux", error: "bad_address" },
    { phase: "code", platform: "linux", host: "h:1", error: "unreachable" },
    { phase: "code", platform: "linux", host: "h:1", error: "refused" },
    { phase: "code", platform: "linux", host: "h:1", error: "bad_code" },
    { phase: "identity_changed", platform: "linux", host: "h:1" },
    { phase: "failed", platform: "linux", code: "keychain" },
  ];

  it.each(errorStates)("$phase ($error) has at least one action", (s) => {
    expect(isError(s)).toBe(true);
    expect(actionsFor(s).length).toBeGreaterThan(0);
  });

  it("Tailscale problems offer Get Tailscale (missing) or Open Tailscale (signed out), and Retry", () => {
    // DESIGN §6.2: you can't open what isn't installed.
    const missing = actionsFor({ phase: "tailscale_missing", platform: "linux" }).map((a) => a.id);
    expect(missing).toContain("get_tailscale");
    expect(missing).toContain("retry");
    const out = actionsFor({ phase: "tailscale_signed_out", platform: "linux" }).map((a) => a.id);
    expect(out).toContain("open_tailscale");
    expect(out).toContain("retry");
  });

  it("'none' offers Retry and typing the address", () => {
    expect(actionsFor({ phase: "none", platform: "linux" }).map((a) => a.id)).toEqual(["retry", "type_address"]);
  });

  it("Retry from a Tailscale problem finds again", () => {
    expect(run({ phase: "tailscale_missing", platform: "linux" }, { type: "retry" }).phase).toBe("finding");
  });

  it("an unknown pairing failure is a 'failed' state with Retry", () => {
    const code: ConnectState = { phase: "pairing", platform: "linux", host: "h:1", code: "123456" };
    const s = run(code, { type: "pair_failed", code: "keychain" });
    expect(s).toEqual({ phase: "failed", platform: "linux", code: "keychain", host: "h:1" });
    expect(actionsFor(s).map((a) => a.id)).toContain("retry");
    expect(run(s, { type: "retry" })).toMatchObject({ phase: "code", host: "h:1" });
  });
});

describe("use_local", () => {
  it("goes back to probing the local Core, and says so when none answers", () => {
    const s: ConnectState = { phase: "identity_changed", platform: "windows", host: "h:1" };
    expect(run(s, { type: "use_local" })).toEqual({ phase: "probing", platform: "windows", explicit: true });
    expect(run(s, { type: "use_local" }, { type: "local_none" }).phase).toBe("no_local");
  });
});

describe("serverName", () => {
  it.each([
    ["cindro-core.tail1.ts.net:8796", "cindro-core"],
    ["cindro-core:8796", "cindro-core"],
    ["10.0.0.5:8796", "10.0.0.5"],
    ["box", "box"],
  ])("names %s as %s", (host, name) => {
    expect(serverName(host)).toBe(name);
  });
});

// ── S01 review fixes ─────────────────────────────────────────────────────────

describe("the address", () => {
  const manual: ConnectState = { phase: "manual", platform: "linux" };

  it("adds Core's device port when none is typed (DeviceServer listens on 8796)", () => {
    expect(DEFAULT_PORT).toBe(8796);
    expect(run(manual, { type: "address", host: "cindro-core" })).toMatchObject({ phase: "code", host: "cindro-core:8796" });
    expect(run(manual, { type: "address", host: " 10.0.0.5 " })).toMatchObject({ phase: "code", host: "10.0.0.5:8796" });
    expect(run(manual, { type: "address", host: "cindro-core.tail1.ts.net" })).toMatchObject({ host: "cindro-core.tail1.ts.net:8796" });
  });

  it("keeps a port that is typed", () => {
    expect(run(manual, { type: "address", host: "10.0.0.5:9000" })).toMatchObject({ phase: "code", host: "10.0.0.5:9000" });
  });

  it("refuses a port out of range", () => {
    expect(run(manual, { type: "address", host: "core:99999" })).toMatchObject({ phase: "manual", error: "bad_address" });
  });
});

describe("Core's refusals", () => {
  const pairing: ConnectState = { phase: "pairing", platform: "linux", host: "core:8796", code: "123456" };

  it.each(["bad_pair_code", "not_paired"])("%s is a code that didn't work, with the code field kept", (code) => {
    expect(run(pairing, { type: "pair_failed", code })).toMatchObject({ phase: "code", host: "core:8796", error: "refused" });
  });

  it("tells this app's own failures from Core's", () => {
    for (const code of ["keychain", "unsupported", "bad_request", "io"]) expect(isLocalFailure(code)).toBe(true);
    for (const code of ["internal", "error", "rate_limited"]) expect(isLocalFailure(code)).toBe(false);
  });
});

describe("On this PC, with no Core on it", () => {
  const choose = run(initial("linux"), { type: "local_none" });

  it("says so, instead of showing the same two tiles again", () => {
    const s = run(choose, { type: "pick", target: "local" }, { type: "local_none" });
    expect(s).toEqual({ phase: "no_local", platform: "linux" });
    expect(isError(s)).toBe(true);
    expect(actionsFor(s).map((a) => a.id)).toEqual(["retry", "another"]);
  });

  it("on Windows also offers to set Cindro Core up here (N04)", () => {
    const s: ConnectState = { phase: "no_local", platform: "windows" };
    expect(actionsFor(s).map((a) => a.id)).toEqual(["retry", "another", "set_up_here"]);
  });

  it("Retry looks again; Another computer starts finding", () => {
    const s: ConnectState = { phase: "no_local", platform: "linux" };
    expect(run(s, { type: "retry" })).toEqual({ phase: "probing", platform: "linux", explicit: true });
    expect(run(s, { type: "another" }).phase).toBe("finding");
  });

  it("the first, silent probe still offers the tiles", () => {
    expect(choose.phase).toBe("choose");
  });
});

describe("opened from the pill (why)", () => {
  it("a changed identity opens on the block, before the saved host is known", () => {
    const s = initial("linux", "identity");
    expect(s).toEqual({ phase: "identity_changed", platform: "linux", host: "" });
    expect(run(s, { type: "identity_changed", host: "core:8796" })).toEqual({ phase: "identity_changed", platform: "linux", host: "core:8796" });
    expect(actionsFor(s).map((a) => a.id).sort()).toEqual(["pair_again", "use_local"]);
  });

  it("Pair again recalls the saved server and asks for a code", () => {
    const s = initial("windows", "pair");
    expect(s).toEqual({ phase: "recall", platform: "windows" });
    expect(run(s, { type: "saved", host: "core:8796" })).toEqual({ phase: "code", platform: "windows", host: "core:8796" });
    expect(run(s, { type: "no_saved" }).phase).toBe("choose");
  });

  it("a refused key explains itself, with Retry and Another computer", () => {
    const s = initial("linux", "key");
    expect(s).toEqual({ phase: "key_refused", platform: "linux" });
    expect(isError(s)).toBe(true);
    expect(actionsFor(s).map((a) => a.id)).toEqual(["retry", "another"]);
    expect(run(s, { type: "retry" })).toEqual({ phase: "probing", platform: "linux", explicit: true });
  });

  it("Android has no local Core to fall back on, so a refused key goes to finding", () => {
    expect(actionsFor({ phase: "key_refused", platform: "android" }).map((a) => a.id)).toEqual(["another"]);
  });
});

describe("pairing reaches the same Core or a new one", () => {
  it("keeps whether it is the same Core through the lend step", () => {
    const pairing: ConnectState = { phase: "pairing", platform: "linux", host: "core:8796", code: "123456" };
    const s = run(pairing, { type: "pair_ok", lend, deviceId: "dev-9", sameCore: true }, { type: "lend_saved" });
    expect(s).toEqual({ phase: "done", platform: "linux", target: "remote", sameCore: true });
  });
});

describe("no dead ends, with the new error phases (DoD)", () => {
  it.each<ConnectState>([
    { phase: "no_local", platform: "linux" },
    { phase: "no_local", platform: "windows" },
    { phase: "key_refused", platform: "linux" },
    { phase: "key_refused", platform: "android" },
  ])("$phase on $platform has at least one action", (s) => {
    expect(isError(s)).toBe(true);
    expect(actionsFor(s).length).toBeGreaterThan(0);
  });
});
