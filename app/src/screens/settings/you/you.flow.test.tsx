/**
 * P01: Settings › You. Names, Look (theme on `ui.prefs`, applied to <html> and followed from
 * another client; detail and motion under More), the voice library, quiet hours (Core's modes)
 * and notifications; the open-Cindro lock lives in Safety (a security key: turning it off waits
 * for your fingerprint). The review fixes: a short first view, keyboard reach, Undo toasts,
 * errors next to what failed, outlines while loading.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../app";
import { FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";

type Obj = Record<string, unknown>;

const JARVIS = {
  id: "clone:jarvis",
  label: "Jarvis",
  custom: true,
  is_default: true,
};
const PAUL = {
  id: "en_paul_neutral",
  label: "Paul — neutral (EN)",
  custom: false,
};
const EMMA = {
  id: "en_emma_neutral",
  label: "Emma — neutral (EN)",
  custom: false,
};
const STOCK = [PAUL, EMMA];
/** Core's slug for a voice name (VoiceLibrary::slug, enough for these tests). */
const slug = (n: unknown) => String(n).toLowerCase().replace(/\s+/g, "_");
const AWAIT = {
  needs_approval: true,
  pending_approval: true,
  applied: false,
  state: "awaiting_authorization",
  approval_id: "sec_1",
};

function core(
  opts: { set?: (p: Obj) => unknown; preview?: () => unknown } = {},
) {
  let prefs: Obj = {
    detail: "simple",
    motion: "full",
    theme: "dark",
    screens: {},
    pins: [],
    rev: 1,
  };
  let active: Obj = { mode: "normal", source: "default" };
  let lock = true;
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({
    events: [],
    has_more: false,
    last_gseq: 0,
  }));
  c.handle("bots.list", () => ({
    bots: [
      {
        id: "exec",
        name: "Nova",
        kind: "executive",
        standing_session_id: "s_exec",
      },
    ],
  }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: "s_exec" }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("onboarding.get", () => ({
    version: 2,
    phase: "completed",
    done: true,
    objectives: {},
  }));
  let names: Obj = { user_name: "Sam", assistant_name: "Nova", wake_notify: "silent" };
  c.handle("settings.get", () => ({
    api_keys_set: {},
    ...names,
    auth_lock_enabled: lock,
  }));
  c.handle("settings.set", (p) => {
    if (opts.set) return opts.set(p);
    const patch = p.patch as Obj;
    if (patch.auth_lock_enabled === true) lock = true;
    const rest = Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "auth_lock_enabled"));
    names = { ...names, ...rest };
    return { ok: true };
  });
  c.handle("ui.prefs.get", () => prefs);
  c.handle("ui.prefs.set", (p) => {
    prefs = { ...prefs, ...p, rev: Number(prefs.rev) + 1 };
    return prefs;
  });
  // Like Core: the list holds your library then the stock voices; every change answers with
  // your library only, a rename changes the id and has no `default`.
  let library: Obj[] = [JARVIS];
  let chosen = "clone:jarvis";
  const lib = () => library.map((v) => ({ ...v, is_default: v.id === chosen }));
  c.handle("voice.list_voices", () => ({
    voices: [...lib(), ...STOCK],
    default: chosen,
  }));
  c.handle("voice.set_default", (p) => {
    chosen = String(p.voice);
    return { ok: true, default: chosen, voices: lib() };
  });
  c.handle("voice.preview_clone", () =>
    opts.preview
      ? opts.preview()
      : { audio_b64: "UklGRg==", mime: "audio/wav" },
  );
  c.handle("voice.rename_clone", (p) => {
    const id = `clone:${slug(p.name)}`;
    if (chosen === p.id) chosen = id;
    library = library.map((v) => (v.id === p.id ? { ...v, id, label: p.name } : v));
    return { ok: true, voices: lib() };
  });
  c.handle("voice.delete_clone", (p) => {
    library = library.filter((v) => v.id !== p.id);
    if (chosen === p.id) chosen = "jarvice";
    return { ok: true, voices: lib(), default: chosen };
  });
  c.handle("voice.create_clone", (p) => {
    const v = { id: `clone:${slug(p.name)}`, label: p.name, custom: true };
    library = [...library.filter((x) => x.id !== v.id), v];
    // Like Core: the new entry's own `id` is the bare slug; the list says `clone:<slug>`.
    return { voice: { ...v, id: slug(p.name) }, voices: lib(), default: chosen };
  });
  let modes: Obj[] = [
    { name: "normal", label: "Normal", allow_from: "normal" },
    { name: "focus", label: "Focus", allow_from: "high" },
    { name: "sleep", label: "Sleep", allow_from: "critical" },
  ];
  let rules: Obj[] = [
    { id: "r1", mode: "sleep", kind: "schedule", days: [1, 2, 3, 4, 5], start_min: 1320, end_min: 420, enabled: true },
    { id: "r2", mode: "focus", kind: "signal", signal: "driving", days: [], start_min: -1, end_min: -1, enabled: true },
  ];
  c.handle("mode.list", () => ({ modes, rules }));
  c.handle("mode.get_active", () => active);
  c.handle("mode.set_override", (p) => {
    const until = typeof p.minutes === "number" ? Date.now() + p.minutes * 60_000 : 0;
    active = { mode: p.mode, source: "manual", reason: "you turned it on", until };
    return active;
  });
  c.handle("mode.clear_override", () => {
    active = { mode: "normal", source: "default", reason: "", until: 0 };
    return active;
  });
  const hm = (v: unknown) => {
    const [h, m] = String(v).split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  c.handle("mode.rules.set", (p) => {
    const r = p.rule as Obj;
    const row = { ...r, days: r.days ?? [], start_min: r.start ? hm(r.start) : -1, end_min: r.end ? hm(r.end) : -1, enabled: true };
    rules = [...rules.filter((x) => x.id !== r.id), row];
    return { ok: true };
  });
  c.handle("mode.rules.remove", (p) => {
    rules = rules.filter((x) => x.id !== p.id);
    return { ok: true };
  });
  c.handle("mode.define", (p) => {
    const m = p.mode as Obj;
    modes = [...modes.filter((x) => x.name !== m.name), m];
    return { ok: true };
  });
  return {
    c,
    setPrefs: (next: Obj) => {
      prefs = { ...prefs, ...next };
    },
    setActive: (next: Obj) => {
      active = next;
    },
    lockOff: () => {
      lock = false;
    },
  };
}

