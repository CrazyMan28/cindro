/**
 * Connect (S01, FEATURES N.remote-core-pairing, N.tailnet-discovery, N.lend-settings): draws
 * machine.ts. A local Core that answers goes straight in with no screen; otherwise the two tiles,
 * then the servers on the tailnet (or the address), the 6-digit code, and what bots may use here.
 * Every error says what happened and offers its fix (actionsFor); Back to Today is always there.
 */
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useState } from "react";
import { connect as copy, errors, pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import type { Lend } from "../../native/connect";
import { type ConnectFlow as ConnectFlowState, useConnectFlow } from "../../services/connect";
import { useReadiness, useRetry } from "../../services/services";
import * as shell from "../../shell/shell.css";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Button } from "../../ui/Button";
import * as ui from "../../ui/ui.css";
import * as s from "./connect.css";
import { actionsFor, isError, serverName } from "./machine";

export function Connect() {
  const navigate = useNavigate();
  const toHome = () => { void navigate({ to: "/home" }); };
  const flow = useConnectFlow(toHome);
  const readiness = useReadiness();
  const retryLink = useRetry();
  const reducedMotion = useReducedMotion();
  const { state } = flow;
  // A local Core that answers goes straight in: no screen flashes up first.
  if (state.phase === "done") return null;
  return (
    <div className={shell.page}>
      <h1 className={shell.h1}>{pages.connect.title}</h1>
      <p className={shell.lede}>{pages.connect.lede}</p>
      <div className={shell.sections}>
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={state.phase}
            className={s.step}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={reduced(motion.card, reducedMotion)}
          >
            <Step flow={flow} />
          </m.div>
        </AnimatePresence>
        <div className={shell.actions}>
          {readiness === "offline" && (
            <Button variant="primary" onClick={retryLink}>
              {errors.offline.fix}
            </Button>
          )}
          <Button onClick={toHome}>{pages.actions.backToToday}</Button>
        </div>
      </div>
    </div>
  );
}

function Step({ flow }: { flow: ConnectFlowState }) {
  const { state, send } = flow;
  if (isError(state)) return <Problem flow={flow} />;
  switch (state.phase) {
    case "probing":
    case "finding":
      return (
        <p className={s.status} role="status">
          {state.phase === "probing" ? copy.looking : copy.finding}
        </p>
      );
    case "choose":
      return (
        <div className={s.tiles}>
          <Tile title={copy.here.title} hint={copy.here.hint} onClick={() => { send({ type: "pick", target: "local" }); }} />
          <Tile title={copy.remote.title} hint={copy.remote.hint} onClick={() => { send({ type: "pick", target: "remote" }); }} />
        </div>
      );
    case "found":
      return (
        <>
          <h2 className={s.title}>{copy.found}</h2>
          <div className={s.tiles}>
            {state.servers.map((sv) => (
              <Tile
                key={sv.host}
                title={sv.name}
                hint={sv.reachable ? sv.host : `${sv.host} · ${copy.unreachable}`}
                reachable={sv.reachable}
                onClick={() => { send({ type: "select", host: sv.host }); }}
              />
            ))}
          </div>
          <div className={s.row}>
            <Button variant="quiet" onClick={() => { send({ type: "type_address" }); }}>
              {copy.actions.type_address}
            </Button>
          </div>
        </>
      );
    case "manual":
      return <AddressForm onSubmit={(host) => { send({ type: "address", host }); }} />;
    case "code":
      return <CodeForm host={state.host} onSubmit={(code) => { send({ type: "submit_code", code }); }} />;
    case "pairing":
      return (
        <p className={s.status} role="status">
          {copy.pairing(serverName(state.host))}
        </p>
      );
    case "lend":
      return <LendForm initial={state.lend} flow={flow} />;
    default:
      return null;
  }
}

function Tile({ title, hint, reachable, onClick }: { title: string; hint: string; reachable?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={s.tile} data-reachable={reachable === false ? "false" : undefined} onClick={onClick}>
      <span className={s.tileTitle}>{title}</span>
      <span className={s.tileHint}>{hint}</span>
    </button>
  );
}

