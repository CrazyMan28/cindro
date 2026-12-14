/**
 * P01: Settings › You. Names, Look (theme, detail and motion on `ui.prefs`, applied to <html> and
 * followed from another client), the voice library, quiet hours (Core's modes), notifications and
 * the open-Cindro lock (a security key: turning it off waits for your fingerprint).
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
  id: "clone_jarvis",
  label: "Jarvis",
  custom: true,
  is_default: true,
};
const PAUL = {
  id: "en_paul_neutral",
  label: "Paul — neutral (EN)",
  custom: false,
};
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
  let voices: Obj[] = [JARVIS, PAUL];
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
  c.handle("settings.get", () => ({
    api_keys_set: {},
    user_name: "Sam",
    assistant_name: "Nova",
    wake_notify: "silent",
    auth_lock_enabled: lock,
  }));
  c.handle("settings.set", (p) => {
    if (opts.set) return opts.set(p);
    const patch = p.patch as Obj;
    if (patch.auth_lock_enabled === true) lock = true;
    return { ok: true };
  });
  c.handle("ui.prefs.get", () => prefs);
  c.handle("ui.prefs.set", (p) => {
    prefs = { ...prefs, ...p, rev: Number(prefs.rev) + 1 };
    return prefs;
  });
  c.handle("voice.list_voices", () => ({
    voices,
    default: voices.find((v) => v.is_default)?.id ?? "clone_jarvis",
  }));
  c.handle("voice.set_default", (p) => ({
    ok: true,
    default: p.voice,
    voices,
  }));
  c.handle("voice.preview_clone", () =>
    opts.preview
      ? opts.preview()
      : { audio_b64: "UklGRg==", mime: "audio/wav" },
  );
  c.handle("voice.rename_clone", (p) => {
    voices = voices.map((v) => (v.id === p.id ? { ...v, label: p.name } : v));
    return { ok: true, voices };
  });
  c.handle("voice.delete_clone", (p) => {
    voices = voices.filter((v) => v.id !== p.id);
    return { ok: true, voices };
  });
  c.handle("voice.create_clone", (p) => {
    const v = {
      id: `clone_${String(p.name).toLowerCase()}`,
      label: p.name,
      custom: true,
    };
    voices = [v, ...voices];
    return { voice: v, voices };
  });
  c.handle("mode.list", () => ({
    modes: [
      { name: "normal", label: "Normal", allow_from: "normal" },
      { name: "focus", label: "Focus", allow_from: "high" },
      { name: "sleep", label: "Sleep", allow_from: "critical" },
    ],
    rules: [
      {
        id: "r1",
        mode: "sleep",
        kind: "schedule",
        days: [1, 2, 3, 4, 5],
        start_min: 1320,
        end_min: 420,
        enabled: true,
      },
      {
        id: "r2",
        mode: "focus",
        kind: "signal",
        signal: "driving",
        days: [],
        start_min: -1,
        end_min: -1,
        enabled: true,
      },
    ],
  }));
  c.handle("mode.get_active", () => active);
  c.handle("mode.set_override", (p) => {
    active = { mode: p.mode, label: "Focus", source: "manual" };
    return active;
  });
  c.handle("mode.clear_override", () => {
    active = { mode: "normal", source: "default" };
    return active;
  });
  c.handle("mode.rules.set", () => ({ ok: true }));
  c.handle("mode.rules.remove", () => ({ ok: true }));
  c.handle("mode.define", () => ({ ok: true }));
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

async function you(c: FakeCore) {
  const r = open("/home?sheet=you", c);
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "You" });
  return { ...r, d, panel };
}

const section = async (panel: HTMLElement, name: string) =>
  within(panel).findByRole("region", { name });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.motion;
  vi.restoreAllMocks();
});

describe("Look (ui.prefs)", () => {
  it("theme, detail and motion go to Core and apply to the page", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    const theme = within(look).getByRole("radiogroup", { name: "Theme" });
    await waitFor(() => {
      expect(within(theme).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(theme).getByRole("radio", { name: "Light" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("light");
    });
    expect(t.c.seen("ui.prefs.set")[0]).toEqual({ theme: "light" });

    fireEvent.click(
      within(
        within(look).getByRole("radiogroup", { name: "Detail" }),
      ).getByRole("radio", { name: "Detailed" }),
    );
    await waitFor(() => {
      expect(t.c.seen("ui.prefs.set")[1]).toEqual({ detail: "detailed" });
    });

    fireEvent.click(
      within(
        within(look).getByRole("radiogroup", { name: "Motion" }),
      ).getByRole("radio", { name: "Reduced" }),
    );
    await waitFor(() => {
      expect(document.documentElement.dataset.motion).toBe("reduced");
    });
    expect(t.c.seen("ui.prefs.set")[2]).toEqual({ motion: "reduced" });
  });

  it("follows a change made on another client", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("dark");
    });
    t.setPrefs({
      theme: "system",
      motion: "reduced",
      detail: "detailed",
      rev: 9,
    });
    act(() => {
      t.c.emit("ui.prefs.changed", {
        theme: "system",
        motion: "reduced",
        detail: "detailed",
        rev: 9,
      });
    });
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("system");
    });
    expect(document.documentElement.dataset.motion).toBe("reduced");
    await waitFor(() => {
      expect(
        within(look).getByRole("radio", { name: "Detailed" }),
      ).toBeChecked();
    });
  });

  it("rolls back and says why when Core refuses", async () => {
    const t = core();
    t.c.handle("ui.prefs.set", () => ({
      error: { code: "bad_request", message: "Choose Dark, Light or System." },
    }));
    const { panel } = await you(t.c);
    const look = await section(panel, "Look");
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
    fireEvent.click(within(look).getByRole("radio", { name: "Light" }));
    expect(
      await within(look).findByText("Choose Dark, Light or System."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(look).getByRole("radio", { name: "Dark" })).toBeChecked();
    });
  });
});

describe("Names", () => {
  it("shows Core's names and saves a change on Enter", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const names = await section(panel, "Names");
    const mine = within(names).getByRole("textbox", { name: "Your name" });
    await waitFor(() => {
      expect(mine).toHaveValue("Sam");
    });
    expect(within(names).getByRole("textbox", { name: "My name" })).toHaveValue(
      "Nova",
    );
    fireEvent.change(mine, { target: { value: "Sasha" } });
    fireEvent.keyDown(mine, { key: "Enter" });
    await waitFor(() => {
      expect(t.c.seen("settings.set")[0]).toEqual({
        patch: { user_name: "Sasha" },
      });
    });
    expect(await within(names).findByText("Saved")).toBeInTheDocument();
  });

  it("does not send an unchanged or empty name", async () => {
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
  });
});

describe("Voice", () => {
  it("lists your voices first, marks the default and changes it", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    const group = await within(voice).findByRole("radiogroup", {
      name: "Cindro speaks with",
    });
    const radios = within(group).getAllByRole("radio");
    expect(
      radios.map(
        (r) => r.getAttribute("aria-label") ?? r.closest("label")?.textContent,
      ),
    ).toEqual([expect.stringMatching(/Jarvis/), expect.stringMatching(/Paul/)]);
    expect(within(group).getByRole("radio", { name: /Jarvis/ })).toBeChecked();
    fireEvent.click(within(group).getByRole("radio", { name: /Paul/ }));
    await waitFor(() => {
      expect(t.c.seen("voice.set_default")[0]).toEqual({
        voice: "en_paul_neutral",
      });
    });
  });

  it("Listen plays Core's sample", async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    fireEvent.click(
      await within(voice).findByRole("button", { name: "Listen to Jarvis" }),
    );
    await waitFor(() => {
      expect(play).toHaveBeenCalled();
    });
    expect(t.c.seen("voice.preview_clone")[0]).toEqual({
      voice: "clone_jarvis",
    });
  });

  it("with no voice set up, Listen shows the honest Set up voice card", async () => {
    const t = core({
      preview: () => ({
        error: { code: "no_voice_key", message: "Add a voice key first." },
      }),
    });
    const { panel, history } = await you(t.c);
    const voice = await section(panel, "Voice");
    fireEvent.click(
      await within(voice).findByRole("button", { name: "Listen to Jarvis" }),
    );
    const fix = await within(voice).findByRole("button", {
      name: "Set up voice",
    });
    fireEvent.click(fix);
    await waitFor(() => {
      expect(history.location.pathname).toBe("/team/exec");
    });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => {
      expect(box).toHaveValue("Help me with Voice: ");
    });
  });

  it("renames and removes your own voices in place; stock voices have neither", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    expect(
      within(voice).queryByRole("button", { name: /Rename Paul/ }),
    ).toBeNull();
    fireEvent.click(
      await within(voice).findByRole("button", { name: "Rename Jarvis" }),
    );
    const name = within(voice).getByRole("textbox", {
      name: "New name for Jarvis",
    });
    fireEvent.change(name, { target: { value: "Jay" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => {
      expect(t.c.seen("voice.rename_clone")[0]).toEqual({
        id: "clone_jarvis",
        name: "Jay",
      });
    });
    fireEvent.click(
      await within(voice).findByRole("button", { name: "Remove Jay" }),
    );
    expect(t.c.seen("voice.delete_clone")).toHaveLength(0);
    fireEvent.click(
      within(voice).getByRole("button", { name: "Yes, remove Jay" }),
    );
    await waitFor(() => {
      expect(t.c.seen("voice.delete_clone")[0]).toEqual({ id: "clone_jarvis" });
    });
    await waitFor(() => {
      expect(within(voice).queryByRole("radio", { name: /Jay/ })).toBeNull();
    });
  });

  it("adds a voice from a file", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const voice = await section(panel, "Voice");
    const file = new File(
      [new Uint8Array([0x52, 0x49, 0x46, 0x46])],
      "me.wav",
      { type: "audio/wav" },
    );
    fireEvent.change(
      await within(voice).findByLabelText("Add a voice from a file"),
      { target: { files: [file] } },
    );
    const name = await within(voice).findByRole("textbox", {
      name: "Name the voice",
    });
    fireEvent.change(name, { target: { value: "Me" } });
    fireEvent.click(within(voice).getByRole("button", { name: "Add voice" }));
    await waitFor(() => {
      expect(t.c.seen("voice.create_clone")).toHaveLength(1);
    });
    // Creating is the one mutating voice call: it carries a request_id so a retry never makes it twice (X4).
    const { request_id: rid, ...sent } = t.c.seen(
      "voice.create_clone",
    )[0] as Obj;
    expect(sent).toEqual({
      name: "Me",
      audio_b64: "UklGRg==",
      format: "wav",
      source: "upload",
      clean: false,
    });
    expect(typeof rid).toBe("string");
    expect(
      await within(voice).findByRole("radio", { name: /Me/ }),
    ).toBeInTheDocument();
  });
});

describe("Quiet hours (modes)", () => {
  it("shows what's on now and switches modes by hand", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const now = await within(quiet).findByRole("radiogroup", {
      name: "Right now",
    });
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Normal" })).toBeChecked();
    });
    fireEvent.click(within(quiet).getByRole("radio", { name: "For an hour" }));
    fireEvent.click(within(now).getByRole("radio", { name: "Focus" }));
    await waitFor(() => {
      expect(t.c.seen("mode.set_override")[0]).toEqual({
        mode: "focus",
        minutes: 60,
      });
    });
    t.setActive({ mode: "focus", label: "Focus", source: "manual" });
    act(() => {
      t.c.emit("mode.changed", { mode: "focus", source: "manual" });
    });
    await waitFor(() => {
      expect(within(now).getByRole("radio", { name: "Focus" })).toBeChecked();
    });
    fireEvent.click(within(now).getByRole("radio", { name: "Normal" }));
    await waitFor(() => {
      expect(t.c.seen("mode.clear_override")).toHaveLength(1);
    });
  });

  it("reads the times in plain words and removes one", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    expect(
      await within(quiet).findByText("Sleep · Mon–Fri · 22:00–07:00"),
    ).toBeInTheDocument();
    expect(
      within(quiet).getByText("Focus · when your phone says driving"),
    ).toBeInTheDocument();
    fireEvent.click(
      within(quiet).getByRole("button", {
        name: "Remove Sleep · Mon–Fri · 22:00–07:00",
      }),
    );
    await waitFor(() => {
      expect(t.c.seen("mode.rules.remove")[0]).toEqual({ id: "r1" });
    });
  });

  it("adds a time", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const add = await within(quiet).findByRole("group", { name: "Add a time" });
    fireEvent.change(within(add).getByRole("combobox", { name: "Mode" }), {
      target: { value: "focus" },
    });
    fireEvent.click(within(add).getByRole("button", { name: "Sat" }));
    fireEvent.click(within(add).getByRole("button", { name: "Sun" }));
    fireEvent.change(within(add).getByLabelText("From"), {
      target: { value: "09:00" },
    });
    fireEvent.change(within(add).getByLabelText("To"), {
      target: { value: "12:00" },
    });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(t.c.seen("mode.rules.set")).toHaveLength(1);
    });
    const rule = (t.c.seen("mode.rules.set")[0] as { rule: Obj }).rule;
    expect(rule).toMatchObject({
      mode: "focus",
      kind: "schedule",
      days: [6, 7],
      start: "09:00",
      end: "12:00",
    });
    expect(rule.id).toEqual(expect.any(String));
  });

  it("defines a new mode", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const quiet = await section(panel, "Quiet hours");
    const add = await within(quiet).findByRole("group", { name: "New mode" });
    fireEvent.change(within(add).getByRole("textbox", { name: "Mode name" }), {
      target: { value: "Deep work" },
    });
    fireEvent.click(
      within(add).getByRole("radio", { name: "Only urgent things" }),
    );
    fireEvent.click(within(add).getByRole("button", { name: "Add mode" }));
    await waitFor(() => {
      expect(t.c.seen("mode.define")[0]).toEqual({
        mode: { name: "deep_work", label: "Deep work", allow_from: "critical" },
      });
    });
  });
});

describe("Notifications", () => {
  it("background news goes to Core as wake_notify", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const n = await section(panel, "Notifications");
    const group = within(n).getByRole("radiogroup", {
      name: "When Cindro finishes something in the background",
    });
    await waitFor(() => {
      expect(
        within(group).getByRole("radio", { name: "Stay quiet" }),
      ).toBeChecked();
    });
    fireEvent.click(within(group).getByRole("radio", { name: "Ping me" }));
    await waitFor(() => {
      expect(t.c.seen("settings.set")[0]).toEqual({
        patch: { wake_notify: "ping" },
      });
    });
  });

  it("this computer's own switch stays on this device", async () => {
    const t = core();
    const { panel } = await you(t.c);
    const n = await section(panel, "Notifications");
    const sw = within(n).getByRole("switch", {
      name: "Show notifications on this computer",
    });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "false");
    });
    expect(localStorage.getItem("cindro.notify.desktop")).toBe("off");
    expect(t.c.seen("settings.set")).toHaveLength(0);
  });
});

describe("Lock (auth_lock_enabled)", () => {
  it("turning it off waits for your fingerprint, then lands when Core applies it", async () => {
    const t = core({ set: () => AWAIT });
    const { panel } = await you(t.c);
    const lock = await section(panel, "Lock");
    const sw = await within(lock).findByRole("switch", {
      name: "Ask for my phone and fingerprint to open Cindro",
    });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "true");
    });
    fireEvent.click(sw);
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-busy", "true");
    });
    expect(t.c.seen("settings.set")[0]).toEqual({
      patch: { auth_lock_enabled: false },
    });
    t.lockOff();
    act(() => {
      t.c.emit("security.configuration_applied", {
        approval_id: "sec_1",
        ok: true,
        method: "settings.set",
      });
    });
    await waitFor(() => {
      expect(sw).toHaveAttribute("aria-checked", "false");
    });
  });
});

describe("search reaches the You sections", () => {
  it("a hit opens You with that section focused", async () => {
    const t = core();
    open("/home?sheet=safety", t.c);
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    fireEvent.change(
      within(d).getByRole("searchbox", { name: "Search settings" }),
      { target: { value: "quiet" } },
    );
    fireEvent.click(
      await within(d).findByRole("button", { name: /^Quiet hours/ }),
    );
    const panel = await within(d).findByRole("region", { name: "You" });
    await waitFor(() => {
      expect(
        within(panel).getByRole("region", { name: "Quiet hours" }),
      ).toHaveFocus();
    });
  });
});

describe("What Cindro knows about you (P08)", () => {
  /** Params as sent, without the request id a non-repeatable call carries. */
  const sent = (c: FakeCore, m: string) => c.seen(m).map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "request_id")));

  const LIFE = (id: string, text: string, kind: string): Obj => ({
    id, text, kind, tags: [], created: 1, updated: 1, layer: "semantic", domain: "", owner: "exec",
    shared: true, pinned: false, state: "active", provenance: "user", confidence: 1,
  });
  function withMemory(t: ReturnType<typeof core>, settings: Obj = { retention_days: 0, never_store: ["salary"], embeddings: false, epochs: { s_x: 3 } }) {
    t.c.handle("memory.life", () => ({ life: { preference: [LIFE("m1", "Likes oat milk", "preference")], goal: [LIFE("m2", "Run a marathon", "goal")] } }));
    t.c.handle("memory.life.set", () => ({ id: "m9" }));
    t.c.handle("memory.settings.get", () => settings);
    t.c.handle("memory.settings.set", () => ({ ...settings, worker_workspaces: { s_w: { directory: "/home/sam/work" } } }));
    t.c.handle("memory.export", () => ({ version: 2, exported_at: 1, memories: [LIFE("m1", "Likes oat milk", "preference")], episodes: [] }));
    return t;
  }

  it("shows the life profile by kind, in words, with no ids", async () => {
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    expect(await within(sec).findByRole("heading", { name: "What you like" })).toBeInTheDocument();
    expect(within(sec).getByText("Likes oat milk")).toBeInTheDocument();
    expect(within(sec).getByRole("heading", { name: "Your goals" })).toBeInTheDocument();
    expect(sec.textContent).not.toMatch(/m1|preference|epochs/);
  });

  it("Change replaces a line (memory.life.set with replaces); Add adds one of a kind", async () => {
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const row = (await within(sec).findByText("Likes oat milk")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Change" }));
    fireEvent.change(within(row).getByRole("textbox", { name: "What you like" }), { target: { value: "Likes soy milk" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(t.c, "memory.life.set")).toEqual([{ text: "Likes soy milk", kind: "preference", replaces: "m1" }]); });
    fireEvent.click(within(sec).getByRole("button", { name: "Add one to Your goals" }));
    fireEvent.change(within(sec).getByRole("textbox", { name: "Your goals" }), { target: { value: "Learn Portuguese" } });
    fireEvent.click(within(sec).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(t.c, "memory.life.set").at(-1)).toEqual({ text: "Learn Portuguese", kind: "goal" }); });
  });

  it("Change and Add can be undone: Undo puts the old line back, or forgets the new one", async () => {
    const t = withMemory(core());
    t.c.handle("memory.remove", () => ({ ok: true }));
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const row = (await within(sec).findByText("Likes oat milk")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Change" }));
    fireEvent.change(within(row).getByRole("textbox", { name: "What you like" }), { target: { value: "Likes soy milk" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(t.c, "memory.life.set").at(-1)).toEqual({ text: "Likes oat milk", kind: "preference", replaces: "m9" }); });
    fireEvent.click(within(sec).getByRole("button", { name: "Add one to Your goals" }));
    fireEvent.change(within(sec).getByRole("textbox", { name: "Your goals" }), { target: { value: "Learn Portuguese" } });
    fireEvent.click(within(sec).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(t.c, "memory.life.set").at(-1)).toEqual({ text: "Learn Portuguese", kind: "goal" }); });
    const undos = await screen.findAllByRole("button", { name: "Undo" });
    fireEvent.click(undos.at(-1) as HTMLElement);
    await waitFor(() => { expect(t.c.seen("memory.remove")).toEqual([{ id: "m9" }]); });
  });

  it("Never keep: Undo puts the words back as they were", async () => {
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const list = await within(sec).findByRole("list", { name: "Never keep" });
    fireEvent.click(within(list).getByRole("button", { name: "Remove salary" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set")).toEqual([{ never_store: [] }]); });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set").at(-1)).toEqual({ never_store: ["salary"] }); });
  });

  it("Forget what bots learned after: a shorter time says what goes, then sets retention_days", async () => {
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const group = await within(sec).findByRole("radiogroup", { name: "Forget what bots learned after" });
    expect(within(group).getByRole("radio", { name: "Never" })).toBeChecked();
    fireEvent.click(within(group).getByRole("radio", { name: "30 days" }));
    expect(within(sec).getByText("This will: forget what bots learned more than 30 days ago, now and from then on. What you told it, and anything on top, stays.")).toBeInTheDocument();
    expect(t.c.seen("memory.settings.set")).toHaveLength(0);
    fireEvent.click(within(sec).getByRole("button", { name: "Forget after 30 days" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set")).toEqual([{ retention_days: 30 }]); });
    expect(document.body.textContent).not.toContain("/home/sam");
  });

  it("Forget after: a longer time applies at once; a shorter one than now asks first", async () => {
    const t = withMemory(core(), { retention_days: 90, never_store: [] });
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const group = await within(sec).findByRole("radiogroup", { name: "Forget what bots learned after" });
    await waitFor(() => { expect(within(group).getByRole("radio", { name: "90 days" })).toBeChecked(); });
    fireEvent.click(within(group).getByRole("radio", { name: "1 year" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set")).toEqual([{ retention_days: 365 }]); });
    expect(within(sec).queryByText(/This will:/)).toBeNull();
    fireEvent.click(within(group).getByRole("radio", { name: "30 days" }));
    expect(within(sec).getByText(/This will: forget what bots learned more than 30 days ago/)).toBeInTheDocument();
    expect(t.c.seen("memory.settings.set")).toHaveLength(1);
  });

  it("Never keep: words Cindro never remembers, added and removed", async () => {
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    const list = await within(sec).findByRole("list", { name: "Never keep" });
    expect(within(list).getByText("salary")).toBeInTheDocument();
    fireEvent.change(within(sec).getByRole("textbox", { name: "Never keep anything with" }), { target: { value: "passport" } });
    fireEvent.click(within(sec).getByRole("button", { name: "Add word" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set")).toEqual([{ never_store: ["salary", "passport"] }]); });
    fireEvent.click(within(list).getByRole("button", { name: "Remove salary" }));
    await waitFor(() => { expect(t.c.seen("memory.settings.set").at(-1)).toEqual({ never_store: [] }); });
  });

  it("Save a copy of all memories downloads Core's export, sent with no request id", async () => {
    const save = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
    const t = withMemory(core());
    const { panel } = await you(t.c);
    const sec = await section(panel, "What Cindro knows about you");
    fireEvent.click(await within(sec).findByRole("button", { name: "Save a copy of all memories" }));
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1); });
    expect(t.c.seen("memory.export")).toEqual([{}]);
  });
});
