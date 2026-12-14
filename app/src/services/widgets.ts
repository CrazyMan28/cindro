/**
 * Live cards' data (L03): a chat's cards (its `chat_card` rows, revisions folded), their readings
 * from the store, the `widget.viewing` leases that make Core send readings, and card pins on
 * Home, which share Core's `ui.prefs.pins` with the Team's bot pins.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { cards as cardWords } from "../copy/strings";
import { wait } from "../design/motion";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { allItems, type CardItem } from "../screens/chat/thread";
import type { WidgetValues } from "../store/ingest";
import { onPopoutChange, popoutNative, type PopoutNative } from "../native/popout";
import { sessionRows, useSession, useThreadFeed } from "./chat";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";

// ── Card pins ─────────────────────────────────────────────────────────────────────────────

/** Core keeps at most 24 pins, bots and cards together. */
export const MAX_PINS = 24;
const PREFIX = "card:";

/** A pinned card as Core stores it: `card:<sessionId>:<cardId>`. */
export const cardPin = (sessionId: string, cardId: string): string => `${PREFIX}${sessionId}:${cardId}`;

export function parseCardPin(pin: string): { sessionId: string; cardId: string } | undefined {
  if (!pin.startsWith(PREFIX)) return undefined;
  const rest = pin.slice(PREFIX.length);
  const at = rest.indexOf(":");
  if (at <= 0 || at === rest.length - 1) return undefined;
  return { sessionId: rest.slice(0, at), cardId: rest.slice(at + 1) };
}

export function splitPins(pins: readonly string[]): { bots: string[]; cards: string[] } {
  const bots: string[] = [];
  const cards: string[] = [];
  for (const p of pins) (p.startsWith(PREFIX) ? cards : bots).push(p);
  return { bots, cards };
}

/** The bot pins replaced by `bots`, the card pins kept after them. */
export const withBotPins = (all: readonly string[], bots: readonly string[]): string[] => [...bots.filter((b) => !b.startsWith(PREFIX)), ...splitPins(all).cards];

/** A card pinned once (the bots kept), or undefined when Home is full. */
export function withCardPin(all: readonly string[], sessionId: string, cardId: string): string[] | undefined {
  const pin = cardPin(sessionId, cardId);
  if (all.includes(pin)) return [...all];
  if (all.length >= MAX_PINS) return undefined;
  return [...all, pin];
}

export const withoutCardPin = (all: readonly string[], sessionId: string, cardId: string): string[] => all.filter((p) => p !== cardPin(sessionId, cardId));

type Prefs = Record<string, unknown> & { pins?: string[] | undefined };

const allPins = (prefs: Prefs | undefined): string[] => prefs?.pins ?? [];

/** The pinned cards, in order. */
export function useCardPins(): { sessionId: string; cardId: string }[] {
  const q = useCoreQuery(qk.prefs(), (link) => link.call("ui.prefs.get", {}));
  return useMemo(() => splitPins(allPins(q.data)).cards.map(parseCardPin).filter((x) => x !== undefined), [q.data]);
}

/** Pin or unpin a card: shown at once, put back if Core refuses; a full Home says so. */
export function useCardPin(): { pinned: (sessionId: string, cardId: string) => boolean; pin: (sessionId: string, cardId: string) => void; unpin: (sessionId: string, cardId: string) => void } {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const q = useCoreQuery(qk.prefs(), (l) => l.call("ui.prefs.get", {}));
  const m = useMutation({
    mutationFn: (pins: string[]) => {
      if (!link) throw new Error("no link");
      return link.call("ui.prefs.set", { pins });
    },
    onMutate: async (pins: string[]) => {
      await client.cancelQueries({ queryKey: qk.prefs() });
      const before = client.getQueryData<Prefs>(qk.prefs());
      client.setQueryData<Prefs>(qk.prefs(), { ...before, pins });
      return { before };
    },
    onError: (_e, _pins, ctx) => {
      client.setQueryData(qk.prefs(), ctx?.before);
      show(cardWords.live.pinFailed);
    },
    onSuccess: (prefs) => {
      client.setQueryData<Prefs>(qk.prefs(), (before) => ({ ...before, ...prefs }));
    },
  });
  const { mutate } = m;
  const pins = allPins(q.data);
  return {
    pinned: (sid, id) => pins.includes(cardPin(sid, id)),
    pin: (sid, id) => {
      const next = withCardPin(pins, sid, id);
      if (!next) {
        show(cardWords.live.pinsFull);
        return;
      }
      mutate(next);
    },
    unpin: (sid, id) => { mutate(withoutCardPin(pins, sid, id)); },
  };
}

