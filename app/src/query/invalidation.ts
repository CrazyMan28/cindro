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

/** The key names that take no argument: an event invalidates a whole root, never one id. */
export type RootKeyName = { [K in QueryKeyName]: Parameters<(typeof qk)[K]>["length"] extends 0 ? K : never }[QueryKeyName];

export const INVALIDATION: Readonly<Record<string, readonly RootKeyName[]>> = {
  // S10: Core makes a bot's standing chat with it; Ask's chat list routes chats by it.
  "bots.changed": ["bots", "panels", "sessions"],
  // ControlServer::broadcastSessionOpened: a new chat is in Ask's chat list at once.
  "session.opened": ["sessions"],
  "devices.changed": ["devices"],
  "policy.changed": ["policy", "safety"],
  "models.changed": ["models"],
  "memory.changed": ["memory", "search"],
  "notes.changed": ["notes"],
  "ui.prefs.changed": ["prefs"],
  // P02: a bot's Brain line is its panel's `voice_brain`, under its own `panels` root.
  "profile.changed": ["profile", "bots", "panels"],
  "mode.changed": ["mode"],
  "proactive.changed": ["proactive", "items", "reviews"],
  // A file write reads Settings › Folders' list again (cheap), never every folder's conflicts; the
  // bot panel's Files (S08) read under their own root, so a changed tree refetches them too.
  "workspace.changed": ["workspace", "folders", "files"],
  "action.updated": ["actions"],
  "workspace.roots.changed": ["workspace", "folders", "conflicts", "files"],
  "workspace.folders.changed": ["workspace", "folders", "folderSyncAll", "files"],
  "workspace.conflict.detected": ["conflicts"],
  "coding.changed": ["coding"],
  "desktop.changed": ["desktop"],
  "onboarding.changed": ["onboarding"],
  "security.configuration_applied": ["coreSettings", "connected", "policy", "safety", "vault", "models", "hooks"],
  // A phone gets no security.configuration_applied (DeviceServer): an allow reads Core's settings
  // again, and a held switch lands once Core reads the wanted value (S12 review B2); an allowed
  // Connected change (P03) lands with it too.
  "approval.resolved": ["coreSettings", "connected"],
  "auth.health": ["auth"],
  "auth.chatgpt.login": ["auth"],
  "auth.claude.login": ["auth"],
  "usage.chatgpt.limits": ["chatgptLimits"],
  "phone.calls.settings.changed": ["phoneSettings"],
  "phone.call.changed": ["calls"],
  "notify.event": ["notify"],
  "inbox.message": ["inbox"],
  "inbox.delivered": ["inbox"],
  // Core gave up delivering a teammate message for now; it stays in that bot's inbox.
  "inbox.delivery.held": ["inbox"],
  // Custom commands are part of the manifest (ControlServer command.create/remove).
  "ui.manifest.changed": ["manifest", "commands"],
  "tui.layout.changed": ["tuiLayout"],
};

export function invalidationFor(event: string): readonly (readonly string[])[] {
  return (INVALIDATION[event] ?? []).map((name) => qk[name]());
}

interface EventSource {
  readonly state: LinkState;
  onEvent(fn: (e: CoreEvent) => void): () => void;
  onState(fn: (s: LinkState) => void): () => void;
}

export interface InvalidationOpts {
  /**
   * A query this says is final sits out the refetch-everything after a reconnect; its own event
   * still refetches it (S11: a finished setup; S02: `onboarding.get` re-checks sign-ins each call).
   */
  settled?: (queryKey: readonly unknown[], data: unknown) => boolean;
}

/** Wire a link to a query client; returns the stop function. */
export function attachInvalidation(link: EventSource, client: QueryClient, { settled }: InvalidationOpts = {}): () => void {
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
    if (everConnected && dropped) void client.invalidateQueries(settled ? { predicate: (q) => !settled(q.queryKey, q.state.data) } : undefined);
    everConnected = true;
    dropped = false;
  });
  return () => {
    offEvent();
    offState();
  };
}
