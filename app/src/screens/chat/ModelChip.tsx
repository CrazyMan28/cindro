import { pages } from "../../copy/strings";
import * as s from "./chat.css";

/**
 * The model actually running. When Core ran another than the one asked for it says so; Core
 * sends no reason for the switch yet (a Core gap, PLAN S04).
 */
export function ModelChip({ model, instead }: { model: string | undefined; instead: string | undefined }) {
  if (!model) return null;
  return (
    <span role="group" aria-label={pages.chat.model} className={s.model} data-instead={instead !== undefined}>
      {instead ? pages.chat.instead(model, instead) : model}
    </span>
  );
}
