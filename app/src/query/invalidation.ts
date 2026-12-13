/**
 * Events win over polling (ARCHITECTURE 5.2): each Core event invalidates the queries it
 * changes. A reconnect may have missed events, so it invalidates everything on screen.
 *
 * Only names Core really sends are listed (daemon/src: broadcastAdminEvent, plus the
 * `ui.manifest.changed` and `tui.layout.changed` frames ControlServer builds directly).
 */
import type { QueryClient } from "@tanstack/react-query";
import type { CoreEvent, LinkState } from "../protocol/link/CoreLink";
import { qk, type QueryKeyName } from "./keys";

export const INVALIDATION: Readonly<Record<string, readonly QueryKeyName[]>> = {
  "bots.changed": ["bots"],
  "devices.changed": ["devices"],
  "policy.changed": ["policy"],
  "models.changed": ["models"],
  "memory.changed": ["memory"],
  "notes.changed": ["notes"],
  "ui.prefs.changed": ["prefs"],
  "profile.changed": ["profile"],
  "mode.changed": ["mode"],
  "proactive.changed": ["proactive"],
  "workspace.changed": ["workspace"],
  "workspace.roots.changed": ["workspace"],
  "workspace.folders.changed": ["workspace"],
  "job.changed": ["jobs"],
  "coding.changed": ["coding"],
  "desktop.changed": ["desktop"],
  "onboarding.changed": ["onboarding"],
  "auth.health": ["auth"],
  "phone.calls.settings.changed": ["phoneSettings"],
  "ui.manifest.changed": ["manifest"],
  "tui.layout.changed": ["tuiLayout"],
};

export function invalidationFor(event: string): readonly (readonly string[])[] {
  return (INVALIDATION[event] ?? []).map((name) => qk[name]());
}

interface EventSource {
  onEvent(fn: (e: CoreEvent) => void): () => void;
  onState(fn: (s: LinkState) => void): () => void;
}

/** Wire a link to a query client; returns the stop function. */
export function attachInvalidation(link: EventSource, client: QueryClient): () => void {
  let everConnected = false;
  let dropped = false;
  const offEvent = link.onEvent((e) => {
    for (const queryKey of invalidationFor(e.event)) void client.invalidateQueries({ queryKey });
  });
  const offState = link.onState((s) => {
    if (s !== "connected") {
      if (everConnected) dropped = true;
      return;
    }
    if (everConnected && dropped) void client.invalidateQueries();
    everConnected = true;
    dropped = false;
  });
  return () => {
    offEvent();
    offState();
  };
}
