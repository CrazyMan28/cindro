/**
 * Events win over polling (ARCHITECTURE 5.2): each Core event invalidates the queries it
 * changes. A reconnect may have missed events, so it invalidates everything on screen.
 *
 * Only names Core really sends are listed (daemon/src: broadcastAdminEvent, plus the
 * `ui.manifest.changed` and `tui.layout.changed` frames ControlServer builds directly).
 *
 * `job.changed` is not listed: it fires on every status line, and the store's jobs slice
 * (store/ingest.ts) carries the row itself. A jobs query (history) refetches on reconnect.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { CoreEvent, LinkState } from "../protocol/link/CoreLink";
import { qk, type QueryKeyName } from "./keys";

export const INVALIDATION: Readonly<Record<string, readonly QueryKeyName[]>> = {
  "bots.changed": ["bots"],
  "devices.changed": ["devices"],
  "policy.changed": ["policy", "safety"],
  "models.changed": ["models"],
  "memory.changed": ["memory", "memoryMore", "memoryChatAll"],
  "context.meter": ["memoryChatAll"],
  "context.compacted": ["memoryChatAll"],
  "notes.changed": ["notes"],
  "ui.prefs.changed": ["prefs"],
  "profile.changed": ["profile"],
  "mode.changed": ["mode"],
  "proactive.changed": ["proactive"],
  "workspace.changed": ["workspace"],
  "action.updated": ["actions"],
  "workspace.roots.changed": ["workspace"],
  "workspace.folders.changed": ["workspace"],
  "workspace.conflict.detected": ["workspace"],
  "coding.changed": ["coding"],
  "desktop.changed": ["desktop"],
  "onboarding.changed": ["onboarding"],
  "security.configuration_applied": ["coreSettings", "connected", "policy", "safety", "vault", "models", "hooks"],
  "auth.health": ["auth"],
  "auth.chatgpt.login": ["auth"],
  "auth.claude.login": ["auth"],
  "usage.chatgpt.limits": ["chatgptLimits"],
  "phone.calls.settings.changed": ["phoneSettings"],
  "phone.call.changed": ["calls"],
  // A new review reaches every device only as a notify.event (kind "review").
  "notify.event": ["notify", "reviews"],
  "inbox.message": ["inbox"],
  "inbox.delivered": ["inbox"],
  "ui.manifest.changed": ["manifest", "commands"],
  "tui.layout.changed": ["tuiLayout"],
};

export function invalidationFor(event: string): readonly (readonly string[])[] {
  return (INVALIDATION[event] ?? []).map((name) => (qk[name] as () => readonly string[])());
}

interface EventSource {
  readonly state: LinkState;
  onEvent(fn: (e: CoreEvent) => void): () => void;
  onState(fn: (s: LinkState) => void): () => void;
}

/** Wire a link to a query client; returns the stop function. */
export function attachInvalidation(link: EventSource, client: QueryClient): () => void {
  // onState does not replay the current state: a link already connected counts as the first connect.
  let everConnected = link.state === "connected";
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
