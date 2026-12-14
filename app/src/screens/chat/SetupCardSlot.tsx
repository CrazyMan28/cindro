/**
 * A setup card in any chat (S11, BRIEF §6.20): a `setup_review` / `specialist_review` card row
 * renders the live card from Core's onboarding state, so the same card works in the setup chat or
 * a bot's own review. Core takes a card's buttons only while setup is active (or for a card with
 * its own review session), so after setup an old card is a quiet read-only line. A row Core
 * hasn't described yet is a card-shaped outline, never its internal type.
 */
import { useState } from "react";
import { ConnectorCard } from "../../cards/ConnectorCard";
import { GhostSetupCard } from "../../cards/SetupCard/GhostSetupCard";
import { SetupCard } from "../../cards/SetupCard/SetupCard";
import { setupTitle } from "../../cards/SetupCard/kinds";
import { setup } from "../../copy/strings";
import type { OnboardingState, SetupCardState } from "../../protocol/contractA/methods/onboarding";
import { useBotRows } from "../../services/bots";
import { useLiveSetupCard, useOnboarding, useOpenSetupPlace } from "../../services/onboarding";
import * as s from "./chat.css";

/** The newest card still waiting on the user: the only one that glows. */
const newestPending = (st: OnboardingState): string | undefined =>
  [...st.card_order].reverse().find((id) => st.cards[id]?.status === "pending");

export function SetupCardSlot({ cardId, botName }: { cardId: string; botName: string }) {
  const st = useOnboarding();
  const card = st?.cards[cardId];
  // A card seen pending that turns into a pill says so once; one already a pill is quiet.
  const [sawPending, setSawPending] = useState(card?.status === "pending");
  if (card?.status === "pending" && !sawPending) setSawPending(true);
  if (!st || !card) return <GhostSetupCard />;
  const live = st.phase === "active" || typeof (card as Record<string, unknown>).review_session === "string";
  if (!live && card.status === "pending") return <p className={s.leftOver}>{setup.card.leftOver(setupTitle(card))}</p>;
  return (
    <LiveSetupCard
      key={`${card.id}:${String(card.revision)}`}
      card={card}
      botName={botName}
      glow={newestPending(st) === card.id}
      announce={sawPending}
    />
  );
}

export function LiveSetupCard({ card, botName, glow, announce }: { card: SetupCardState; botName: string; glow: boolean; announce: boolean }) {
  const live = useLiveSetupCard(card.id, card.revision);
  const openPlace = useOpenSetupPlace();
  const exec = useBotRows().rows?.find((b) => b.kind === "executive");
  const look = { ...(exec?.color ? { botColor: exec.color } : {}), ...(exec?.body ? { botBody: exec.body } : {}) };
  const c = card as SetupCardState & Record<string, unknown>;
  if (card.kind === "connections" && card.status === "pending") {
    return (
      <ConnectorCard
        service={typeof c.service === "string" ? c.service : ""}
        {...(typeof c.purpose === "string" ? { purpose: c.purpose } : {})}
        botName={botName}
        {...look}
        glow={glow}
        // Write waits for N06's scoped Google sign-in: until then Connect opens the Connected tile.
        writable={false}
        busy={live.busy}
        {...(live.error ? { error: live.error } : {})}
        onConnect={() => { openPlace("connections"); }}
        onSkip={live.skip}
      />
    );
  }
  return (
    <SetupCard
      card={card}
      botName={botName}
      {...look}
      glow={glow}
      announce={announce}
      waiting={live.waiting}
      busy={live.busy}
      {...(live.error ? { error: live.error } : {})}
      onApply={live.apply}
      onSkip={live.skip}
      onOpenPlace={openPlace}
    />
  );
}
