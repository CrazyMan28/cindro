/**
 * Brain (P02): what the bot thinks with. Core has one Brain per bot (`agent:<id>`), and Work and
 * Phone are shared by every bot, so the tabs say so. Save, Use default and Test show Core's words;
 * a change Core holds waits for your OK.
 */
import { useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { BrainProfile } from "../../../protocol/contractA/methods/howitworks";
import { qk } from "../../../query/keys";
import { type BotFacts, type Brains, isHeld, useBrainLine, useBrains, useBrainTest, useCaller } from "../../../services/howitworks";
import { Skeleton } from "../../../ui/Skeleton";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { Part } from "./Part";

const ROLES = ["chat", "work", "phone"] as const;
type Role = (typeof ROLES)[number];

const service = (id: string) => copy.brain.services[id] ?? id;

export function BrainPart({ bot }: { bot: BotFacts }) {
  const [open, setOpen] = useState(false);
  const line = useBrainLine(bot.id);
  return (
    <Part title={copy.parts.brain}>
      <p className={s.summary}>{line.own ? copy.brain.own(line.model, service(line.provider)) : copy.brain.byDefault(line.model)}</p>
      {open ? (
        <Editor bot={bot} line={line} onDone={() => { setOpen(false); }} />
      ) : (
        <div className={s.buttons}>
          <button type="button" className={p.small} aria-expanded={false} onClick={() => { setOpen(true); }}>
            {copy.brain.change}
          </button>
        </div>
      )}
    </Part>
  );
}

function Editor({ bot, line, onDone }: { bot: BotFacts; line: ReturnType<typeof useBrainLine>; onDone: () => void }) {
  const brains = useBrains();
  const client = useQueryClient();
  const [role, setRole] = useState<Role>("chat");
  const id = useId();
  const refs = useRef(new Map<Role, HTMLButtonElement>());
  const onKey = (e: KeyboardEvent) => {
    const i = ROLES.indexOf(role);
    const next = e.key === "ArrowRight" ? ROLES[(i + 1) % ROLES.length] : e.key === "ArrowLeft" ? ROLES[(i + ROLES.length - 1) % ROLES.length] : undefined;
    if (!next) return;
    e.preventDefault();
    setRole(next);
    refs.current.get(next)?.focus();
  };
  const key = role === "chat" ? `agent:${bot.id}` : role === "work" ? "worker.default" : "phone";
  const own = brains?.profiles.find((x) => x.role_key === key);
  // Chat starts from what the bot thinks with now; Work and Phone from their shared Brain.
  const start: BrainProfile = own ?? { role_key: key, provider: role === "chat" ? line.provider : (brains?.providers[0] ?? ""), model: role === "chat" ? line.model : "", effort: "", fallback: [] };
  return (
    <div className={s.editor}>
      <div role="tablist" aria-label={copy.brain.tabs(bot.name)} className={p.tabs} onKeyDown={onKey}>
        {ROLES.map((r) => (
          <button
            key={r}
            ref={(el) => { if (el) refs.current.set(r, el); else refs.current.delete(r); }}
            type="button"
            role="tab"
            id={`${id}-${r}`}
            aria-selected={role === r}
            aria-controls={`${id}-panel`}
            tabIndex={role === r ? 0 : -1}
            className={p.tab}
            onClick={() => { setRole(r); }}
          >
            {copy.brain.roles[r]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${role}`} className={s.editor}>
        <p className={s.hint}>{copy.brain.roleHint[role]}</p>
        {role !== "chat" && <p className={s.note}>{copy.brain.shared}</p>}
        {brains ? <RoleForm key={`${key}:${own?.provider ?? ""}:${own?.model ?? ""}`} brains={brains} start={start} hasOwn={own !== undefined} roleName={copy.brain.roles[role]} /> : <Skeleton loading onRetry={() => { void client.invalidateQueries({ queryKey: qk.profileList() }); }}>{null}</Skeleton>}
      </div>
      <div className={s.buttons}>
        <button type="button" className={p.small} onClick={onDone}>
          {copy.brain.close}
        </button>
      </div>
    </div>
  );
}

function RoleForm({ brains, start, hasOwn, roleName }: { brains: Brains; start: BrainProfile; hasOwn: boolean; roleName: string }) {
  const [provider, setProvider] = useState(start.provider);
  const [model, setModel] = useState(start.model);
  const [effort, setEffort] = useState(start.effort);
  const [saved, setSaved] = useState(false);
  const call = useCaller();
  const client = useQueryClient();
  const tester = useBrainTest();
  const efforts = brains.efforts[provider] ?? [];
  const pickProvider = (next: string) => {
    setProvider(next);
    if (!(brains.efforts[next] ?? []).includes(effort)) setEffort("");
  };
  const reason = copy.brain.reason(roleName);
  const save = async (force: boolean) => {
    setSaved(false);
    const profile = { role_key: start.role_key, provider, model: model.trim(), effort };
    const r = await call.run("profile.set", force ? { profile, force: true } : { profile }, { reason });
    if (!r) return;
    void client.invalidateQueries({ queryKey: qk.profile() });
    if (!isHeld(r)) setSaved(true);
  };
  const toDefault = async () => {
    setSaved(false);
    const r = await call.run("profile.remove", { role_key: start.role_key }, { reason });
    if (!r) return;
    void client.invalidateQueries({ queryKey: qk.profile() });
    if (!isHeld(r)) setSaved(true);
  };
  return (
    <>
      <div className={s.pair}>
        <label className={s.label}>
          {copy.brain.service}
          <select className={p.field} value={provider} onChange={(e) => { pickProvider(e.target.value); }}>
            {!brains.providers.includes(provider) && <option value={provider}>{service(provider)}</option>}
            {brains.providers.map((id) => (
              <option key={id} value={id}>
                {service(id)}
              </option>
            ))}
          </select>
        </label>
        <label className={s.label}>
          {copy.brain.model}
          <input className={p.field} value={model} placeholder={copy.brain.modelHint} onChange={(e) => { setModel(e.target.value); }} />
        </label>
        {efforts.length > 0 && (
          <label className={s.label}>
            {copy.brain.effort}
            <select className={p.field} value={effort} onChange={(e) => { setEffort(e.target.value); }}>
              <option value="">{copy.brain.effortDefault}</option>
              {efforts.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      {call.held && <p className={s.note} role="status">{copy.waiting}</p>}
      {saved && <p className={s.note} role="status">{copy.saved}</p>}
      {tester.testing && <p className={s.hint} role="status">{copy.brain.testing}</p>}
      {tester.result && <p className={tester.result.ok ? s.note : s.error} role="status">{tester.result.detail}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={call.busy || !provider} onClick={() => { void save(false); }}>
          {copy.brain.save}
        </button>
        {call.code === "unsupported" && (
          <button type="button" className={p.small} disabled={call.busy} onClick={() => { void save(true); }}>
            {copy.brain.anyway}
          </button>
        )}
        <button type="button" className={p.small} disabled={tester.testing || !provider} onClick={() => { tester.test(provider, model.trim()); }}>
          {copy.brain.test}
        </button>
        {hasOwn && (
          <button type="button" className={p.small} disabled={call.busy} onClick={() => { void toDefault(); }}>
            {copy.brain.useDefault}
          </button>
        )}
      </div>
    </>
  );
}
