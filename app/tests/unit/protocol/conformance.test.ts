import { linkConformance } from "../../contract/link-conformance";
import { outboxConformance } from "../../contract/outbox-conformance";
import { FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { WsLink } from "../../../src/protocol/link/WsLink";
import { TauriLink } from "../../../src/protocol/link/TauriLink";
import { startFakeDaemon } from "../../contract/fakeDaemon";
import { fakeTauri } from "../../contract/fakeTauri";

linkConformance("FakeLink", () => {
  const core = new FakeCore();
  return Promise.resolve({ link: new FakeLink(core), core, dispose: () => undefined });
});

linkConformance("WsLink", async () => {
  const d = await startFakeDaemon({ token: "t0k" });
  return { link: new WsLink({ url: d.url, token: "t0k" }), core: d.core, dispose: () => d.close() };
});

linkConformance("TauriLink", () => {
  const core = new FakeCore();
  const ipc = fakeTauri(core);
  return Promise.resolve({ link: new TauriLink(ipc), core, dispose: () => undefined });
});

outboxConformance("FakeLink", ({ store }) => {
  const core = new FakeCore();
  return Promise.resolve({ link: new FakeLink(core, { outbox: store }), core, dispose: () => undefined });
});

outboxConformance("WsLink", async ({ store }) => {
  const d = await startFakeDaemon({ token: "t0k" });
  return { link: new WsLink({ url: d.url, token: "t0k", outbox: store }), core: d.core, dispose: () => d.close() };
});

outboxConformance("TauriLink", ({ store }) => {
  const core = new FakeCore();
  return Promise.resolve({ link: new TauriLink(fakeTauri(core, { store })), core, dispose: () => undefined });
});
