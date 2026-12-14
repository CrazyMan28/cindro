/**
 * S01 Connect screen: draws machine.ts over a ConnectNative (FEATURES N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings, P.devices-lending). DoD: every error has an action.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import type { ConnectNative, DiscoverResult, Lend } from "../../native/connect";

const LEND: Lend = { files: true, desktop: false, claude: true, real: "ask" };

function fakeNative(over: Partial<ConnectNative> = {}) {
  const probeLocal = vi.fn(() => Promise.resolve(false));
  const discover = vi.fn((): Promise<DiscoverResult> =>
    Promise.resolve({ servers: [{ host: "cindro-core.tail1.ts.net:8796", name: "cindro-core", reachable: true }] }),
  );
  const pair = vi.fn(() => Promise.resolve({ lend: LEND }));
  const setLend = vi.fn(() => Promise.resolve());
  const openTailscale = vi.fn(() => Promise.resolve());
  const native: ConnectNative = { platform: "windows", probeLocal, discover, pair, setLend, openTailscale, ...over };
  return { native, probeLocal, discover, pair, setLend, openTailscale };
}

function renderConnect(native: ConnectNative) {
  const history = createMemoryHistory({ initialEntries: ["/connect"] });
  render(<App link={null} history={history} connectNative={native} />);
  return history;
}

const main = () => screen.findByRole("main");

describe("Connect", () => {
  it("offers the two tiles on Windows when no local Core answers", async () => {
    const f = fakeNative();
    renderConnect(f.native);
    expect(await within(await main()).findByRole("button", { name: /On this PC/ })).toBeInTheDocument();
    expect(within(await main()).getByRole("button", { name: /Another computer/ })).toBeInTheDocument();
    expect(f.probeLocal).toHaveBeenCalledTimes(1);
  });

  it("finds the server, pairs with the code, pre-fills what bots may use, and saves it", async () => {
    const f = fakeNative();
    const history = renderConnect(f.native);
    fireEvent.click(await within(await main()).findByRole("button", { name: /Another computer/ }));
    fireEvent.click(await within(await main()).findByRole("button", { name: /cindro-core/ }));
    const code = await within(await main()).findByLabelText("Pairing code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(within(await main()).getByRole("button", { name: "Pair" }));
    await waitFor(() => { expect(f.pair).toHaveBeenCalledWith("cindro-core.tail1.ts.net:8796", "123456"); });

    // The lend step, pre-filled from the installer INI.
    expect(await within(await main()).findByRole("checkbox", { name: /Files/ })).toBeChecked();
    expect(within(await main()).getByRole("checkbox", { name: /Desktop/ })).not.toBeChecked();
    expect(within(await main()).getByRole("checkbox", { name: /Claude Code/ })).toBeChecked();
    fireEvent.click(within(await main()).getByRole("checkbox", { name: /Desktop/ }));
    fireEvent.click(within(await main()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.setLend).toHaveBeenCalledWith({ ...LEND, desktop: true }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });

  it("explains a missing Tailscale with Open Tailscale and Retry", async () => {
    const discover = vi.fn(() => Promise.resolve({ error: "missing" as const }));
    const f = fakeNative({ discover });
    renderConnect(f.native);
    fireEvent.click(await within(await main()).findByRole("button", { name: /Another computer/ }));
    expect(await within(await main()).findByText(/Tailscale isn't installed/)).toBeInTheDocument();
    fireEvent.click(within(await main()).getByRole("button", { name: "Open Tailscale" }));
    expect(f.openTailscale).toHaveBeenCalledTimes(1);
    fireEvent.click(within(await main()).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(discover).toHaveBeenCalledTimes(2); });
  });

  it("asks for the address when finding isn't possible here", async () => {
    const f = fakeNative({ discover: vi.fn(() => Promise.resolve({ error: "unsupported" as const })) });
    renderConnect(f.native);
    fireEvent.click(await within(await main()).findByRole("button", { name: /Another computer/ }));
    const addr = await within(await main()).findByLabelText("Address");
    fireEvent.change(addr, { target: { value: "10.0.0.5:8796" } });
    fireEvent.click(within(await main()).getByRole("button", { name: "Next" }));
    expect(await within(await main()).findByLabelText("Pairing code")).toBeInTheDocument();
  });

  it("blocks on a changed identity until Pair again or Use this PC", async () => {
    const f = fakeNative({ pair: vi.fn(() => Promise.reject(Object.assign(new Error("fp"), { code: "fp_mismatch" }))) });
    renderConnect(f.native);
    fireEvent.click(await within(await main()).findByRole("button", { name: /Another computer/ }));
    fireEvent.click(await within(await main()).findByRole("button", { name: /cindro-core/ }));
    fireEvent.change(await within(await main()).findByLabelText("Pairing code"), { target: { value: "123456" } });
    fireEvent.click(within(await main()).getByRole("button", { name: "Pair" }));
    expect(await within(await main()).findByText(/isn't the cindro-core you paired with/)).toBeInTheDocument();
    expect(within(await main()).getByRole("button", { name: "Pair again" })).toBeInTheDocument();
    expect(within(await main()).getByRole("button", { name: "Use this PC" })).toBeInTheDocument();
    fireEvent.click(within(await main()).getByRole("button", { name: "Pair again" }));
    expect(await within(await main()).findByLabelText("Pairing code")).toHaveValue("");
  });

  it("an unreachable server keeps the code and offers Retry", async () => {
    const pair = vi
      .fn<ConnectNative["pair"]>()
      .mockRejectedValueOnce(Object.assign(new Error("down"), { code: "offline" }))
      .mockResolvedValueOnce({ lend: LEND });
    const f = fakeNative({ pair });
    renderConnect(f.native);
    fireEvent.click(await within(await main()).findByRole("button", { name: /Another computer/ }));
    fireEvent.click(await within(await main()).findByRole("button", { name: /cindro-core/ }));
    fireEvent.change(await within(await main()).findByLabelText("Pairing code"), { target: { value: "123456" } });
    fireEvent.click(within(await main()).getByRole("button", { name: "Pair" }));
    fireEvent.click(await within(await main()).findByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(pair).toHaveBeenCalledTimes(2); });
    expect(await within(await main()).findByRole("checkbox", { name: /Files/ })).toBeInTheDocument();
  });

  it("goes straight in, with no screen, when the local Core answers", async () => {
    const f = fakeNative({ probeLocal: vi.fn(() => Promise.resolve(true)) });
    const history = renderConnect(f.native);
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });
});
