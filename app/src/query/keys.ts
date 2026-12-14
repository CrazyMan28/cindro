/**
 * Query keys (ARCHITECTURE 5.2): one place, so an event can name exactly what it changed.
 * Each key is a fresh tuple; compare with toEqual, not identity.
 */
export const qk = {
  bots: () => ["bots"] as const,
  devices: () => ["devices"] as const,
  policy: () => ["policy"] as const,
  models: () => ["models"] as const,
  memory: () => ["memory"] as const,
  notes: () => ["notes"] as const,
  prefs: () => ["prefs"] as const,
  profile: () => ["profile"] as const,
  mode: () => ["mode"] as const,
  proactive: () => ["proactive"] as const,
  /**
   * Under `proactive`, so a `proactive.changed` (Core's chief-of-staff items) refetches them too. Core
   * sends no event when a routine is added, changed or fires, so Home also refetches on a timer (S02).
   */
  schedules: () => ["proactive", "schedules"] as const,
  homeSummary: () => ["proactive", "home"] as const,
  workspace: () => ["workspace"] as const,
  jobs: () => ["jobs"] as const,
  coding: () => ["coding"] as const,
  desktop: () => ["desktop"] as const,
  onboarding: () => ["onboarding"] as const,
  auth: () => ["auth"] as const,
  phoneSettings: () => ["phone", "settings"] as const,
  manifest: () => ["manifest"] as const,
  tuiLayout: () => ["tui", "layout"] as const,
} as const;

export type QueryKeyName = keyof typeof qk;
