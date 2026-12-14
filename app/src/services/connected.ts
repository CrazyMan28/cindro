/**
 * The Connected tile (P03): Accounts and Tools & add-ons. Core sends no event for these, so each
 * change reads its list again; a change Core holds waits for your OK (the host-security hold, or an
 * install ask Core replays itself on Allow). Keys are taken from their SecureField once, at send,
 * and are never kept here.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { connected as copy } from "../copy/strings";
import type { Grants } from "../protocol/contractA/methods/connected";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useServices } from "./services";

export { isHeld, refusal, useCaller, useUndoToast } from "./howitworks";

const isPhone = (role: string | undefined) => role === "phone";

// ------------------------------------------------------------------ Accounts

export const SERVICES = ["google", "github", "canvas"] as const;
export type Service = (typeof SERVICES)[number];

/** Which account a scope belongs to (`gmail.read` is Google's). */
export function serviceOf(scope: string): Service | undefined {
  const head = scope.split(".")[0] ?? "";
  if (head === "gmail" || head === "calendar" || head === "drive") return "google";
  if (head === "github" || head === "canvas") return head;
  return undefined;
}

export function useAccounts(on = true) {
  return useCoreQuery(qk.accounts(), (link) => link.call("connector.list", {}), { when: on }).data;
}

/** Puts Core's answer to a grant or an ungrant in place, so the ticks show what Core holds. */
export function useSetGrants(): (grants: Grants) => void {
  const client = useQueryClient();
  return useCallback(
    (grants) => {
      client.setQueryData(qk.accounts(), (old: unknown) => (old && typeof old === "object" ? { ...old, grants } : old));
    },
    [client],
  );
}

export function useMailWatch(on: boolean) {
  return useCoreQuery(qk.mailWatch(), (link) => link.call("connector.google.watch.status", {}), { when: on }).data;
}

/** Reads one part of the tile again: Core broadcasts nothing for these. */
export function useRefetchConnected(): (what?: "accounts" | "mail" | "tools" | "pins" | "addons" | "brainTools" | "oldLinks") => void {
  const client = useQueryClient();
  return useCallback(
    (what) => {
      const key = what
        ? { accounts: qk.accounts(), mail: qk.mailWatch(), tools: qk.tools(), pins: qk.toolPins(), addons: qk.addOns(), brainTools: qk.brainTools(), oldLinks: qk.oldLinks() }[what]
        : qk.connected();
      void client.invalidateQueries({ queryKey: key });
    },
    [client],
  );
}

// ------------------------------------------------------------------ Tools & add-ons

export function useTools(on = true) {
  return useCoreQuery(qk.tools(), (link) => link.call("mcp.list", {}), { when: on }).data?.servers;
}

export interface ChangedTool {
  serverId: string;
  tool: string;
  reason: string;
}

/** The tools Core quarantined: new after the first listing, or changed since you allowed them. */
export function useChangedTools(on = true): ChangedTool[] | undefined {
  const pins = useCoreQuery(qk.toolPins(), (link) => link.call("mcp.pins.list", {}), { when: on }).data?.pins;
  return useMemo(() => {
    if (!pins) return undefined;
    return Object.entries(pins)
      .filter(([, p]) => p.state === "quarantined")
      .map(([key, p]) => {
        const at = key.indexOf("/");
        return { serverId: key.slice(0, at), tool: key.slice(at + 1), reason: p.reason };
      });
  }, [pins]);
}

export function useAddOns(on = true) {
  return useCoreQuery(qk.addOns(), (link) => link.call("plugins.catalog", {}), { when: on }).data?.plugins;
}

/** The phone can't reach the brains' own tools or the old links (`unknown_method`): not asked there. */
export function useBrainTools(on: boolean) {
  const { link } = useServices();
  return useCoreQuery(qk.brainTools(), (l) => l.call("mcp.cli_list", {}), { when: on && !isPhone(link?.role) }).data?.servers;
}

export function useGateway(on: boolean) {
  return useCoreQuery(qk.gateway(), (link) => link.call("mcp.gateway.status", {}), { when: on }).data;
}

export function useOldLinks(on: boolean) {
  const { link } = useServices();
  return useCoreQuery(qk.oldLinks(), (l) => l.call("connectors.list", {}), { when: on && !isPhone(link?.role) }).data?.connectors;
}

export function useIsPhone(): boolean {
  return isPhone(useServices().link?.role);
}

/** "On this computer" for a command; the host for an address. */
export function whereItRuns(transport: string, endpoint: string): string {
  if (transport === "stdio") return copy.tools.here;
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/**
 * How an ask Core holds ends: Core replays the held call itself on Allow, so this only watches
 * `approval.resolved` for that id and runs `onAllow` then. `undefined` while waiting.
 */
export function useApprovalOutcome(approvalId: string | undefined, onAllow: () => void): { allowed: boolean; error: string } | undefined {
  const { link } = useServices();
  const allow = useRef(onAllow);
  useEffect(() => {
    allow.current = onAllow;
  }, [onAllow]);
  const [outcome, setOutcome] = useState<{ id: string; allowed: boolean; error: string } | undefined>(undefined);
  useEffect(() => {
    if (!link || !approvalId) return;
    return link.onEvent((e) => {
      if (e.event !== "approval.resolved") return;
      const d = (e.data ?? {}) as Record<string, unknown>;
      if (d.approval_id !== approvalId) return;
      const decision = typeof d.decision === "string" ? d.decision.toLowerCase() : "";
      const error = typeof d.apply_error === "string" ? d.apply_error : "";
      const allowed = decision.startsWith("allow") || decision.startsWith("approve");
      setOutcome({ id: approvalId, allowed, error });
      if (allowed) allow.current();
    });
  }, [link, approvalId]);
  return outcome && outcome.id === approvalId ? { allowed: outcome.allowed, error: outcome.error } : undefined;
}

/** The held answer's approval id and Core's reason, when Core held the call. */
export function heldAsk(r: unknown): { id: string; reason: string } | undefined {
  const o = (r ?? {}) as Record<string, unknown>;
  if (o.needs_approval !== true && o.state !== "needs_approval") return undefined;
  return { id: typeof o.approval_id === "string" ? o.approval_id : "", reason: typeof o.reason === "string" ? o.reason : "" };
}

/** "until 3 Mar" for the instant-mail watch's end (Core sends seconds, or ms on newer builds). */
export function untilDate(expiry: number): string {
  if (!expiry) return "";
  const ms = expiry > 1e12 ? expiry : expiry * 1000;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
