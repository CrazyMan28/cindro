/**
 * Names (P01, card `identity`): your name and Cindro's, saved on Enter or when you leave the field,
 * with Undo. The field keeps your place and your typing while Core answers; Esc puts back an edit;
 * an empty name is never sent.
 */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { settings, you as t } from "../../../copy/strings";
import { useCoreSettings } from "../../../services/settings";
import { useSaveSetting, useUndoToast, youWords } from "../../../services/you";
import { Refusal } from "./Refusal";
import { Section } from "./Section";
import * as s from "./you.css";

type Said = { kind: "ok" } | { kind: "empty" } | { kind: "refused"; text: string; retry: string };

function NameField({
  label,
  field,
  value,
  hint,
}: {
  label: string;
  field: "user_name" | "assistant_name";
  value: string;
  hint?: string;
}) {
  const id = useId();
  const save = useSaveSetting();
  const undo = useUndoToast();
  // What you typed, while it differs from Core's; undefined shows Core's value.
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [said, setSaid] = useState<Said | undefined>(undefined);
  const sent = useRef<string | undefined>(undefined);
  const send = (next: string) => {
    const before = value;
    sent.current = next;
    setSaid(undefined);
    save({ [field]: next }).then(
      () => {
        setSaid({ kind: "ok" });
        undo(t.nameSaved(next), () => save({ [field]: before }));
      },
      (e: unknown) => {
        sent.current = undefined;
        setSaid({ kind: "refused", text: youWords(e), retry: next });
      },
    );
  };
  const commit = (leaving: boolean) => {
    if (draft === undefined) return;
    const next = draft.trim();
    if (!next) {
      setDraft(undefined);
      setSaid({ kind: "empty" });
      return;
    }
    if (leaving && next === value) setDraft(undefined);
    if (next === value || next === sent.current) return;
    send(next);
  };
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>
        {label}
      </label>
      <div className={s.line}>
        <input
          id={id}
          className={s.input}
          type="text"
          value={draft ?? value}
          placeholder={hint}
          autoComplete="off"
          onChange={(e) => {
            setDraft(e.currentTarget.value);
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter") commit(false);
            if (e.key === "Escape" && draft !== undefined && draft !== value) {
              // Esc puts back the edit; only a clean field lets Esc close the sheet.
              e.preventDefault();
              e.stopPropagation();
              setDraft(undefined);
            }
          }}
          onBlur={() => {
            commit(true);
          }}
        />
        {said?.kind === "ok" && (
          <span className={s.ok} role="status">
            {t.saved}
          </span>
        )}
      </div>
      {said?.kind === "empty" && <Refusal text={t.nameEmpty} />}
      {said?.kind === "refused" && (
        <Refusal
          text={said.text}
          onRetry={() => {
            send(said.retry);
          }}
        />
      )}
    </div>
  );
}

export function NamesSection() {
  const q = useCoreSettings();
  const core = q.data;
  return (
    <Section
      row="names"
      title={settings.rows.names.label}
      loading={!core}
      onRetry={() => {
        void q.refetch();
      }}
    >
      {core && (
        <>
          <NameField label={t.yourName} field="user_name" value={core.user_name ?? ""} hint={t.yourNameHint} />
          <NameField label={t.myName} field="assistant_name" value={core.assistant_name ?? ""} />
        </>
      )}
    </Section>
  );
}
