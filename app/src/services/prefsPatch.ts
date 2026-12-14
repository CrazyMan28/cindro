/**
 * One way to change `ui.prefs` (P01 review M6): shown at once, sent to Core, and on a refusal
 * only this change's keys go back, and only if they still hold this change's value, so a later
 * change still on its way is never undone. Core's answer is taken only when no later change is
 * still on its way (its answer will be newer), and never when it is older than what is shown.
 * Used by the look prefs (You), the pins (Team) and the per-screen detail level (chat).
 */
import type { QueryClient } from "@tanstack/react-query";
import { qk } from "../query/keys";

type Obj = Record<string, unknown>;

/** Every prefs change shares this mutation key, so each can see whether a later one is on its way. */
export const PREFS_MUTATION = ["prefs", "set"] as const;

export interface PrefsCtx {
  before: Obj | undefined;
  patch: Obj;
}

/** Prefs are plain JSON; the cache copies what it is given (structural sharing), so compare by value. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const rev = (p: Obj | undefined): number | undefined => (typeof p?.rev === "number" ? p.rev : undefined);

/** The mutation callbacks for a prefs change; `toPatch` gives the top-level keys it sets. */
export function prefsPatchHandlers<V>(client: QueryClient, toPatch: (v: V, before: Obj | undefined) => Obj) {
  return {
    mutationKey: PREFS_MUTATION,
    onMutate: async (v: V): Promise<PrefsCtx> => {
      await client.cancelQueries({ queryKey: qk.prefs() });
      const before = client.getQueryData<Obj>(qk.prefs());
      const patch = toPatch(v, before);
      client.setQueryData<Obj>(qk.prefs(), { ...before, ...patch });
      return { before, patch };
    },
    onError: (_e: unknown, _v: V, ctx: PrefsCtx | undefined) => {
      if (!ctx) return;
      client.setQueryData<Obj>(qk.prefs(), (now) => {
        if (!now) return ctx.before;
        const next = { ...now };
        for (const [k, val] of Object.entries(ctx.patch)) if (same(now[k], val)) next[k] = ctx.before?.[k];
        return next;
      });
    },
    onSuccess: (answer: Obj) => {
      // This change is still counted while its callbacks run: more than one means a later one is on its way.
      if (client.isMutating({ mutationKey: PREFS_MUTATION }) > 1) return;
      client.setQueryData<Obj>(qk.prefs(), (now) => {
        const a = rev(answer);
        const n = rev(now);
        return a !== undefined && n !== undefined && a < n ? now : answer;
      });
    },
  };
}
