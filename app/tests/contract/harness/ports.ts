/** A free TCP port on loopback (the OS picks; the socket is closed before returning). */
import { createServer } from "node:net";

export const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer();
    s.unref();
    s.on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => { ok(typeof a === "object" && a ? a.port : 0); });
    });
  });
