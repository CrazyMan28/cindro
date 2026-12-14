/**
 * Brain (P02): what the bot thinks with. Core has one Brain per bot (`agent:<id>`), and Work and
 * Phone are shared by every bot, so the tabs say so. Save keeps the rest of the profile (its
 * fallback, limits and sign-in), says what it changed with Undo, and a change Core holds waits
 * for your OK. Each tab keeps its half-made change while you look at another.
 */
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { BrainProfile } from "../../../protocol/contractA/methods/howitworks";
import { type BotFacts, type Brains, serviceWords, useBrainLine, useBrains, useBrainTest, useModels, useRefetchBrains, useSaveBrain } from "../../../services/howitworks";
import { Skeleton } from "../../../ui/Skeleton";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { escCloses, useFold } from "./fold";
import { HeldNote, Part, Refusal, Unfold } from "./Part";

const ROLES = ["chat", "work", "phone"] as const;
type Role = (typeof ROLES)[number];

export function BrainPart({ bot }: { bot: BotFacts }) {
  const fold = useFold();
  const line = useBrainLine(bot.id);
  return (
    <Part title={copy.parts.brain} row="brain">
      <p className={s.summary}>{line.own ? copy.brain.own(line.model, serviceWords(line.provider)) : copy.brain.byDefault(line.model)}</p>
      <div className={s.buttons}>
        <button id={fold.id} type="button" className={p.small} aria-expanded={fold.open} onClick={fold.toggle}>
          {copy.brain.change}
        </button>
      </div>
      {fold.open && <Editor bot={bot} line={line} onDone={fold.close} />}
    </Part>
  );
}

