/**
 * Two SecureFields that set a new recovery PIN (S06's approval sheet, S12's computer switch).
 * Only the fields' shapes are kept in state; the PIN itself stays in the first field until
 * `take()` reads it once and clears both.
 */
import { type RefObject, useCallback, useRef, useState } from "react";
import { PIN_PATTERN } from "../protocol/contractA/methods/approvals";
import type { SecureFieldHandle, SecureShape } from "./SecureField";

const PIN_MIN = 6;
const PIN_MAX = 12;
const EMPTY: SecureShape = { length: 0, digits: true };
const pinOk = (sh: SecureShape) => sh.digits && sh.length >= PIN_MIN && sh.length <= PIN_MAX;

export interface PinPair {
  onFirst: (sh: SecureShape) => void;
  onAgain: (sh: SecureShape) => void;
  /** Both fields hold the same 6 to 12 digits. */
  ready: boolean;
  /** The second field is as long as the first but differs. */
  mismatch: boolean;
  /** Reads the PIN once and clears both fields; undefined when it isn't 6 to 12 digits. */
  take: () => string | undefined;
}

/** The two fields' refs, then their state and `take`. */
export function usePinPair(): [RefObject<SecureFieldHandle | null>, RefObject<SecureFieldHandle | null>, PinPair] {
  const first = useRef<SecureFieldHandle>(null);
  const again = useRef<SecureFieldHandle>(null);
  const [a, setA] = useState<SecureShape>(EMPTY);
  const [b, setB] = useState<SecureShape>(EMPTY);
  const [same, setSame] = useState(false);
  const onFirst = useCallback((sh: SecureShape) => { setA(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);
  const onAgain = useCallback((sh: SecureShape) => { setB(sh); setSame(first.current?.sameAs(again.current) ?? false); }, []);
  const take = useCallback((): string | undefined => {
    const v = first.current?.take() ?? "";
    again.current?.clear();
    setSame(false);
    return PIN_PATTERN.test(v) ? v : undefined;
  }, []);
  return [first, again, { onFirst, onAgain, ready: pinOk(a) && pinOk(b) && same, mismatch: pinOk(a) && b.length >= a.length && !same, take }];
}