// ── Leases ────────────────────────────────────────────────────────────────────────────────

interface Hold { count: number; stop: () => void; }
const holds = new WeakMap<CoreLink, Map<string, Hold>>();

/**
 * Holds `widget.viewing {scope, kind}` for this window: said at once, every 15 s and on
 * reconnect; `active:false` once, when the last holder of the scope lets go. Two holders of a
 * scope never cut each other off. Not mutating, no request_id.
 */
export function holdLease(link: CoreLink, scope: string, kind: "chat" | "popout"): () => void {
  let byScope = holds.get(link);
  if (!byScope) {
    byScope = new Map();
    holds.set(link, byScope);
  }
  const key = `${kind}|${scope}`;
  const have = byScope.get(key);
  if (have) {
    have.count += 1;
  } else {
    const say = (active: boolean) => {
      if (link.state !== "connected") return;
      link.call("widget.viewing", { scope, kind, active }).catch(() => undefined);
    };
    say(true);
    const timer = setInterval(() => { say(true); }, wait("leaseRenew"));
    const offState = link.onState((st) => { if (st === "connected") say(true); });
    byScope.set(key, {
      count: 1,
      stop: () => {
        clearInterval(timer);
        offState();
        say(false);
      },
    });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const h = byScope.get(key);
    if (!h) return;
    h.count -= 1;
    if (h.count > 0) return;
    byScope.delete(key);
    h.stop();
  };
}

/** While mounted and `on`, holds the lease. */
export function useWidgetLease(scope: string | undefined, kind: "chat" | "popout", on = true): void {
  const { link } = useServices();
  useEffect(() => {
    if (!link || !scope || !on) return undefined;
    return holdLease(link, scope, kind);
  }, [link, scope, kind, on]);
}

// ── Readings and cards ────────────────────────────────────────────────────────────────────

const NO_VALUES: WidgetValues = {};

/** The card's newest readings from Core. */
export function useWidgetValues(cardId: string): WidgetValues {
  return useAppData((d) => d.widgets[cardId] ?? NO_VALUES);
}

/** The chat's live cards (newest revision of each), oldest first. */
export function useChatCards(sid: string | undefined): { cards: CardItem[]; loaded: boolean; hasOlder: boolean; loadOlder: () => void; loadingOlder: boolean } {
  const feed = useThreadFeed(sid);
  const session = useSession(sid);
  const rows = sessionRows(session);
  const cards = useMemo(() => allItems(rows).filter((i): i is CardItem => i.type === "card" && i.cardType === "widget"), [rows]);
  return { cards, loaded: feed.loaded, hasOlder: session?.hasOlder === true, loadOlder: feed.loadOlder, loadingOlder: feed.loadingOlder };
}

/** A bot's live cards from its chat, newest first; `loaded` once known (a bot with no chat has none). */
export function useBotCards(botId: string): { sid: string | undefined; cards: CardItem[]; loaded: boolean } {
  const standing = useCoreQuery(qk.standing(botId), (link) => link.call("bots.standing", { id: botId }));
  const sid = standing.data?.session_id;
  const { cards, loaded } = useChatCards(sid);
  const known = standing.isError || (standing.isSuccess && !sid);
  return { sid, cards: useMemo(() => [...cards].reverse(), [cards]), loaded: loaded || known };
}

/** How many older pages a card's lookup reads before it says the card is gone. */
const OLDER_TRIES = 3;

/** One card of a chat; older pages are read (a few) when it isn't in the first. */
export function useCard(sid: string, cardId: string): { card: CardItem | undefined; settled: boolean } {
  const { cards, loaded, hasOlder, loadOlder, loadingOlder } = useChatCards(sid);
  const card = cards.find((c) => c.cardId === cardId);
  const [tries, setTries] = useState(0);
  const looking = loaded && !card && hasOlder && tries < OLDER_TRIES;
  useEffect(() => {
    if (!looking || loadingOlder) return undefined;
    // In a task, not the effect's body: one older page per round.
    const t = setTimeout(() => {
      setTries((n) => n + 1);
      loadOlder();
    }, 0);
    return () => { clearTimeout(t); };
  }, [looking, loadingOlder, loadOlder]);
  return { card, settled: loaded && !looking && !loadingOlder };
}

/** The desktop app's pop-out, or undefined (browser, phone). */
export function usePopout(): PopoutNative | undefined {
  return useSyncExternalStore(onPopoutChange, popoutNative, popoutNative);
}