function Editor({ bot, line, onDone }: { bot: BotFacts; line: ReturnType<typeof useBrainLine>; onDone: () => void }) {
  const brains = useBrains();
  const refetch = useRefetchBrains();
  const [role, setRole] = useState<Role>("chat");
  const id = useId();
  const refs = useRef(new Map<Role, HTMLButtonElement>());
  // Opening moves the focus to the chosen tab.
  useEffect(() => { refs.current.get("chat")?.focus(); }, []);
  const onKey = (e: KeyboardEvent) => {
    const i = ROLES.indexOf(role);
    const next =
      e.key === "ArrowRight" ? ROLES[(i + 1) % ROLES.length] : e.key === "ArrowLeft" ? ROLES[(i + ROLES.length - 1) % ROLES.length] : e.key === "Home" ? ROLES[0] : e.key === "End" ? ROLES[ROLES.length - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setRole(next);
    refs.current.get(next)?.focus();
  };
  const keyOf = (r: Role) => (r === "chat" ? `agent:${bot.id}` : r === "work" ? "worker.default" : "phone");
  return (
    <Unfold>
      <div className={s.editor} onKeyDown={escCloses(onDone)}>
        <div role="tablist" aria-label={copy.brain.tabs(bot.name)} className={p.tabs} onKeyDown={onKey}>
          {ROLES.map((r) => (
            <button
              key={r}
              ref={(el) => { if (el) refs.current.set(r, el); else refs.current.delete(r); }}
              type="button"
              role="tab"
              id={`${id}-${r}`}
              aria-selected={role === r}
              aria-controls={`${id}-${r}-panel`}
              tabIndex={role === r ? 0 : -1}
              className={p.tab}
              onClick={() => { setRole(r); }}
            >
              {copy.brain.roles[r]}
            </button>
          ))}
        </div>
        {ROLES.map((r) => {
          const key = keyOf(r);
          const own = brains?.profiles.find((x) => x.role_key === key);
          // Chat starts from what the bot thinks with now; Work and Phone from their shared Brain,
          // or from nothing: Core's own default isn't a service the app can name.
          const startProvider = r === "chat" && brains?.providers.includes(line.provider) ? line.provider : "";
          const start = own ?? { role_key: key, provider: startProvider, model: r === "chat" ? line.model : "", effort: "", fallback: [] };
          return (
            <div key={r} role="tabpanel" id={`${id}-${r}-panel`} aria-labelledby={`${id}-${r}`} hidden={role !== r} className={s.editor}>
              <p className={s.hint}>{copy.brain.roleHint[r]}</p>
              {r !== "chat" && <p className={s.note}>{copy.brain.shared}</p>}
              {brains ? (
                <RoleForm brains={brains} start={start} own={own} roleName={copy.brain.roles[r]} />
              ) : (
                <Skeleton loading onRetry={refetch}>
                  {null}
                </Skeleton>
              )}
            </div>
          );
        })}
        <div className={s.buttons}>
          <button type="button" className={p.small} onClick={onDone}>
            {copy.close}
          </button>
        </div>
      </div>
    </Unfold>
  );
}

type Edit = { provider?: string; model?: string; effort?: string };

function RoleForm({ brains, start, own, roleName }: { brains: Brains; start: BrainProfile; own: BrainProfile | undefined; roleName: string }) {
  // Only what you changed is held here: the rest follows Core, so a change elsewhere shows.
  const [edits, setEdits] = useState<Edit>({});
  const brain = useSaveBrain(roleName);
  const tester = useBrainTest();
  const listId = useId();
  const provider = edits.provider ?? start.provider;
  const model = edits.model ?? start.model;
  const effort = edits.effort ?? start.effort;
  const models = useModels(provider);
  const efforts = brains.efforts[provider] ?? [];
  const change = (next: Edit) => {
    setEdits((e) => ({ ...e, ...next }));
    tester.reset();
    brain.clear();
  };
  const pickProvider = (next: string) => { change({ provider: next, ...((brains.efforts[next] ?? []).includes(effort) ? {} : { effort: "" }) }); };
  const save = async (force: boolean) => {
    if (await brain.save(start.role_key, { provider, model: model.trim(), effort }, own, force)) setEdits({});
  };
  const toDefault = async () => {
    if (own && (await brain.toDefault(own))) setEdits({});
  };
  const fallback = (own?.fallback ?? [])
    .map((k) => {
      const f = brains.profiles.find((x) => x.role_key === k);
      return f ? copy.brain.own(f.model, serviceWords(f.provider)) : k;
    })
    .join(", ");
  const unsupported = brain.code === "unsupported";
  return (
    <>
      <div className={s.pair}>
        <label className={s.label}>
          {copy.brain.service}
          <select className={p.field} value={provider} onChange={(e) => { pickProvider(e.target.value); }}>
            {!provider && <option value="">{copy.brain.pickService}</option>}
            {provider && !brains.providers.includes(provider) && <option value={provider}>{serviceWords(provider)}</option>}
            {brains.providers.map((x) => (
              <option key={x} value={x}>
                {serviceWords(x)}
              </option>
            ))}
          </select>
        </label>
        <label className={s.label}>
          {copy.brain.model}
          <input className={p.field} list={listId} value={model} placeholder={copy.brain.modelHint} onChange={(e) => { change({ model: e.target.value }); }} />
          <datalist id={listId}>
            {models.map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
        </label>
        {efforts.length > 0 && (
          <label className={s.label}>
            {copy.brain.effort}
            <select className={p.field} value={effort} onChange={(e) => { change({ effort: e.target.value }); }}>
              <option value="">{copy.brain.effortDefault}</option>
              {efforts.map((x) => (
                <option key={x} value={x}>
                  {copy.brain.efforts[x] ?? x}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {fallback && <p className={s.hint}>{copy.brain.fallback(fallback)}</p>}
      {unsupported ? (
        <div className={s.editor}>
          <p className={s.note} role="alert">
            {copy.brain.unsupported(serviceWords(provider), model.trim())}
          </p>
          <div className={s.buttons}>
            <button type="button" className={p.small} disabled={brain.busy} onClick={() => { void save(true); }}>
              {copy.brain.anyway}
            </button>
            <button type="button" className={p.small} onClick={() => { brain.clear(); }}>
              {copy.brain.pickAnother}
            </button>
          </div>
        </div>
      ) : (
        <Refusal error={brain.error} />
      )}
      <HeldNote held={brain.held} onCancel={brain.cancelAsk} />
      <div aria-live="polite">
        {tester.testing && <p className={s.hint}>{copy.brain.testing}</p>}
        {tester.result && <p className={tester.result.ok ? s.note : s.error}>{tester.result.detail}</p>}
      </div>
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={brain.busy || !provider} onClick={() => { void save(false); }}>
          {copy.brain.save}
        </button>
        <button type="button" className={p.small} disabled={tester.testing || !provider} onClick={() => { tester.test(provider, model.trim()); }}>
          {copy.brain.test}
        </button>
        {own && (
          <button type="button" className={p.small} disabled={brain.busy} onClick={() => { void toDefault(); }}>
            {copy.brain.useDefault}
          </button>
        )}
      </div>
    </>
  );
}
