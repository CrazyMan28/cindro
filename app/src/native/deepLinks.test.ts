/**
 * F09: cindro:// deep links (ARCHITECTURE 5.3, PLAN F09). Only the known shapes map; ids are
 * checked; on Android a launch from another app is ignored.
 */
import { describe, expect, it } from "vitest";
import { mapDeepLink, type DeepLinkCtx } from "./deepLinks";

const ctx: DeepLinkCtx = {
  platform: "desktop",
  session: (sid) => (sid === "s_exec" ? { botId: "exec", standing: true } : sid === "s_child" ? { botId: "forge", standing: false } : undefined),
};

describe("deep link mapping", () => {
  it.each([
    ["cindro://chat/s_exec", { to: "/team/$botId", params: { botId: "exec" } }],
    ["cindro://chat/s_child", { to: "/team/$botId/s/$sessionId", params: { botId: "forge", sessionId: "s_child" } }],
    ["cindro://bot/forge", { to: "/team/$botId", params: { botId: "forge" } }],
    ["cindro://unlock/ch-abc_123", { to: "/home", search: { unlock: "ch-abc_123" } }],
    ["cindro://voice", { to: "/home", search: { voice: true } }],
    ["cindro://preview/p.9", { to: "/home", search: { preview: "p.9" } }],
  ] as const)("%s", (url, want) => {
    expect(mapDeepLink(url, ctx)).toEqual(want);
  });

  it.each([
    "https://evil.example/chat/s_exec",
    "javascript:alert(1)",
    "cindro://chat/",
    "cindro://chat/s_unknown",
    "cindro://chat/../etc",
    "cindro://chat/s%2Fexec",
    "cindro://chat/s_exec/extra",
    "cindro://bot/a b",
    "cindro://bot/" + "x".repeat(129),
    "cindro://settings",
    "cindro://voice/now",
    "CINDRO://bot/forge",
    "",
    "not a url",
  ])("refuses %s", (url) => {
    expect(mapDeepLink(url, ctx)).toBeNull();
  });

  it("on Android, ignores a launch whose referrer is another app", () => {
    const android = { ...ctx, platform: "android" as const };
    expect(mapDeepLink("cindro://bot/forge", { ...android, referrer: "android-app://com.evil.app" })).toBeNull();
    expect(mapDeepLink("cindro://bot/forge", { ...android, referrer: "com.evil.app" })).toBeNull();
    expect(mapDeepLink("cindro://bot/forge", { ...android, referrer: "android-app://com.cindro.app" })).not.toBeNull();
    expect(mapDeepLink("cindro://bot/forge", { ...android, referrer: null })).not.toBeNull();
  });

  it("on desktop the referrer does not matter", () => {
    expect(mapDeepLink("cindro://bot/forge", { ...ctx, referrer: "anything" })).not.toBeNull();
  });
});
