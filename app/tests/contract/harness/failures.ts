/**
 * Live suites that start jarvisd in beforeAll stop it in afterAll; this tells afterAll whether
 * a test failed, so `stop({failed})` prints the daemon's log and keeps it for the CI artifact.
 */
import { beforeEach, onTestFailed } from "vitest";

/** Call at a test file's top level. The returned function is true once any test has failed. */
export function trackFailures(): () => boolean {
  let failed = false;
  beforeEach(() => {
    onTestFailed(() => {
      failed = true;
    });
  });
  return () => failed;
}
