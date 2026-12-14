/**
 * Sign-ins (P07): ChatGPT (who, its limits, Sign out, or Sign in with the device code) and Claude
 * (signed in or not from Core's health check; on a Core server, its sign-in page and the code,
 * typed into a secret field; anywhere else, where to sign in instead).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { DeviceCodeCard } from "../../../cards/DeviceCodeCard";
import type { LimitWindow } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import { useLiveNow } from "../../../services/chat";
import { CODE_LIFE_MS, copyAndOpen, useDeviceCode } from "../../../services/onboarding";
import { limitLine, useChatgpt, useChatgptLimits, useChatgptSignOut, useClaudeSignIn, useSignedIn } from "../../../services/vault";
import { useAskCindro } from "../../../services/settings";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

export function SignInsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const chatgpt = useChatgpt();
  let line: string | undefined;
  if (chatgpt.data) line = chatgpt.data.signed_in ? copy.signIns.chatgptIn : copy.signIns.notSignedIn;
  else if (chatgpt.isError) line = copy.signIns.notSignedIn;
  return (
    <Fold row="vault-signins" title={copy.signIns.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.auth() }); }}>
      <ChatGpt />
      <Claude />
    </Fold>
  );
}

function ChatGpt() {
  const status = useChatgpt().data;
  const signedIn = status?.signed_in === true;
  const limits = useChatgptLimits(signedIn).data?.rateLimits;
  const signOut = useChatgptSignOut();
  const [signing, setSigning] = useState(false);
  const windows = [limits?.primary, limits?.secondary].filter((w): w is LimitWindow => !!w);
  const email = typeof status?.email === "string" ? status.email : "";
  const plan = typeof status?.plan === "string" ? status.plan : "";
  return (
    <div className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{copy.signIns.chatgpt}</h5>
          <span className={c.itemSub}>{signedIn ? (email ? copy.signIns.signedInAs(email, plan) : copy.signIns.signedIn) : copy.signIns.notSignedIn}</span>
        </div>
        {signedIn ? (
          <button type="button" className={c.quiet} aria-disabled={signOut.busy || undefined} onClick={() => { if (!signOut.busy) void signOut.run({}); }}>
            {copy.signIns.signOutOf(copy.signIns.chatgpt)}
          </button>
        ) : (
          !signing && (
            <button type="button" className={c.small} onClick={() => { setSigning(true); }}>
              {copy.signIns.signInTo(copy.signIns.chatgpt)}
            </button>
          )
        )}
      </div>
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
    </div>
  );
}

function ChatGptCode() {
  const { state, again } = useDeviceCode();
  const now = useLiveNow(state.step === "code");
  const left = state.step === "code" ? state.until - now : CODE_LIFE_MS;
  return (
    <DeviceCodeCard
      state={state}
      leftMs={left}
      lifeMs={CODE_LIFE_MS}
      onCopyOpen={() => { if (state.step === "code") copyAndOpen(state.code, state.url); }}
      onAgain={again}
    />
  );
}

function Claude() {
  const local = useSignedIn("claude");
  const server = useSignedIn("server_claude");
  const health = local ?? server;
  const { state, start, finish } = useClaudeSignIn();
  const ask = useAskCindro();
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  let sub: string = copy.signIns.notSignedIn;
  if (state.step === "done" || health?.ok) sub = copy.signIns.signedIn;
  const broken = health !== undefined && !health.ok && state.step !== "done";
  const busy = state.step === "starting" || state.step === "finishing";
  return (
    <div className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{copy.signIns.claude}</h5>
          <span className={c.itemSub}>{sub}</span>
        </div>
        {state.step !== "link" && state.step !== "finishing" && state.step !== "done" && (
          <button type="button" className={c.small} aria-disabled={busy || undefined} onClick={() => { if (!busy) void start(); }}>
            {copy.signIns.signInTo(copy.signIns.claude)}
          </button>
        )}
      </div>
      {broken && <p className={c.error}>{copy.signIns.needsAgain(copy.signIns.claude)}</p>}
      {state.step === "starting" && <p className={c.hint}>{copy.signIns.starting}</p>}
      {state.step === "elsewhere" && (
        <div className={c.buttons}>
          <p className={c.line}>{copy.signIns.claudeElsewhere}</p>
          <button type="button" className={c.small} onClick={() => { ask(copy.signIns.claudeAskWhat); }}>
            {copy.signIns.claudeAsk}
          </button>
        </div>
      )}
      {state.step === "failed" && <p className={c.error}>{state.why}</p>}
      {state.step === "done" && <p className={c.good}>{copy.signIns.claudeDone}</p>}
      {(state.step === "link" || state.step === "finishing") && (
        <fieldset className={c.form}>
          <legend className={c.legend}>{copy.signIns.signInTo(copy.signIns.claude)}</legend>
          <a className={c.small} href={state.url} target="_blank" rel="noopener noreferrer">
            {copy.signIns.claudeLink}
          </a>
          <p className={c.hint}>{copy.signIns.claudeCodeHint}</p>
          <label className={c.label}>
            {copy.signIns.claudeCode}
            <SecureField ref={field} label={copy.signIns.claudeCode} onShape={(sh) => { setFilled(sh.length > 0); }} />
          </label>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.primary}
              aria-disabled={busy || !filled || undefined}
              onClick={() => { if (!busy && filled) void finish(() => field.current?.take() ?? ""); }}
            >
              {copy.signIns.finish}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
