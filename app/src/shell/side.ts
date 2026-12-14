/**
 * The side slot (S07): a column on expanded and large windows, which the Now pill folds to its
 * 56 px strip and back; a sheet (`?now`) on medium and compact. The frame provides it.
 */
import { createContext, useContext } from "react";

export interface Side {
  kind: "column" | "sheet" | "none";
  /** The column is full width (not folded). */
  open: boolean;
  toggle: () => void;
}

export const SideContext = createContext<Side>({ kind: "none", open: true, toggle: () => undefined });

export const useSide = (): Side => useContext(SideContext);
