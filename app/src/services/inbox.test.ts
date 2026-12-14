/** S09 Captures (services/inbox.ts): what can be sent from here, and bytes that never outlive their row. */
import { describe, expect, it } from "vitest";
import { addCapture, canSend, captureProblem, CAPTURES_MAX, PAYLOAD_MAX_CHARS, payloadFits } from "./inbox";

const file = (name: string, type: string, size: number) => ({ name, type, size }) as File;

describe("captureProblem", () => {
  it("takes pictures and text files within their limits", () => {
    expect(captureProblem(file("a.png", "image/png", 1_000))).toBeUndefined();
    expect(captureProblem(file("notes.md", "", 2_000))).toBeUndefined();
    expect(captureProblem(file("data.json", "application/json", 2_000))).toBeUndefined();
  });

  it("says a type it can't send is a type problem, not a size one", () => {
    expect(captureProblem(file("report.pdf", "application/pdf", 2_000))).toBe("type");
    expect(captureProblem(file("a.zip", "application/zip", 10))).toBe("type");
    // Models don't take SVG, and it may not decode.
    expect(captureProblem(file("logo.svg", "image/svg+xml", 500))).toBe("type");
  });

  it("says a file over its limit is too big", () => {
    expect(captureProblem(file("big.txt", "text/plain", 65 * 1024))).toBe("size");
    expect(captureProblem(file("huge.png", "image/png", 17 * 1024 * 1024))).toBe("size");
  });
});

describe("payloadFits", () => {
  it("refuses a prepared message bigger than one frame should carry", () => {
    expect(payloadFits({ text: "hi" })).toBe(true);
    expect(payloadFits({ text: "x", images: [{ mime: "image/png", b64: "a".repeat(PAYLOAD_MAX_CHARS) }] })).toBe(false);
  });
});

describe("capture bytes", () => {
  it("are let go when their capture falls off the list", () => {
    const first = { id: "first", name: "a.txt", size: 1, at: 1 };
    addCapture(first, { text: "a" });
    expect(canSend(first)).toBe(true);
    for (let i = 0; i < CAPTURES_MAX; i++) addCapture({ id: `n${String(i)}`, name: "b.txt", size: 1, at: 2 + i }, { text: "b" });
    expect(canSend(first)).toBe(false);
  });
});
