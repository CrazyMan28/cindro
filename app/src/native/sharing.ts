/**
 * Sharing on this computer (P04, FEATURES N.lend-settings): which of this Windows computer's
 * environments bots may use. Core's `mcp.provider.self.configure` needs the engine's signed proof,
 * which only the Windows app holds, so the change goes through native (N04). Until N04 lands every
 * build answers `unsupported`, and the panel says where Sharing is set up.
 */
export type ShareChoice = "off" | "ask";

export interface SharingPatch {
  environments?: Record<string, ShareChoice>;
  enabled?: boolean;
}

export interface SharingNative {
  /** Rejects with an error carrying `code` (`unsupported` where there's no Windows app). */
  configure(patch: SharingPatch): Promise<void>;
}

export function browserSharing(): SharingNative {
  return {
    configure: () => Promise.reject(Object.assign(new Error("unsupported"), { code: "unsupported" })),
  };
}
