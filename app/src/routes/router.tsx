/**
 * The routes (PLAN F09, ARCHITECTURE 5.3), code-based. Overlays live in search params so Back
 * closes them: ?sheet= (the Cindro sheet), ?ask=, ?panel=, ?card=. Bad places go somewhere sane:
 * `/` and unknown paths to /home, an unknown task kind to the bot's page, an unknown inbox
 * segment to Needs you.
 */
import { createRootRoute, createRoute, createRouter, Navigate, redirect, type RouterHistory } from "@tanstack/react-router";
import { Shell } from "../shell/Shell";
import { Connect } from "../screens/connect/Connect";
import { Home } from "../screens/home/Home";
import { InboxPage } from "../screens/inbox/InboxPage";
import { SetupPage } from "../screens/setup/SetupPage";
import { TaskPage } from "./pages";
import { BotSpace } from "../screens/chat/BotSpace";
import { BotsIndex } from "../screens/bots/BotsIndex";
import { Popout } from "../screens/popout/Popout";
import { inboxSegment, INBOX_SEGMENTS, parseSearch, taskKind } from "./search";

const rootRoute = createRootRoute({
  validateSearch: (raw: Record<string, unknown>) => parseSearch(raw),
  component: Shell,
  notFoundComponent: () => <Navigate to="/home" replace />,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    redirect({ to: "/home", replace: true, throw: true });
  },
});

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/home", component: Home });
const teamRoute = createRoute({ getParentRoute: () => rootRoute, path: "/team", component: BotsIndex });
const botRoute = createRoute({ getParentRoute: () => rootRoute, path: "/team/$botId", component: BotSpace });
const chatRoute = createRoute({ getParentRoute: () => rootRoute, path: "/team/$botId/s/$sessionId", component: BotSpace });
const taskRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/team/$botId/task/$kind",
  beforeLoad: ({ params }) => {
    if (!taskKind(params.kind)) redirect({ to: "/team/$botId", params: { botId: params.botId }, replace: true, throw: true });
  },
  component: TaskPage,
});
const inboxIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  beforeLoad: () => {
    redirect({ to: "/inbox/$segment", params: { segment: INBOX_SEGMENTS[0] }, replace: true, throw: true });
  },
});
const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox/$segment",
  beforeLoad: ({ params }) => {
    const segment = inboxSegment(params.segment);
    if (segment !== params.segment) redirect({ to: "/inbox/$segment", params: { segment }, replace: true, throw: true });
  },
  component: InboxPage,
});
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: "/setup", component: SetupPage });
const connectRoute = createRoute({ getParentRoute: () => rootRoute, path: "/connect", component: Connect });
/** L03: a card in its own window; the Shell draws no chrome here. */
const popoutRoute = createRoute({ getParentRoute: () => rootRoute, path: "/popout/$sessionId/$cardId", component: Popout });

export const routeTree = rootRoute.addChildren([
  indexRoute,
  homeRoute,
  teamRoute,
  botRoute,
  chatRoute,
  taskRoute,
  inboxIndexRoute,
  inboxRoute,
  setupRoute,
  connectRoute,
  popoutRoute,
]);

export function createAppRouter(history: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: false });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
