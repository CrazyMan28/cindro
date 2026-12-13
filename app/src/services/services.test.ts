/** F09: the services restore the saved Query cache at start and keep saving it. */
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { memoryPersistStore, persistQueryCache } from "../query/persist";
import { createServices } from "./services";

describe("createServices and the Query cache", () => {
  it("restores what the last run saved", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const before = new QueryClient();
      const stop = persistQueryCache(before, store, { throttleMs: 10, now: () => 1 });
      before.setQueryData(["bots"], [{ id: "exec" }]);
      vi.advanceTimersByTime(10);
      stop();
      const s = createServices(null, { persist: store });
      expect(s.query.getQueryData(["bots"])).toEqual([{ id: "exec" }]);
      s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