function open(path: string, c: FakeCore) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { history, link };
}

async function you(c: FakeCore, path = "/home?sheet=you") {
  const r = open(path, c);
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "You" });
  return { ...r, d, panel };
}

const section = async (panel: HTMLElement, name: string) =>
  within(panel).findByRole("region", { name });

/** Opens the "More about you" fold and gives its region. */
async function more(panel: HTMLElement) {
  fireEvent.click(await within(panel).findByRole("button", { name: "More about you" }));
  return within(panel).findByRole("region", { name: "More about you" });
}

/** Opens the voice list's "All voices" fold. */
async function allVoices(voice: HTMLElement) {
  fireEvent.click(await within(voice).findByRole("button", { name: /^All voices/ }));
}

/** Opens your own voice's "…" menu (Rename, Remove). */
async function change(voice: HTMLElement, label: string) {
  fireEvent.click(await within(voice).findByRole("button", { name: `Change ${label}` }));
}

/** The toast with this text, and its Undo (each toast is a status named by its words, P02). */
async function undoToast(text: RegExp | string) {
  const toast = await within(screen.getByTestId("toasts")).findByRole("status", { name: text });
  return within(toast).getByRole("button", { name: "Undo" });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.motion;
  vi.restoreAllMocks();
});

describe("the first view", () => {
  it("is short: about ten things to touch, the rarer ones folded under More", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    await waitFor(() => {
      expect(within(names).getByRole("textbox", { name: "Your name" })).toHaveValue("Sam");
    });
    const voice = await section(panel, "Voice");
    await within(voice).findByRole("radio", { name: /Jarvis/ });
    const quiet = await section(panel, "Quiet hours");
    await within(quiet).findByText(/^Sleep · Mon–Fri/);
    const sections = ["Names", "Look", "Voice", "Quiet hours", "Notifications"].map((n) => within(panel).getByRole("region", { name: n }));
    const stops = sections.flatMap((r) => [...r.querySelectorAll<HTMLElement>("button, input, select, textarea")]).filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled);
    expect(stops.length).toBeLessThanOrEqual(14);
    expect(within(panel).queryByRole("group", { name: "Add a time" })).toBeNull();
    expect(within(panel).queryByRole("group", { name: "New mode" })).toBeNull();
    expect(within(panel).queryByRole("radiogroup", { name: "Detail" })).toBeNull();
    expect(within(panel).queryByRole("region", { name: "Lock" })).toBeNull();
  });

  it("shows content-shaped outlines while Core hasn't answered, not empty controls", async () => {
    const t = core();
    t.c.handle("settings.get", () => t.c.defer());
    t.c.handle("ui.prefs.get", () => t.c.defer());
    t.c.handle("voice.list_voices", () => t.c.defer());
    t.c.handle("mode.list", () => t.c.defer());
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    expect(await within(names).findByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(within(names).queryByRole("textbox")).toBeNull();
    const look = await section(panel, "Look");
    expect(within(look).queryByRole("radio")).toBeNull();
    const voice = await section(panel, "Voice");
    expect(await within(voice).findByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("opening You reads Core's voices and modes again (another client may have changed them)", async () => {
    const t = core();
    const { history, panel } = await you(t.c);
    await within(await section(panel, "Voice")).findByRole("radio", { name: /Jarvis/ });
    const voices = t.c.seen("voice.list_voices").length;
    const modes = t.c.seen("mode.list").length;
    act(() => {
      history.push("/home");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull();
    });
    act(() => {
      history.push("/home?sheet=you");
    });
    await screen.findByRole("dialog", { name: "Cindro" });
    await waitFor(() => {
      expect(t.c.seen("voice.list_voices").length).toBeGreaterThan(voices);
    });
    expect(t.c.seen("mode.list").length).toBeGreaterThan(modes);
  });
});

describe("Look (ui.prefs)", () => {
  it("theme goes to Core and applies to the page; detail and motion live under More", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    const theme = await within(look).findByRole("radiogroup", { name: "Theme" });
    await waitFor(() => {
      expect(within(theme).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(theme).getByRole("radio", { name: "Light" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
    });
    expect(t.c.seen("ui.prefs.set")[0]).toEqual({ theme: "light" });

    const extra = await more(panel);
    fireEvent.click(within(within(extra).getByRole("radiogroup", { name: "Detail" })).getByRole("radio", { name: "Detailed" }));
    await waitFor(() => {
      expect(t.c.seen("ui.prefs.set")[1]).toEqual({ detail: "detailed" });
    });
    fireEvent.click(within(within(extra).getByRole("radiogroup", { name: "Motion" })).getByRole("radio", { name: "Reduced" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.motion).toBe("reduced");
    });
    expect(t.c.seen("ui.prefs.set")[2]).toEqual({ motion: "reduced" });
  });

  it("follows a change made on another client", async () => {
    const t = core();
    const { panel } = await you(t.c);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    const extra = await more(panel);
    t.setPrefs({ theme: "system", motion: "reduced", detail: "detailed", rev: 9 });
    act(() => {
      t.c.emit("ui.prefs.changed", { theme: "system", motion: "reduced", detail: "detailed", rev: 9 });
    });
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("system");
    });
    expect(document.documentElement.dataset.motion).toBe("reduced");
    await waitFor(() => {
      expect(within(extra).getByRole("radio", { name: "Detailed" })).toBeChecked();
    });
  });

  it("Match device says which theme the device is on right now", async () => {
    const t = core();
    t.setPrefs({ theme: "system" });
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Match device" })).toBeChecked();
    });
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    expect(within(look).getByText(dark ? "Your device is dark right now." : "Your device is light right now.")).toBeInTheDocument();
  });

  it("rolls back and says why, next to the theme, when Core refuses", async () => {
    const t = core();
    t.c.handle("ui.prefs.set", () => ({ error: { code: "bad_request", message: "Choose Dark, Light or System." } }));
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(look).getByRole("radio", { name: "Light" }));
    expect(await within(look).findByText("Choose Dark, Light or System.")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
  });
});

