/**
 * Sign-ins (P07): ChatGPT (who, its limits, Sign out, or Sign in with the device code) and Claude
 * (from Core's health check; on a Core server, its sign-in page and the code, typed into a secret
 * field; anywhere else, where Claude signs in instead). A sign-in Core's health check finds broken
 * says so and offers Sign in again. Core's own health words are for a terminal, so never shown.
 */
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { DeviceCodeCard } from "../../../cards/DeviceCodeCard";
import type { LimitWindow } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import { useLiveNow } from "../../../services/chat";
import { CODE_LIFE_MS, copyAndOpen, useDeviceCode } from "../../../services/onboarding";
import { useServices } from "../../../services/services";
import { useAskCindro } from "../../../services/settings";
import { healthSays, limitLine, signedInNames, useChatgpt, useChatgptLimits, useChatgptSignOut, useCindroLook, useClaudeSignIn, useHealth } from "../../../services/vault";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { FormGroup, Said } from "../safety/parts";
import { InnerFold } from "./InnerFold";
import * as v from "./vault.css";

export function SignInsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const health = useHealth();
  let line: string | undefined;
  if (health.data) line = copy.signedIn(signedInNames(health.data));
  else if (health.isError) line = copy.signIns.cantTell;
  return (
    <InnerFold row="vault-signins" title={copy.signIns.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.auth() }); }}>
      <ChatGpt />
      <Claude />
    </InnerFold>
  );
}

/** One service's part: a region named by its heading. */
function Part({ name, sub, action, children }: { name: string; sub: string; action?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <section className={c.item} aria-labelledby={id}>
      <div className={v.row}>
        <div className={v.rowText}>
          <h6 id={id} className={c.itemName}>
            {name}
          </h6>
          <span className={c.itemSub}>{sub}</span>
        </div>
        {action && <div className={v.rowEnd}>{action}</div>}
      </div>
      {children}
    </section>
  );
}

function ChatGpt() {
  const q = useChatgpt();
  const status = q.data;
  const signedIn = status?.signed_in === true;
  const says = healthSays(useHealth().data, "codex");
  const broken = says === "broken" && !signedIn;
  const limits = useChatgptLimits(signedIn).data?.rateLimits;
  const signOut = useChatgptSignOut();
  const [signing, setSigning] = useState(false);
  const windows = [limits?.primary, limits?.secondary].filter((w): w is LimitWindow => !!w);
  const email = typeof status?.email === "string" ? status.email : "";
  const plan = typeof status?.plan === "string" ? status.plan : "";
  const name = copy.signIns.chatgpt;

  let sub: string = copy.signIns.notSignedIn;
  if (signedIn) sub = email ? copy.signIns.signedInAs(email, plan) : copy.signIns.signedIn;
  else if (q.isError) sub = copy.signIns.cantTell;

  let action: ReactNode = null;
  if (signedIn) {
    action = (
      <button
        type="button"
        className={c.quiet}
        aria-disabled={signOut.busy || undefined}
        onClick={() => {
          if (signOut.busy) return;
          // Signing out never starts a new sign-in by itself.
          setSigning(false);
          void signOut.run({});
        }}
      >
        {copy.signIns.signOutOf(name)}
      </button>
    );
  } else if (!signing) {
    action = (
      <button type="button" className={broken ? c.primary : c.small} onClick={() => { setSigning(true); }}>
        {broken ? copy.signIns.signInAgainTo(name) : copy.signIns.signInTo(name)}
      </button>
    );
  }

  return (
    <Part name={name} sub={sub} action={action}>
      {broken && <p className={c.error}>{copy.signIns.needsAgain(name)}</p>}
      {signedIn && windows.length > 0 && (
        <ul className={c.list} aria-label={copy.signIns.limitsTitle}>
          {windows.map((w, i) => (
            <li key={String(i)} className={c.hint}>
              {limitLine(w)}
            </li>
          ))}
        </ul>
      )}
      {!signedIn && signing && <ChatGptCode />}
      <Said outcome={signOut.outcome} onAgain={signOut.again} />
    </Part>
  );
}

