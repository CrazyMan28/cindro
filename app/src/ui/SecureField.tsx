/**
 * A secret field (S06 recovery PIN; later the vault cards): the value lives only in the input
 * itself. It never enters React state, a store or a log; the owner takes it once, at send, and
 * the field is cleared at the same moment. Only its shape (how long, digits only) is reported,
 * so a form can enable its button.
 */
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import * as s from "./ui.css";

export interface SecureShape {
  length: number;
  digits: boolean;
}

export interface SecureFieldHandle {
  /** Reads the value and clears the field. */
  take(): string;
  clear(): void;
  focus(): void;
  /** Whether both fields hold the same value (compared here, never handed out). */
  sameAs(other: SecureFieldHandle | null): boolean;
}

const DIGITS = /^\d*$/;
/** A private key for comparing two fields without exposing either value. */
const READ = Symbol("read");

export function SecureField({ ref, label, numeric = false, disabled = false, placeholder, onShape }: {
  ref: Ref<SecureFieldHandle>;
  label: string;
  numeric?: boolean;
  disabled?: boolean;
  placeholder?: string;
  onShape?: (shape: SecureShape) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Leaving with a value typed in zeroes it: nothing waits in a detached node for the GC.
  useEffect(() => {
    const el = input.current;
    return () => { if (el) el.value = ""; };
  }, []);
  const peek = useRef(() => input.current?.value ?? "");
  useImperativeHandle(ref, () => {
    const clear = () => {
      if (input.current) input.current.value = "";
      onShape?.({ length: 0, digits: true });
    };
    const handle: SecureFieldHandle & { [READ]: () => string } = {
      take: () => {
        const v = peek.current();
        clear();
        return v;
      },
      clear,
      focus: () => { input.current?.focus(); },
      sameAs: (other) => {
        const read = other ? (other as Partial<Record<typeof READ, () => string>>)[READ] : undefined;
        return read !== undefined && read() === peek.current();
      },
      [READ]: () => peek.current(),
    };
    return handle;
  }, [onShape]);
  return (
    <input
      ref={input}
      type="password"
      className={s.secure}
      aria-label={label}
      // A secret is not a login: no browser or password manager offers to keep it.
      autoComplete="new-password"
      name="cindro-secret"
      data-1p-ignore=""
      data-lpignore="true"
      data-form-type="other"
      placeholder={placeholder}
      spellCheck={false}
      inputMode={numeric ? "numeric" : undefined}
      disabled={disabled}
      onChange={(e) => { onShape?.({ length: e.target.value.length, digits: DIGITS.test(e.target.value) }); }}
    />
  );
}