describe("Look: quick changes in a row", () => {
  it("a refused first change does not undo a second one still on its way", async () => {
    const t = core();
    t.c.handle("ui.prefs.set", () => t.c.defer());
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(look).getByRole("radio", { name: "Light" }));
    fireEvent.click(within(look).getByRole("radio", { name: "Match device" }));
    await waitFor(() => {
      expect(t.c.seen("ui.prefs.set")).toHaveLength(2);
    });
    act(() => {
      t.c.settle("ui.prefs.set", { error: { code: "bad_request", message: "No." } });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(look).getByRole("radio", { name: "Match device" })).toBeChecked();
    act(() => {
      t.c.settle("ui.prefs.set", { theme: "system", detail: "simple", motion: "full", screens: {}, pins: [], rev: 3 });
    });
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("system");
    });
    expect(within(look).getByRole("radio", { name: "Match device" })).toBeChecked();
  });

  it("the first answer does not flash back while a later change is on its way", async () => {
    const t = core();
    t.c.handle("ui.prefs.set", () => t.c.defer());
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(look).getByRole("radio", { name: "Light" }));
    fireEvent.click(within(look).getByRole("radio", { name: "Match device" }));
    await waitFor(() => {
      expect(t.c.seen("ui.prefs.set")).toHaveLength(2);
    });
    act(() => {
      t.c.settle("ui.prefs.set", { theme: "light", detail: "simple", motion: "full", screens: {}, pins: [], rev: 2 });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(look).getByRole("radio", { name: "Match device" })).toBeChecked();
  });
});

describe("Names", () => {
  it("saves on Enter, keeps your place in the field, never sends twice, and offers Undo", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const mine = within(names).getByRole("textbox", { name: "Your name" });
    await waitFor(() => {
      expect(mine).toHaveValue("Sam");
    });
    expect(within(names).getByRole("textbox", { name: "My name" })).toHaveValue("Nova");
    mine.focus();
    fireEvent.change(mine, { target: { value: "Sasha" } });
    fireEvent.keyDown(mine, { key: "Enter" });
    await waitFor(() => {
      expect(t.c.seen("settings.set")[0]).toEqual({ patch: { user_name: "Sasha" } });
    });
    expect(await within(names).findByText("Saved")).toBeInTheDocument();
    expect(within(names).getByRole("textbox", { name: "Your name" })).toHaveFocus();
    expect(within(names).getByRole("textbox", { name: "Your name" })).toHaveValue("Sasha");
    fireEvent.blur(within(names).getByRole("textbox", { name: "Your name" }));
    expect(t.c.seen("settings.set")).toHaveLength(1);
    fireEvent.click(await undoToast(/Sasha/));
    await waitFor(() => {
      expect(t.c.seen("settings.set")[1]).toEqual({ patch: { user_name: "Sam" } });
    });
  });

  it("saves when you leave the field", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const me = within(names).getByRole("textbox", { name: "My name" });
    await waitFor(() => {
      expect(me).toHaveValue("Nova");
    });
    fireEvent.change(me, { target: { value: "Iris" } });
    fireEvent.blur(me);
    await waitFor(() => {
      expect(t.c.seen("settings.set")[0]).toEqual({ patch: { assistant_name: "Iris" } });
    });
  });

  it("does not send an unchanged name; an empty one says so and puts the name back", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const mine = within(names).getByRole("textbox", { name: "Your name" });
    await waitFor(() => {
      expect(mine).toHaveValue("Sam");
    });
    fireEvent.blur(mine);
    fireEvent.change(mine, { target: { value: "  " } });
    fireEvent.blur(mine);
    expect(t.c.seen("settings.set")).toHaveLength(0);
    expect(await within(names).findByText("A name can't be empty.")).toBeInTheDocument();
    expect(mine).toHaveValue("Sam");
  });

  it("Esc puts back an edit without closing the sheet", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const mine = within(names).getByRole("textbox", { name: "Your name" });
    await waitFor(() => {
      expect(mine).toHaveValue("Sam");
    });
    fireEvent.change(mine, { target: { value: "Sa" } });
    fireEvent.keyDown(mine, { key: "Escape" });
    expect(mine).toHaveValue("Sam");
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
  });

  it("a refusal shows Core's words next to the field, with Try again", async () => {
    let n = 0;
    const t = core({
      set: () => (n++ === 0 ? { error: { code: "bad_request", message: "That name is too long." } } : { ok: true }),
    });
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const mine = within(names).getByRole("textbox", { name: "Your name" });
    await waitFor(() => {
      expect(mine).toHaveValue("Sam");
    });
    fireEvent.change(mine, { target: { value: "Sasha" } });
    fireEvent.keyDown(mine, { key: "Enter" });
    expect(await within(names).findByText("That name is too long.")).toBeInTheDocument();
    fireEvent.click(within(names).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(t.c.seen("settings.set")).toHaveLength(2);
    });
  });
});

