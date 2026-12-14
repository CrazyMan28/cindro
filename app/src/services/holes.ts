/**
 * Fills the rows Core skips live (S05). Core stores a user message in a chat that isn't a
 * talker's but pushes no session.event for it, so the thread would miss it and the sender would
 * never see its echo (and hold the next message for good). The store marks the first skipped seq
 * (`SessionView.hole`); this fetches the chat's latest history page once per hole.
 */
import type { StoreApi } from "zustand/vanilla";
import { historyParams } from "../screens/chat/threadModel";
import type { AppStore } from "../store/ingest";

interface HistoryLink {
  call(method: "session.history", params: ReturnType<typeof historyParams>): Promise<unknown>;
}

export function fillHoles(link: HistoryLink, app: StoreApi<AppStore>): () => void {
  const asked = new Map<string, number>();
  const check = () => {
    for (const [sid, s] of Object.entries(app.getState().data.sessions)) {
      if (s.hole === undefined || asked.get(sid) === s.hole) continue;
      asked.set(sid, s.hole);
      const params = historyParams(sid);
      link.call("session.history", params).then(
        (r) => { app.getState().applyResult("session.history", params, r); },
        () => undefined,
      );
    }
  };
  check();
  return app.subscribe(check);
}
