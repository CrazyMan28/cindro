/**
 * Sharing on this computer (P04, FEATURES N.lend-settings): which of this Windows computer's
 * environments bots may use. Core's `mcp.provider.self.configure` needs the engine's signed proof,
 * which only the Windows app holds, so the change goes through native (N04). Until N04 lands every
 * build answers `unsupported`, and the panel says where Sharing is set up.
 */
/** What the app asks for: off, or Ask (every use asks you). */
export type ShareChoice = "off" | "ask";
/** What Core may hold: `on` (bots use it without asking) can be set elsewhere (`devices.lend.set`). */
export type ShareState = ShareChoice | "on";

/** Only the parts the user changed; N04 merges them into the live selection. */
export interface SharingPatch {
  environments?: Record<string, ShareChoice>;
  /** Sharing on or off (Core stores off as `paused`). */
  enabled?: boolean;
  /** Which bots may use this computer (bot ids). */
  bots?: string[];
  /** The shared folders. */
  directories?: string[];
}

export interface SharingNative {
  /**
   * Applies `patch` through the Windows engine. The contract for N04: Core's
   * `mcp.provider.self.configure` replaces the whole selection (`environments`, `enabled`, `bots`
   * and `directories` are all required; `provider_environments` is replaced, not merged), so the
   * engine reads `mcp.provider.self.status` first and sends that selection with only this patch's
   * parts changed. A patch never wipes the environments, bots or folders it doesn't name.
   *
   * Rejects with an error carrying `code` (`unsupported` where there's no Windows app).
   */
  configure(patch: SharingPatch): Promise<void>;
}

export function browserSharing(): SharingNative {
  return {
    configure: () => Promise.reject(Object.assign(new Error("unsupported"), { code: "unsupported" })),
  };
}