const SPEAKS = "Nova speaks with";

describe("Voice", () => {
  it("shows your voices and the chosen one; All voices folds out the rest, and the choice offers Undo", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    const group = await within(voice).findByRole("radiogroup", { name: SPEAKS });
    expect(await within(group).findByRole("radio", { name: /Jarvis/ })).toBeChecked();
    expect(within(group).queryByRole("radio", { name: /Paul/ })).toBeNull();
    await allVoices(voice);
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/Jarvis/),
      expect.stringMatching(/Paul/),
      expect.stringMatching(/Emma/),
    ]);
    fireEvent.click(within(group).getByRole("radio", { name: /Paul/ }));
    await waitFor(() => {
      expect(t.c.seen("voice.set_default")[0]).toEqual({ voice: "en_paul_neutral" });
    });
    await waitFor(() => {
      expect(within(group).getByRole("radio", { name: /Paul/ })).toBeChecked();
    });
    expect(within(group).getByRole("radio", { name: /Jarvis/ })).not.toBeChecked();
    expect(within(group).getByRole("radio", { name: /Emma/ })).toBeInTheDocument();
    fireEvent.click(await undoToast(/Paul/));
    await waitFor(() => {
      expect(t.c.seen("voice.set_default")[1]).toEqual({ voice: "clone:jarvis" });
    });
  });

  it("is reached by keyboard: one tab stop, arrows move focus only, Space picks", async () => {
    const t = core();
    t.c.handle("voice.list_voices", () => ({ voices: STOCK, default: "jarvice" }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    const group = within(voice).getByRole("radiogroup", { name: SPEAKS });
    const paul = await within(group).findByRole("radio", { name: /Paul/ });
    const emma = within(group).getByRole("radio", { name: /Emma/ });
    expect(paul.tabIndex).toBe(0);
    expect(emma.tabIndex).toBe(-1);
    paul.focus();
    fireEvent.keyDown(paul, { key: "ArrowDown" });
    expect(emma).toHaveFocus();
    expect(t.c.seen("voice.set_default")).toHaveLength(0);
    fireEvent.click(emma);
    await waitFor(() => {
      expect(t.c.seen("voice.set_default")[0]).toEqual({ voice: "en_emma_neutral" });
    });
  });

  it("Listen plays Core's sample on one player: a second Listen stops the first", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    fireEvent.click(await within(voice).findByRole("button", { name: "Listen to Jarvis" }));
    await waitFor(() => {
      expect(play).toHaveBeenCalledTimes(1);
    });
    expect(t.c.seen("voice.preview_clone")[0]).toEqual({ voice: "clone:jarvis" });
    await allVoices(voice);
    fireEvent.click(within(voice).getByRole("button", { name: "Listen to Paul — neutral (EN)" }));
    await waitFor(() => {
      expect(play).toHaveBeenCalledTimes(2);
    });
    expect(pause).toHaveBeenCalled();
  });

  it("a sample that can't play says so in plain words", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new DOMException("NotAllowedError: play() failed", "NotAllowedError"));
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    fireEvent.click(await within(voice).findByRole("button", { name: "Listen to Jarvis" }));
    expect(await within(voice).findByText("Couldn't play that sample. Try again.")).toBeInTheDocument();
  });

  it("with no voice set up, Listen shows the honest Set up voice card by that voice, which asks Cindro in full", async () => {
    const t = core({ preview: () => ({ error: { code: "no_voice_key", message: "Add a voice key first." } }) });
    const { panel, history } = await you(t.c);
    const voice = await section(panel, "Voice");
    fireEvent.click(await within(voice).findByRole("button", { name: "Listen to Jarvis" }));
    const fix = await within(voice).findByRole("button", { name: "Set up voice" });
    fireEvent.click(fix);
    await waitFor(() => {
      expect(history.location.pathname).toBe("/team/exec");
    });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => {
      expect(box).toHaveValue("Set up a voice so you can talk to me.");
    });
  });

  it("the Set up voice card also comes when choosing a voice fails for want of one, and clears once voice works", async () => {
    let off = true;
    const t = core({ preview: () => ({ audio_b64: "UklGRg==", mime: "audio/wav" }) });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    t.c.handle("voice.set_default", () => (off ? { error: { code: "voice_unavailable", message: "voice service unavailable" } } : { ok: true, default: "en_paul_neutral", voices: [] }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    fireEvent.click(await within(voice).findByRole("radio", { name: /Paul/ }));
    expect(await within(voice).findByRole("button", { name: "Set up voice" })).toBeInTheDocument();
    expect(within(voice).queryByText("voice service unavailable")).toBeNull();
    off = false;
    fireEvent.click(within(voice).getByRole("button", { name: "Listen to Jarvis" }));
    await waitFor(() => {
      expect(within(voice).queryByRole("button", { name: "Set up voice" })).toBeNull();
    });
  });

  it("renames in place (Enter), keeps it chosen, puts focus on it and offers Undo; stock voices can't be renamed", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    expect(within(voice).queryByRole("button", { name: /Change Paul/ })).toBeNull();
    await change(voice, "Jarvis");
    fireEvent.click(await within(voice).findByRole("button", { name: "Rename Jarvis" }));
    const name = within(voice).getByRole("textbox", { name: "New name for Jarvis" });
    fireEvent.change(name, { target: { value: "Jay" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => {
      expect(t.c.seen("voice.rename_clone")[0]).toEqual({ id: "clone:jarvis", name: "Jay" });
    });
    const jay = await within(voice).findByRole("radio", { name: /Jay/ });
    await waitFor(() => {
      expect(jay).toHaveFocus();
    });
    expect(jay).toBeChecked();
    fireEvent.click(await undoToast(/Jay/));
    await waitFor(() => {
      expect(t.c.seen("voice.rename_clone")[1]).toEqual({ id: "clone:jay", name: "Jarvis" });
    });
  });

  it("Esc while renaming cancels the rename only (the sheet stays open)", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await change(voice, "Jarvis");
    fireEvent.click(await within(voice).findByRole("button", { name: "Rename Jarvis" }));
    const name = within(voice).getByRole("textbox", { name: "New name for Jarvis" });
    fireEvent.keyDown(name, { key: "Escape" });
    expect(within(voice).queryByRole("textbox", { name: "New name for Jarvis" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    expect(within(voice).getByRole("button", { name: "Rename Jarvis" })).toHaveFocus();
    expect(t.c.seen("voice.rename_clone")).toHaveLength(0);
  });

  it("a rename onto another voice's name is refused before Core is asked", async () => {
    const t = core();
    t.c.handle("voice.list_voices", () => ({
      voices: [JARVIS, { id: "clone:work", label: "Work", custom: true }, ...STOCK],
      default: "clone:jarvis",
    }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await change(voice, "Work");
    fireEvent.click(await within(voice).findByRole("button", { name: "Rename Work" }));
    const name = within(voice).getByRole("textbox", { name: "New name for Work" });
    fireEvent.change(name, { target: { value: "jarvis" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(await within(voice).findByText("You already have a voice called Jarvis.")).toBeInTheDocument();
    expect(t.c.seen("voice.rename_clone")).toHaveLength(0);
  });

  it("removing asks “This will: …” in its own block, then keeps the stock voices", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await change(voice, "Jarvis");
    fireEvent.click(await within(voice).findByRole("button", { name: "Remove Jarvis" }));
    const ask = within(voice).getByRole("group", { name: "This will: delete the voice Jarvis for good." });
    expect(t.c.seen("voice.delete_clone")).toHaveLength(0);
    fireEvent.keyDown(within(ask).getByRole("button", { name: "Keep it" }), { key: "Escape" });
    expect(within(voice).queryByRole("group", { name: /This will/ })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    fireEvent.click(within(voice).getByRole("button", { name: "Remove Jarvis" }));
    fireEvent.click(within(voice).getByRole("button", { name: "Delete Jarvis" }));
    await waitFor(() => {
      expect(t.c.seen("voice.delete_clone")[0]).toEqual({ id: "clone:jarvis" });
    });
    await waitFor(() => {
      expect(within(voice).queryByRole("radio", { name: /Jarvis/ })).toBeNull();
    });
    await allVoices(voice);
    expect(within(voice).getByRole("radio", { name: /Paul/ })).toBeInTheDocument();
    expect(within(voice).getByRole("radio", { name: /Emma/ })).toBeInTheDocument();
  });

  it("adds a voice from a file: the format from the file's type, focus on the new voice", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    const file = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], "recording", { type: "audio/mpeg" });
    const input = await within(voice).findByLabelText("Add a voice from a file");
    fireEvent.change(input, { target: { files: [file] } });
    const name = await within(voice).findByRole("textbox", { name: "Name the voice" });
    fireEvent.change(name, { target: { value: "Me" } });
    fireEvent.click(within(voice).getByRole("button", { name: "Add voice" }));
    await waitFor(() => {
      expect(t.c.seen("voice.create_clone")).toHaveLength(1);
    });
    // Creating is the one mutating voice call: it carries a request_id so a retry never makes it twice (X4).
    const { request_id: rid, ...sent } = t.c.seen("voice.create_clone")[0] as Obj;
    expect(sent).toEqual({ name: "Me", audio_b64: "UklGRg==", format: "mpeg", source: "upload", clean: false });
    expect(typeof rid).toBe("string");
    const me = await within(voice).findByRole("radio", { name: /Me/ });
    await waitFor(() => {
      expect(me).toHaveFocus();
    });
    expect(within(voice).getByRole("radio", { name: /Paul/ })).toBeInTheDocument();
  });

  it("adding under an existing voice's name asks “This will: replace …” first", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    const file = new File([new Uint8Array([1, 2, 3])], "me.wav", { type: "audio/wav" });
    fireEvent.change(await within(voice).findByLabelText("Add a voice from a file"), { target: { files: [file] } });
    fireEvent.change(await within(voice).findByRole("textbox", { name: "Name the voice" }), { target: { value: "Jarvis" } });
    fireEvent.click(within(voice).getByRole("button", { name: "Add voice" }));
    const ask = await within(voice).findByRole("group", { name: "This will: replace the voice Jarvis." });
    expect(t.c.seen("voice.create_clone")).toHaveLength(0);
    fireEvent.click(within(ask).getByRole("button", { name: "Replace Jarvis" }));
    await waitFor(() => {
      expect(t.c.seen("voice.create_clone")).toHaveLength(1);
    });
  });

  it("a voice Core can't read says so in plain words", async () => {
    const t = core();
    t.c.handle("voice.create_clone", () => ({ error: { code: "voice_create_failed", message: "unsupported audio format and ffmpeg unavailable for transcode" } }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    const file = new File([new Uint8Array([1, 2, 3])], "x.m4a", { type: "audio/x-m4a" });
    fireEvent.change(await within(voice).findByLabelText("Add a voice from a file"), { target: { files: [file] } });
    fireEvent.change(await within(voice).findByRole("textbox", { name: "Name the voice" }), { target: { value: "New" } });
    fireEvent.click(within(voice).getByRole("button", { name: "Add voice" }));
    expect(await within(voice).findByText("Cindro couldn't read that file. Try a WAV or MP3 clip.")).toBeInTheDocument();
  });

  it("reads Core's garbled stock labels as written, and leaves your own names alone", async () => {
    const t = core();
    t.c.handle("voice.list_voices", () => ({
      voices: [{ ...JARVIS, label: "Jarvis â\u0080\u0094 mine" }, { ...PAUL, label: "Paul â\u0080\u0094 neutral (EN)" }],
      default: "clone:jarvis",
    }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    expect(await within(voice).findByRole("radio", { name: "Paul — neutral (EN)" })).toBeInTheDocument();
    expect(within(voice).getByRole("radio", { name: /^Jarvis â\u0080\u0094 mine/ })).toBeInTheDocument();
  });

  it("choosing a voice that Core refuses goes back", async () => {
    const t = core();
    t.c.handle("voice.set_default", () => ({ error: { code: "save_failed", message: "disk full" } }));
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    await allVoices(voice);
    fireEvent.click(await within(voice).findByRole("radio", { name: /Paul/ }));
    expect(await within(voice).findByText("Cindro couldn't save that. Try again.")).toBeInTheDocument();
    expect(within(voice).getByRole("radio", { name: /Jarvis/ })).toBeChecked();
  });
});

describe("Quiet hours (modes)", () => {
  it("switches by hand at once; arrows move focus only; How long applies to the mode that's on, with its end time", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const now = await within(quiet).findByRole("radiogroup", { name: "Right now" });
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Normal" })).toBeChecked();
    });
    expect(within(quiet).queryByRole("radiogroup", { name: "How long" })).toBeNull();
    const normal = within(now).getByRole("radio", { name: "Normal" });
    normal.focus();
    fireEvent.keyDown(normal, { key: "ArrowRight" });
    fireEvent.keyDown(within(now).getByRole("radio", { name: "Focus" }), { key: "ArrowRight" });
    expect(t.c.seen("mode.set_override")).toHaveLength(0);
    t.c.handle("mode.set_override", () => t.c.defer());
    fireEvent.click(within(now).getByRole("radio", { name: "Focus" }));
    // Shown at once, before Core answers.
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Focus" })).toBeChecked();
    });
    act(() => {
      t.c.settle("mode.set_override", { mode: "focus", source: "manual", reason: "you turned it on", until: 0 });
    });
    // S01 made mode.set_override a mutating call: it carries a fresh request_id (FEATURES X4).
    expect(t.c.seen("mode.set_override")[0]).toEqual({ mode: "focus", request_id: expect.any(String) as string });
    const howLong = await within(quiet).findByRole("radiogroup", { name: "How long" });
    t.c.handle("mode.set_override", (p) => ({ mode: p.mode, source: "manual", reason: "you turned it on", until: Date.now() + 3_600_000 }));
    fireEvent.click(within(howLong).getByRole("radio", { name: "For an hour" }));
    await waitFor(() => {
      expect(t.c.seen("mode.set_override")[1]).toEqual({ mode: "focus", minutes: 60, request_id: expect.any(String) as string });
    });
    expect(await within(quiet).findByText(/until/)).toBeInTheDocument();
    fireEvent.click(within(now).getByRole("radio", { name: "Normal" }));
    await waitFor(() => {
      expect(t.c.seen("mode.clear_override")).toHaveLength(1);
    });
  });

  it("Normal during a scheduled time really goes back to normal (an override, not a clear)", async () => {
    const t = core();
    const end = Date.now() + 90 * 60_000;
    t.setActive({ mode: "sleep", source: "rule", reason: "scheduled", until: end });
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const now = await within(quiet).findByRole("radiogroup", { name: "Right now" });
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Sleep" })).toBeChecked();
    });
    expect(within(quiet).getByText(/Sleep · scheduled · until/)).toBeInTheDocument();
    fireEvent.click(within(now).getByRole("radio", { name: "Normal" }));
    await waitFor(() => {
      expect(t.c.seen("mode.set_override")).toHaveLength(1);
    });
    const sent = t.c.seen("mode.set_override")[0] as { mode: string; minutes: number };
    expect(sent.mode).toBe("normal");
    expect(sent.minutes).toBeGreaterThanOrEqual(89);
    expect(sent.minutes).toBeLessThanOrEqual(91);
    expect(t.c.seen("mode.clear_override")).toHaveLength(0);
  });

  it("a switch offers Undo, and a refused one goes back with Core's words next to it", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const now = await within(quiet).findByRole("radiogroup", { name: "Right now" });
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Normal" })).toBeChecked();
    });
    fireEvent.click(within(now).getByRole("radio", { name: "Sleep" }));
    fireEvent.click(await undoToast(/Sleep/));
    await waitFor(() => {
      expect(t.c.seen("mode.clear_override")).toHaveLength(1);
    });
    t.c.handle("mode.set_override", () => ({ error: { code: "bad_request", message: "no such mode: focus" } }));
    fireEvent.click(within(now).getByRole("radio", { name: "Focus" }));
    expect(await within(quiet).findByText("no such mode: focus")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Normal" })).toBeChecked();
    });
  });

  it("reads the times in plain words; Remove offers Undo, which puts the time back", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const times = await within(quiet).findByRole("list", { name: "Times" });
    expect(await within(times).findByText(/^Sleep · Mon–Fri ·/)).toBeInTheDocument();
    expect(within(times).getByText("Focus · when your phone says driving")).toBeInTheDocument();
    fireEvent.click(within(times).getByRole("button", { name: /^Remove Sleep · Mon–Fri/ }));
    await waitFor(() => {
      expect(t.c.seen("mode.rules.remove")[0]).toEqual({ id: "r1" });
    });
    // Focus moves to the time that is left, not out of the sheet.
    await waitFor(() => {
      expect(within(times).getByRole("button", { name: "Remove Focus · when your phone says driving" })).toHaveFocus();
    });
    fireEvent.click(await undoToast(/Sleep · Mon–Fri/));
    await waitFor(() => {
      expect(t.c.seen("mode.rules.set")[0]).toEqual({
        rule: { id: "r1", mode: "sleep", kind: "schedule", days: [1, 2, 3, 4, 5], start: "22:00", end: "07:00", enabled: true },
      });
    });
  });

  it("Add a time stays closed until asked; it refuses From = To and says no day means every day", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const open = await within(quiet).findByRole("button", { name: "Add a time" });
    expect(open).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(open);
    const add = await within(quiet).findByRole("group", { name: "Add a time" });
    expect(within(add).getByText("No day picked means every day.")).toBeInTheDocument();
    fireEvent.change(within(add).getByRole("combobox", { name: "Mode" }), { target: { value: "focus" } });
    const days = within(add).getByRole("group", { name: "Days" });
    fireEvent.click(within(days).getByRole("button", { name: "Sat" }));
    fireEvent.click(within(days).getByRole("button", { name: "Sun" }));
    fireEvent.change(within(add).getByLabelText("From"), { target: { value: "09:00" } });
    fireEvent.change(within(add).getByLabelText("To"), { target: { value: "09:00" } });
    expect(within(add).getByRole("button", { name: "Add" })).toBeDisabled();
    expect(within(add).getByText("From and To need to differ.")).toBeInTheDocument();
    fireEvent.change(within(add).getByLabelText("To"), { target: { value: "12:00" } });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(t.c.seen("mode.rules.set")).toHaveLength(1);
    });
    const rule = (t.c.seen("mode.rules.set")[0] as { rule: Obj }).rule;
    expect(rule).toMatchObject({ mode: "focus", kind: "schedule", days: [6, 7], start: "09:00", end: "12:00" });
    expect(rule.id).toEqual(expect.any(String));
    await waitFor(() => {
      expect(within(quiet).queryByRole("group", { name: "Add a time" })).toBeNull();
    });
    expect(within(quiet).getByRole("button", { name: "Add a time" })).toHaveFocus();
  });

  it("a refused time shows Core's words in the form", async () => {
    const t = core();
    t.c.handle("mode.rules.set", () => ({ error: { code: "bad_request", message: "a rule needs an id and an existing mode" } }));
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    fireEvent.click(await within(quiet).findByRole("button", { name: "Add a time" }));
    const add = await within(quiet).findByRole("group", { name: "Add a time" });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    expect(await within(add).findByText("a rule needs an id and an existing mode")).toBeInTheDocument();
  });

  it("New mode stays closed until asked, then defines a mode", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    fireEvent.click(await within(quiet).findByRole("button", { name: "New mode" }));
    const add = await within(quiet).findByRole("group", { name: "New mode" });
    fireEvent.change(within(add).getByRole("textbox", { name: "Mode name" }), { target: { value: "Deep work" } });
    fireEvent.click(within(add).getByRole("radio", { name: "Only urgent things" }));
    fireEvent.click(within(add).getByRole("button", { name: "Add mode" }));
    await waitFor(() => {
      expect(t.c.seen("mode.define")[0]).toEqual({ mode: { name: "deep_work", label: "Deep work", allow_from: "critical" } });
    });
  });

  it("a new mode's name: Normal is refused, any script is fine, an existing name asks first", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    fireEvent.click(await within(quiet).findByRole("button", { name: "New mode" }));
    const add = await within(quiet).findByRole("group", { name: "New mode" });
    const name = within(add).getByRole("textbox", { name: "Mode name" });
    const go = within(add).getByRole("button", { name: "Add mode" });
    fireEvent.change(name, { target: { value: "Normal!" } });
    expect(go).toBeDisabled();
    fireEvent.change(name, { target: { value: "!!" } });
    expect(go).toBeDisabled();
    fireEvent.change(name, { target: { value: "Тишина" } });
    expect(go).toBeEnabled();
    fireEvent.change(name, { target: { value: "focus" } });
    fireEvent.click(go);
    const ask = await within(add).findByRole("group", { name: "This will: change your Focus mode." });
    expect(t.c.seen("mode.define")).toHaveLength(0);
    fireEvent.click(within(ask).getByRole("button", { name: "Change Focus" }));
    await waitFor(() => {
      expect(t.c.seen("mode.define")).toHaveLength(1);
    });
  });

  it("Say it instead hands a whole sentence to Cindro", async () => {
    const t = core();
    const { panel, history } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    fireEvent.click(await within(quiet).findByRole("button", { name: /Say it instead/ }));
    await waitFor(() => {
      expect(history.location.pathname).toBe("/team/exec");
    });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => {
      expect(box).toHaveValue("Keep me quiet on weekdays after 10 pm.");
    });
  });
});

