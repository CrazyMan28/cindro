/**
 * X5: an authority change waiting for its approval. Core erases an expired ask without an event
 * (ControlServer.cpp reapResolvedApprovals), so a wait past its approval's expiry reads as
 * failed with "expired" (by this app's clock).
 */
import type { AppState, SecurityChange } from "../ingest";

export function selectSecurity(st: AppState, id: string, now: number): SecurityChange | undefined {
  const c = st.security[id];
  if (c?.state !== "awaiting" || c.expiresAt === undefined || now <= c.expiresAt) return c;
  return { ...c, state: "failed", error: "expired" };
}
