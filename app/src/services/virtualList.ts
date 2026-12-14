/**
 * A virtualized list over TanStack's virtual-core (S04's thread). This is react-virtual's own
 * small hook without its direct-DOM mode: one Virtualizer per list, re-rendered when it changes.
 * The app does not run the React Compiler, so its fresh-functions-each-render API is safe here.
 */
import {
  elementScroll,
  observeElementOffset,
  observeElementRect,
  type PartialKeys,
  Virtualizer,
  type VirtualizerOptions,
} from "@tanstack/virtual-core";
import { useLayoutEffect, useReducer, useState } from "react";
import { flushSync } from "react-dom";

export type VirtualListOptions = PartialKeys<
  VirtualizerOptions<HTMLDivElement, HTMLDivElement>,
  "observeElementRect" | "observeElementOffset" | "scrollToFn"
>;

export function useVirtualList(options: VirtualListOptions): Virtualizer<HTMLDivElement, HTMLDivElement> {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const full: VirtualizerOptions<HTMLDivElement, HTMLDivElement> = {
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    ...options,
    onChange: (instance, sync) => {
      if (sync) flushSync(bump);
      else bump();
      options.onChange?.(instance, sync);
    },
  };
  const [list] = useState(() => new Virtualizer(full));
  list.setOptions(full);
  useLayoutEffect(() => list._didMount(), [list]);
  useLayoutEffect(() => { list._willUpdate(); });
  return list;
}