describe("Notifications", () => {
  it("background news goes to Core as wake_notify, with Undo", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const n = await section(panel, "Notifications");
    const group = within(n).getByRole("radiogroup", { name: "When Cindro finishes something in the background" });
    await waitFor(() => {
      expect(within(group).getByRole("radio", { name: "Stay quiet" })).toBeChecked();
    });
    fireEvent.click(within(group).getByRole("radio", { name: "Ping me" }));
    await waitFor(() => {
      expect(t.c.seen("settings.set")[0]).toEqual({ patch: { wake_notify: "ping" } });
    });
    fireEvent.click(await undoToast(/Ping me/));
    await waitFor(() => {
      expect(t.c.seen("settings.set")[1]).toEqual({ patch: { wake_notify: "silent" } });
    });
  });

  it("a refused change goes back and says why next to the choice", async () => {
    const t = core({ set: () => ({ error: { code: "bad_request", message: "wake_notify must be silent, ping or always" } }) });
    const { panel } = await you(t.c);
    const n = await section(panel, "Notifications");
    const group = within(n).getByRole("radiogroup", { name: "When Cindro finishes something in the background" });
    await waitFor(() => {
      expect(within(group).getByRole("radio", { name: "Stay quiet" })).toBeChecked();
    });
    fireEvent.click(within(group).getByRole("radio", { name: "Always tell me" }));
    expect(await within(n).findByText("wake_notify must be silent, ping or always")).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "Stay quiet" })).toBeChecked();
  });

  it("this device's own switch is under More, stays on this device, and its words toggle it", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const extra = await more(panel);
    const sw = within(extra).getByRole("switch", { name: "Show notifications on this device" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(extra).getByText("Show notifications on this device"));
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "false");
    });
    expect(localStorage.getItem("cindro.notify.desktop")).toBe("off");
    expect(t.c.seen("settings.set")).toHaveLength(0);
  });
});

