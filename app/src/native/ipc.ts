/**
 * The one IPC shape every native bridge uses: TauriLink (Contract A through Rust) and the
 * desktop natives (`./index.ts`). `@tauri-apps/api`'s `invoke` and `listen` fit it; tests and the
 * browser dev build pass fakes, so nothing here needs Tauri.
 */
export interface TauriIpc {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  listen(event: string, fn: (e: { payload: unknown }) => void): Promise<() => void>;
  /**
   * F12: a Tauri `Channel` whose messages are the raw binary frames Rust passes on (passed to
   * `link_frames`). Without it the link gets no frames.
   */
  channel?(onMessage: (data: ArrayBuffer) => void): unknown;
}
