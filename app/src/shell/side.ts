/**
 * The side slot (S07): a column on expanded and large windows, which the Now pill folds to its
 * 56 px strip and back; a sheet (`?now`) on medium and compact. The frame provides it.
 */
import { createContext, createRef, type RefObject, useContext } from "react";

export interface Side {
  kind: "column" | "sheet" | "none";
  /** The column is full width (not folded). */
  open: boolean;
  toggle: () => void;
  /** The Now pill: the Now sheet grows from it and gives focus back to it. */
  pill: RefObject<HTMLButtonElement | null>;
}

export const SideContext = createContext<Side>({ kind: "none", open: true, toggle: () => undefined, pill: createRef() });

export const useSide = (): Side => useContext(SideContext);
