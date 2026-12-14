/**
 * S11 test fakes: a FakeCore shaped like a live jarvisd's v2 onboarding (PLAN S11 build notes)
 * and the app opened on it. Shared by the setup flow tests.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { App } from "../../src/app";
import { FakeCore, FakeLink } from "../../src/protocol/link/FakeLink";
import { memoryStore } from "../../src/protocol/outbox";
import { type Obj, setupHandlers, state } from "./setupData";

export * from "./setupData";

export function core(initial: Obj = state(), history: Obj[] = []) {
  let st = initial;
  const c = new FakeCore();
  const set = (next: Obj) => { st = next; return st; };
  for (const [method, fn] of Object.entries(setupHandlers(() => st, set, history))) c.handle(method, fn);
  return { c, set, get: () => st };
}

export function open(path: string, c: FakeCore | null, opts: { strict?: boolean; width?: number } = {}) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: opts.width ?? 1280 });
  window.dispatchEvent(new Event("resize"));
  const outbox = memoryStore();
  const link = c ? new FakeLink(c, { outbox }) : null;
  const history = createMemoryHistory({ initialEntries: [path] });
  const app = createElement(App, { link, history });
  const view = render(opts.strict ? createElement(StrictMode, null, app) : app);
  return { link: link as FakeLink, history, outbox, view };
}
