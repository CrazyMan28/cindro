import { describe, expect, it } from "vitest";
import { codeLife, hostOf, isLoopback, kindLabel } from "./devices";

describe("hostOf (Add a computer's address)", () => {
  it("keeps the port Connect needs", () => {
    expect(hostOf("jarvis://pair?host=100.64.1.2:8796&code=1")).toBe("100.64.1.2:8796");
    expect(hostOf("jarvis://pair?host=%5Bfd7a%3A%3A1%5D%3A9000&code=1")).toBe("[fd7a::1]:9000");
    expect(hostOf("jarvis://pair?code=1")).toBe("");
  });

  it("a stray % never throws away a good code", () => {
    expect(() => hostOf("jarvis://pair?host=box%zz:8796&code=1")).not.toThrow();
    expect(hostOf("jarvis://pair?host=box%zz:8796&code=1")).toBe("box%zz:8796");
  });

  it("knows a loopback address another computer can't reach", () => {
    expect(isLoopback("127.0.0.1:8796")).toBe(true);
    expect(isLoopback("localhost:8796")).toBe(true);
    expect(isLoopback("[::1]:8796")).toBe(true);
    expect(isLoopback("")).toBe(true);
    expect(isLoopback("100.64.1.2:8796")).toBe(false);
  });
});

describe("codeLife (the code's clock counts from receipt)", () => {
  const TTL = 300_000;
  it("uses Core's time left when the clocks agree", () => {
    expect(codeLife(1_000 + 290_000, 1_000)).toBe(290_000);
  });
  it("never counts past five minutes when this clock is behind", () => {
    expect(codeLife(1_000 + 420_000, 1_000)).toBe(TTL);
  });
  it("a fresh code that looks already gone is a clock that runs ahead: five minutes", () => {
    expect(codeLife(1_000 - 60_000, 1_000)).toBe(TTL);
  });
});

describe("kindLabel", () => {
  it("reads Core's kinds", () => {
    expect(kindLabel("pc")).toBe("PC");
    expect(kindLabel("vm")).toBe("Virtual machine");
    expect(kindLabel("laptop")).toBe("Laptop");
    expect(kindLabel("phone")).toBe("Phone");
    expect(kindLabel("server")).toBe("Server");
    expect(kindLabel("toaster")).toBe("Device");
  });
});
