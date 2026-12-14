/**
 * Mounts the services (services.ts) for one link and keeps the stores fed (PLAN F09). Making the
 * services has no side effects; everything that listens or saves starts in an effect and stops in
 * its cleanup, so StrictMode's double render and an unmount leak nothing.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import type { CoreLink } from "../protocol/link/CoreLink";
import { localPersistStore } from "../query/persist";
import { createServices, ServicesContext } from "./services";

export function AppProvider({ link, children }: { link: CoreLink | null; children: ReactNode }) {
  // One set of services for the app's life: the link never changes after start (main.tsx).
  const [services] = useState(() => createServices(link, { persist: localPersistStore() }));

  useEffect(() => services.start(), [services]);
  useEffect(() => services.follow(), [services]);

  return (
    <ServicesContext value={services}>
      <QueryClientProvider client={services.query}>{children}</QueryClientProvider>
    </ServicesContext>
  );
}
