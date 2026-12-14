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
    // S09: a notification lands on its row in Updates, which pulses (#10).
    ["cindro://notify/12", { to: "/inbox/$segment", params: { segment: "updates" }, search: { row: "notify:12" } }],
    ["cindro://inbox/messages", { to: "/inbox/$segment", params: { segment: "messages" } }],
    ["cindro://inbox/needs-you", { to: "/inbox/$segment", params: { segment: "needs-you" } }],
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
    "cindro://notify/",
    "cindro://notify/a b",
    "cindro://inbox/bogus",
    "cindro://inbox",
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

  it("on Android, a launch with no proven origin may still navigate, but unlock and voice need an in-app OK", () => {
    const android = { ...ctx, platform: "android" as const };
    for (const referrer of [null, undefined, ""]) {
      expect(mapDeepLink("cindro://unlock/ch_1", { ...android, referrer })).toEqual({ to: "/home", search: { unlock: "ch_1", confirm: true } });
      expect(mapDeepLink("cindro://voice", { ...android, referrer })).toEqual({ to: "/home", search: { voice: true, confirm: true } });
      expect(mapDeepLink("cindro://bot/forge", { ...android, referrer })).toEqual({ to: "/team/$botId", params: { botId: "forge" } });
    }
    const own = { ...android, referrer: "android-app://com.cindro.app" };
    expect(mapDeepLink("cindro://unlock/ch_1", own)).toEqual({ to: "/home", search: { unlock: "ch_1" } });
    expect(mapDeepLink("cindro://voice", own)).toEqual({ to: "/home", search: { voice: true } });
  });

  it("on desktop the referrer does not matter", () => {
    expect(mapDeepLink("cindro://bot/forge", { ...ctx, referrer: "anything" })).not.toBeNull();
  });
});
