import rule from "../../../../tools/lint-rules/no-secret-log.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/protocol/link/WsLink.ts`;

tester.run("cindro/no-secret-log", rule, {
  valid: [
    { code: 'console.log("connected", state)', filename: f },
    { code: "console.warn(redact(frame))", filename: f },
    { code: 'console.error("bad token")', filename: f },
    { code: "logger.info(tokenSource)", filename: f },
    { code: "diagnose({ kind: 'late', method })", filename: f },
  ],
  invalid: [
    { code: "console.log(token)", filename: f, errors: [{ messageId: "secret" }] },
    { code: "console.log(opts.apiKey)", filename: f, errors: [{ messageId: "secret" }] },
    { code: "console.debug(`key ${api_key}`)", filename: f, errors: [{ messageId: "secret" }] },
    { code: 'console.info("pw " + password)', filename: f, errors: [{ messageId: "secret" }] },
    { code: "logger.warn({ secret })", filename: f, errors: [{ messageId: "secret" }] },
    { code: "log.error(identity.seed)", filename: f, errors: [{ messageId: "secret" }] },
    { code: "console.log(frame.sig)", filename: f, errors: [{ messageId: "secret" }] },
    { code: "console.log(pairCode)", filename: f, errors: [{ messageId: "secret" }] },
  ],
});
