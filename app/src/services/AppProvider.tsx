/** Mounts the services (services.ts) for one link and keeps the stores fed (PLAN F09). */
import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo } from "react";
import type { CoreLink } from "../protocol/link/CoreLink";
import { attachInvalidation } from "../query/invalidation";
import { localPersistStore } from "../query/persist";
import { createServices, seed, ServicesContext } from "./services";

export function AppProvider({ link, children }: { link: CoreLink | null; children: ReactNode }) {
  const services = useMemo(() => createServices(link, { persist: localPersistStore() }), [link]);

  useEffect(() => {
    if (!link) return;
    const { app, query } = services;
    const offs = [
      app.getState().attach(link),
      attachInvalidation(link, query),
      link.onState((st) => { if (st === "connected") void seed(link, app); }),
    ];
    if (link.state === "connected") void seed(link, app);
    else void link.connect().catch(() => undefined);
    return () => { for (const off of offs) off(); };
  }, [link, services]);

  return (
    <ServicesContext value={services}>
      <QueryClientProvider client={services.query}>{children}</QueryClientProvider>
    </ServicesContext>
  );
}