describe("Lock (auth_lock_enabled), in Safety", () => {
  const SW = "Ask for my phone and fingerprint to open Cindro on your computer";

  it("turning it off waits for your fingerprint, then lands when Core applies it", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: SW });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-busy", "true");
    });
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { auth_lock_enabled: false } });
    t.lockOff();
    act(() => {
      t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: true, method: "settings.set" });
    });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "false");
    });
  });

  it("turning it on applies at once, with no wait", async () => {
    const t = core();
    t.lockOff();
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: SW });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "false");
    });
    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    expect(sw).not.toHaveAttribute("aria-busy");
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { auth_lock_enabled: true } });
  });

  it("with no recovery PIN, says so with a way to set one; a refusal says it didn't change", async () => {
    const t = core({ set: () => ({ error: { code: "independent_authorization_required", message: "Set a recovery PIN first." } }) });
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: SW });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    fireEvent.click(sw);
    expect(await within(safety).findByText(/Set a recovery PIN first/)).toBeInTheDocument();
    expect(within(safety).getAllByRole("button", { name: "Set a recovery PIN" }).length).toBeGreaterThan(0);
  });

  it("once Core has applied it, the switch follows what Core says again", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: SW });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-busy", "true");
    });
    // Core applied the change, but by the time it is read again another client turned it back on.
    act(() => {
      t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: true, method: "settings.set" });
    });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    expect(sw).not.toHaveAttribute("aria-busy");
  });
});

describe("search reaches the You sections", () => {
  it("a hit opens You with that section focused", async () => {
    const t = core();
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    fireEvent.change(within(d).getByRole("searchbox", { name: "Search settings" }), { target: { value: "quiet" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Quiet hours/ }));
    const panel = await within(d).findByRole("region", { name: "You" });
    await waitFor(() => {
      expect(within(panel).getByRole("region", { name: "Quiet hours" })).toHaveFocus();
    });
  });
});
