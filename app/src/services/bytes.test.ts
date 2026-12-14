// @vitest-environment happy-dom
/** S08: bytes ↔ base64 in chunks (a 16 MiB file must not blow the stack), and the browser save. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { b64ToBytes, bytesToB64, saveBytes } from "./bytes";

describe("base64", () => {
  it("round-trips every byte value", () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(b64ToBytes(bytesToB64(all))).toEqual(all);
    expect(bytesToB64(new TextEncoder().encode("hi"))).toBe("aGk=");
  });

  it("round-trips 16 MiB without overflowing the call stack", () => {
    const big = new Uint8Array(16 * 1024 * 1024);
    for (let i = 0; i < big.length; i += 4093) big[i] = i % 251;
    const back = b64ToBytes(bytesToB64(big));
    expect(back.length).toBe(big.length);
    expect(back[4093 * 7]).toBe(big[4093 * 7]);
  });
});

describe("saveBytes", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("downloads under the file's name and lets the URL go a minute later, not at once", () => {
    vi.useFakeTimers();
    const make = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    saveBytes(new Uint8Array([1, 2]), "today.md", "text/markdown");
    expect(make).toHaveBeenCalledOnce();
    expect(clicked).toEqual(["today.md"]);
    vi.advanceTimersByTime(1000);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});