function Problem({ flow }: { flow: ConnectFlowState }) {
  const { state, act } = flow;
  const { what, why } = problemText(flow);
  return (
    <section className={ui.state} role="alert">
      <h2 className={ui.stateTitle}>{what}</h2>
      <p className={ui.stateBody}>{why}</p>
      {state.phase === "manual" && <AddressForm onSubmit={(host) => { flow.send({ type: "address", host }); }} invalid />}
      <div className={s.row}>
        {actionsFor(state)
          .filter((a) => !(state.phase === "manual" && a.id === "type_address"))
          .map((a) => (
            <Button key={a.id} variant={a.primary ? "primary" : "secondary"} onClick={() => { act(a.id); }}>
              {copy.actions[a.id]}
            </Button>
          ))}
      </div>
    </section>
  );
}

function problemText({ state }: ConnectFlowState): { what: string; why: string } {
  switch (state.phase) {
    case "none":
    case "tailscale_missing":
    case "tailscale_signed_out":
      return copy.errors[state.phase];
    case "identity_changed":
      return copy.errors.identity(serverName(state.host));
    case "failed":
      return copy.errors.failed(state.code);
    case "manual":
      return copy.errors.bad_address;
    case "code":
      if (state.error === "unreachable") return copy.errors.unreachable(serverName(state.host));
      if (state.error === "refused") return copy.errors.refused;
      return copy.errors.bad_code;
    default:
      return errors.unknown;
  }
}

function AddressForm({ onSubmit, invalid = false }: { onSubmit: (host: string) => void; invalid?: boolean }) {
  const [host, setHost] = useState("");
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(host);
      }}
    >
      <label className={s.label} htmlFor="connect-address">
        {copy.address}
      </label>
      <input
        id="connect-address"
        className={s.input}
        value={host}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        aria-describedby="connect-address-hint"
        onChange={(e) => { setHost(e.target.value); }}
      />
      <p id="connect-address-hint" className={s.hint}>
        {copy.addressHint}
      </p>
      <button type="submit" className={ui.button.primary} data-variant="primary">
        {copy.next}
      </button>
    </form>
  );
}

function CodeForm({ host, onSubmit }: { host: string; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState("");
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(code);
      }}
    >
      <h2 className={s.title}>{copy.codeTitle(serverName(host))}</h2>
      <p className={s.hint}>{copy.codeHint}</p>
      <label className={s.label} htmlFor="connect-code">
        {copy.code}
      </label>
      <input
        id="connect-code"
        className={s.code}
        value={code}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        onChange={(e) => { setCode(e.target.value); }}
      />
      <button type="submit" className={ui.button.primary} data-variant="primary">
        {copy.pair}
      </button>
    </form>
  );
}

function LendForm({ initial, flow }: { initial: Lend; flow: ConnectFlowState }) {
  const [lend, setLend] = useState(initial);
  const keys = ["files", "desktop", "claude"] as const;
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        flow.save(lend);
      }}
    >
      <h2 className={s.title}>{copy.lendTitle}</h2>
      <p className={s.hint}>{copy.lendHint}</p>
      <fieldset className={s.lend}>
        {keys.map((k) => (
          <label key={k} className={s.choice}>
            <input
              type="checkbox"
              className={s.box}
              checked={lend[k]}
              onChange={(e) => { setLend({ ...lend, [k]: e.target.checked }); }}
            />
            <span>{copy.lend[k].label}</span>
            <span className={s.choiceHint}>{copy.lend[k].hint}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className={s.lend}>
        <legend className={s.legend}>{copy.real}</legend>
        {(["ask", "never"] as const).map((v) => (
          <label key={v} className={s.choice}>
            <input
              type="radio"
              name="connect-real"
              className={s.box}
              checked={lend.real === v}
              onChange={() => { setLend({ ...lend, real: v }); }}
            />
            <span>{v === "ask" ? copy.realAsk : copy.realNever}</span>
          </label>
        ))}
      </fieldset>
      {flow.saveFailed && (
        <p className={s.hint} role="alert">
          {copy.saveFailed}
        </p>
      )}
      <button type="submit" className={ui.button.primary} data-variant="primary" disabled={flow.saving}>
        {copy.save}
      </button>
    </form>
  );
}
