/**
 * A setup card in any chat (S11, BRIEF §6.20): a `setup_review` / `specialist_review` card row
 * renders the live card from Core's onboarding state, so the same card works in the setup chat,
 * Cindro's chat or anywhere else. A card Core no longer holds falls back to the plain row.
 */
import type { ReactNode } from "react";
import { ConnectorCard } from "../../cards/ConnectorCard";
import { CallsCard } from "../../cards/SetupCard/CallsCard";
import { SetupCard } from "../../cards/SetupCard/SetupCard";
import { useBotRows } from "../../services/bots";
import { useLiveSetupCard, useOnboarding, useOpenSetupPlace } from "../../services/onboarding";
import type { SetupCardState } from "../../protocol/contractA/methods/onboarding";

export function SetupCardSlot({ cardId, botName, fallback }: { cardId: string; botName: string; fallback: ReactNode }) {
  const card = useOnboarding()?.cards[cardId];
  if (!card) return <>{fallback}</>;
  return <LiveSetupCard key={`${card.id}:${String(card.revision)}`} card={card} botName={botName} />;
}

export function LiveSetupCard({ card, botName }: { card: SetupCardState; botName: string }) {
  const live = useLiveSetupCard(card.id, card.revision);
  const openPlace = useOpenSetupPlace();
  const exec = useBotRows()?.find((b) => b.kind === "executive");
  const c = card as SetupCardState & Record<string, unknown>;
  if (card.kind === "connections" && card.status === "pending") {
    return (
      <ConnectorCard
        service={typeof c.service === "string" ? c.service : ""}
        {...(typeof c.purpose === "string" ? { purpose: c.purpose } : {})}
        botName={botName}
        busy={live.busy}
        {...(live.error ? { error: live.error } : {})}
        onConnect={() => { openPlace("connections"); }}
        onLater={live.later}
      />
    );
  }
  if (card.kind === "calls" && card.status === "pending") {
    return (
      <CallsCard
        botName={botName}
        botColor={exec?.color}
        botBody={exec?.body}
        waiting={live.waiting}
        busy={live.busy}
        error={live.error}
        onDone={() => { live.apply({}); }}
        onLater={live.later}
      />
    );
  }
  return (
    <SetupCard
      card={card}
      botName={botName}
      {...(exec?.color ? { botColor: exec.color } : {})}
      {...(exec?.body ? { botBody: exec.body } : {})}
      waiting={live.waiting}
      busy={live.busy}
      {...(live.error ? { error: live.error } : {})}
      onApply={live.apply}
      onLater={live.later}
      onOpenPlace={openPlace}
    />
  );
}
