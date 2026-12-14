/** Names (P01, card `identity`): your name and Cindro's, saved on Enter or when you leave the field. */
import { useId, useState, type FocusEvent, type KeyboardEvent } from "react";
import { settings, you as t } from "../../../copy/strings";
import { coreWords } from "../../../services/onboarding";
import { useCoreSettings } from "../../../services/settings";
import { useSaveSetting } from "../../../services/you";
import { Section } from "./Section";
import * as s from "./you.css";

function NameField({
  label,
  field,
  value,
}: {
  label: string;
  field: "user_name" | "assistant_name";
  value: string | undefined;
}) {
  const id = useId();
  const save = useSaveSetting();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | undefined>(
    undefined,
  );
  const commit = (el: HTMLInputElement) => {
    const next = el.value.trim();
    if (!next || next === (value ?? "")) return;
    setSaid(undefined);
    save({ [field]: next }).then(
      () => {
        setSaid({ ok: true, text: t.saved });
      },
      (e: unknown) => {
        setSaid({ ok: false, text: coreWords(e) });
      },
    );
  };
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>
        {label}
      </label>
      <div className={s.line}>
        <input
          id={id}
          key={value ?? ""}
          className={s.input}
          type="text"
          defaultValue={value ?? ""}
          autoComplete="off"
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter") commit(e.currentTarget);
          }}
          onBlur={(e: FocusEvent<HTMLInputElement>) => {
            commit(e.currentTarget);
          }}
        />
        {said && (
          <span className={said.ok ? s.ok : s.refusal} role="status">
            {said.text}
          </span>
        )}
      </div>
    </div>
  );
}

export function NamesSection() {
  const core = useCoreSettings().data;
  return (
    <Section row="names" title={settings.rows.names.label}>
      <NameField label={t.yourName} field="user_name" value={core?.user_name} />
      <NameField
        label={t.myName}
        field="assistant_name"
        value={core?.assistant_name}
      />
    </Section>
  );
}
