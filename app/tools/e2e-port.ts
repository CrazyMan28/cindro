/**
 * The port the Playwright webServer serves the built app on.
 *
 * Never the `bun run preview` port (4173): Playwright must build and serve the code under
 * test, not reuse a preview someone left running. Parallel worktrees on one host (PLAN wave
 * W2) each get their own port from a hash of their path, so their verify runs do not collide;
 * with `--strictPort` and `reuseExistingServer: false` a rare clash fails loudly instead of
 * testing another worktree's app. Set E2E_PORT to choose the port explicitly.
 */

/** The port of `bun run preview` (package.json). */
export const PREVIEW_PORT = 4173;

const FIRST = 4200;
const SPAN = 1000;

export function e2ePort(env: Readonly<Record<string, string | undefined>>, cwd: string): number {
  const raw = env.E2E_PORT;
  if (raw !== undefined && raw !== "") {
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error(`E2E_PORT must be a TCP port from 1024 to 65535, got "${raw}"`);
    }
    return port;
  }
  // FNV-1a over the path: stable for one worktree, spread across worktrees.
  let hash = 0x811c9dc5;
  for (let i = 0; i < cwd.length; i++) {
    hash ^= cwd.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return FIRST + (hash % SPAN);
}
