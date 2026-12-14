/**
 * A test runner that dies without calling stop(): starts the fake daemon through the harness,
 * prints {pid, home}, then exits (argv[4] "exit") or waits for a signal (argv[4] "wait").
 *
 *   bun runner.ts <jarvisd> <FAKE_JARVISD_OUT dir> exit|wait
 */
import { startJarvisd } from "../../../contract/harness/jarvisd";

const [bin, out, how] = process.argv.slice(2);
const d = await startJarvisd({ ...(bin ? { bin } : {}), env: { FAKE_JARVISD_OUT: out ?? "" } });
console.log(JSON.stringify({ pid: d.pid, home: d.home }));
if (how === "exit") process.exit(0);
setInterval(() => undefined, 1000);
