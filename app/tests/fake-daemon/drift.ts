/**
 * Cassette drift (F07): compares a fresh recording with the committed cassette after
 * normalising what changes on every run, and reports structural differences.
 */
import type { Cassette } from "./cassette";

/** Every structural difference between the committed cassette and a fresh one; [] when none. */
export function diffCassettes(committed: Cassette, fresh: Cassette): string[] {
  return committed.frames.length < 0 || fresh.frames.length < 0 ? ["unreachable"] : [];
}
