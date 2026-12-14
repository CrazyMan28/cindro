/** S11: words typed before a chat's session is known are kept when it becomes known. */
import { describe, expect, it } from "vitest";
import { adoptDraft, setDraft } from "./composer";
import { renderHook } from "@testing-library/react";
import { useDraft } from "./composer";

describe("early drafts", () => {
  it("move to the session once it is known", () => {
    setDraft("bot:forge", "set up my phone");
    adoptDraft("bot:forge", "s_forge");
    const { result } = renderHook(() => useDraft("s_forge"));
    expect(result.current[0]).toBe("set up my phone");
    const early = renderHook(() => useDraft("bot:forge"));
    expect(early.result.current[0]).toBe("");
  });

  it("win over an older draft: they are the words on screen", () => {
    setDraft("s_pilot", "half a thought");
    setDraft("bot:pilot", "typed early");
    adoptDraft("bot:pilot", "s_pilot");
    expect(renderHook(() => useDraft("s_pilot")).result.current[0]).toBe("typed early");
  });

  it("do nothing while the session is still unknown", () => {
    setDraft("bot:nova", "hello");
    adoptDraft("bot:nova", undefined);
    expect(renderHook(() => useDraft("bot:nova")).result.current[0]).toBe("hello");
  });
});
