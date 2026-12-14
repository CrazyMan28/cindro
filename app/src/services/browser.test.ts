/** L02 the Browser stage's pure parts (PLAN L02 build notes). */
import { describe, expect, it } from "vitest";
import { CoreError } from "../protocol/contractA/errors";
import { BROWSER_TABS, PNG_B64, SNAPSHOT } from "../../tests/unit/harness/codeCore";
import { addressFor, browserRefusal, browserTab, pageNodes, pngSrc } from "./browser";

describe("addressFor", () => {
  it("adds https:// to a bare host and keeps an http(s) address", () => {
    expect(addressFor("example.com")).toBe("https://example.com/");
    expect(addressFor("  docs.example.com/a?b=1 ")).toBe("https://docs.example.com/a?b=1");
    expect(addressFor("http://localhost:3000/x")).toBe("http://localhost:3000/x");
    expect(addressFor("HTTPS://Example.com")).toBe("https://example.com/");
  });

  it("refuses anything else", () => {
    for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "ftp://x.org", "https://user:pw@example.com", "data:text/html,hi", "about:blank"]) {
      expect(addressFor(bad)).toBeNull();
    }
  });
});

describe("pngSrc", () => {
  it("is a data URL for base64 under 8 MB, else nothing", () => {
    expect(pngSrc(PNG_B64)).toBe(`data:image/png;base64,${PNG_B64}`);
    expect(pngSrc("not base64!")).toBeUndefined();
    expect(pngSrc("\"><script>")).toBeUndefined();
    expect(pngSrc("")).toBeUndefined();
    expect(pngSrc("A".repeat(11_200_000))).toBeUndefined();
  });
});

describe("browserTab", () => {
  it("keeps id, title, address and active only", () => {
    expect(browserTab(BROWSER_TABS[0] ?? {})).toEqual({ id: 41, title: "Example Domain", url: "https://example.com/", active: true });
  });
});

describe("pageNodes", () => {
  it("keeps what you can click or type into, with a name", () => {
    expect(pageNodes([...SNAPSHOT, { ref: "x", role: "button", name: "" }])).toEqual([
      { ref: SNAPSHOT[0]?.ref, role: "link", name: "More information", kind: "click" },
      { ref: SNAPSHOT[1]?.ref, role: "button", name: "Sign in", kind: "click" },
      { ref: SNAPSHOT[2]?.ref, role: "textbox", name: "Search", kind: "type" },
    ]);
  });
});

describe("browserRefusal", () => {
  it("words a refusal by code, never Core's", () => {
    const say = (code: string) => browserRefusal(new CoreError(code, "SECRET"), "Forge");
    expect(say("user_control")).toBe("Someone else has the controls");
    expect(say("network_denied")).toBe("Forge's computer can't open that address.");
    expect(say("desktop_starting")).toBe("Waking the computer…");
    expect(say("desktop_unavailable")).toBe("The browser didn't answer.");
    expect(say("no_agent_desktop")).toBe("Forge has no computer yet");
    expect(say("emergency_stop")).toBe("Everything is stopped right now.");
    expect(say("bad_request")).toBe("That address doesn't look right.");
    expect(say("user_control_required")).toBe("Take the controls to browse");
    expect(say("other")).toBe("That didn't work. Try again.");
  });
});