function ChatGptCode() {
  const { state, again } = useDeviceCode();
  const look = useCindroLook();
  const now = useLiveNow(state.step === "code");
  const left = state.step === "code" ? state.until - now : CODE_LIFE_MS;
  return (
    <DeviceCodeCard
      state={state}
      leftMs={left}
      lifeMs={CODE_LIFE_MS}
      {...look}
      onCopyOpen={() => { if (state.step === "code") copyAndOpen(state.code, state.url); }}
      onAgain={again}
    />
  );
}

function Claude() {
  const { link } = useServices();
  const says = healthSays(useHealth().data, "claude", "server_claude");
  const { state, start, finish, cancel } = useClaudeSignIn();
  const ask = useAskCindro();
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const name = copy.signIns.claude;
  const signedIn = state.step === "done" || (says === "in" && state.step === "idle");
  const broken = says === "broken" && state.step !== "done";
  const open = state.step === "starting" || state.step === "link" || state.step === "finishing";

  let sub: string = copy.signIns.notSignedIn;
  if (signedIn) sub = copy.signIns.signedIn;
  else if (says === "unknown") sub = copy.signIns.cantTell;

  let action: ReactNode = null;
  if (open) {
    action = (
      <button type="button" className={c.quiet} aria-label={copy.signIns.cancelClaude} onClick={() => { void cancel(); }}>
        {copy.cancel}
      </button>
    );
  } else if (!signedIn) {
    action = (
      <button type="button" className={broken ? c.primary : c.small} onClick={() => { void start(); }}>
        {broken ? copy.signIns.signInAgainTo(name) : copy.signIns.signInTo(name)}
      </button>
    );
  }

  // On Core's own computer the app is its admin; anywhere else Claude signs in over there.
  const here = link?.role === "admin";
  return (
    <Part name={name} sub={sub} action={action}>
      {broken && state.step !== "elsewhere" && !open && <p className={c.error}>{copy.signIns.needsAgain(name)}</p>}
      {state.step === "starting" && (
        <p className={c.waiting} role="status">
          {copy.signIns.starting}
        </p>
      )}
      {state.step === "elsewhere" && (
        <div className={c.buttons}>
          <p className={c.line}>{here ? copy.signIns.claudeHere : copy.signIns.claudeElsewhere}</p>
          <button type="button" className={c.small} onClick={() => { ask(copy.signIns.claudeAskWhat); }}>
            {copy.signIns.claudeAsk}
          </button>
        </div>
      )}
      {state.step === "failed" && (
        <p className={c.error} role="status">
          {copy.signIns.claudeFailed}
        </p>
      )}
      {state.step === "done" && (
        <p className={c.good} role="status">
          {copy.signIns.claudeDone}
        </p>
      )}
      {(state.step === "link" || state.step === "finishing") && (
        <FormGroup title={copy.signIns.signInTo(name)}>
          <a className={c.small} href={state.url} target="_blank" rel="noopener noreferrer">
            {copy.signIns.claudeLink}
          </a>
          <p className={c.hint}>{copy.signIns.claudeCodeHint}</p>
          <label className={c.label}>
            {copy.signIns.claudeCode}
            <SecureField ref={field} label={copy.signIns.claudeCode} disabled={state.step === "finishing"} onShape={(sh) => { setFilled(sh.length > 0); }} />
          </label>
          {state.step === "finishing" ? (
            <p className={c.waiting} role="status">
              {copy.signIns.checking}
            </p>
          ) : (
            <div className={c.buttons}>
              <button
                type="button"
                className={c.primary}
                aria-disabled={!filled || undefined}
                onClick={() => { if (filled) void finish(() => field.current?.take() ?? ""); }}
              >
                {copy.signIns.finish}
              </button>
            </div>
          )}
        </FormGroup>
      )}
    </Part>
  );
}
