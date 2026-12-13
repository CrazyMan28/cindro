import rule from "../../../../tools/lint-rules/no-secret-log.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/protocol/link/WsLink.ts`;
const secret = { messageId: "secret" };

tester.run("cindro/no-secret-log", rule, {
  valid: [
    { code: 'console.log("connected", state)', filename: f },
    { code: "console.warn(redact(frame))", filename: f },
    { code: 'console.error("bad token")', filename: f },
    { code: "logger.info(tokenSource)", filename: f },
    { code: "diagnose({ kind: 'late', method })", filename: f },
    // A word that merely ends in a secret's letters, and public keys.
    { code: "console.log(spin)", filename: f },
    { code: "console.log(publicKey)", filename: f },
    { code: "console.log({ publicKey: k, public_key: p })", filename: f },
    // Not a logger.
    { code: "send(token)", filename: f },
    { code: "const { log } = Math; log(token);", filename: f },
    // Tests are not checked.
    { code: "console.log(token)", filename: `${SRC}/protocol/link/WsLink.test.ts` },
  ],
  invalid: [
    { code: "console.log(token)", filename: f, errors: [secret] },
    { code: "console.log(opts.apiKey)", filename: f, errors: [secret] },
    { code: "console.debug(`key ${api_key}`)", filename: f, errors: [secret] },
    { code: 'console.info("pw " + password)', filename: f, errors: [secret] },
    { code: "logger.warn({ secret })", filename: f, errors: [secret] },
    { code: "log.error(identity.seed)", filename: f, errors: [secret] },
    { code: "console.log(frame.sig)", filename: f, errors: [secret] },
    { code: "console.log(pairCode)", filename: f, errors: [secret] },
    // Any logger chain, computed level, or a level destructured from console.
    { code: "const { log } = console; log(token);", filename: f, errors: [secret] },
    { code: 'console["log"](token)', filename: f, errors: [secret] },
    { code: "window.console.log(token)", filename: f, errors: [secret] },
    { code: "class X { f(token: string) { this.logger.warn(token); } }", filename: f, errors: [secret] },
    { code: "deps.log.info(token)", filename: f, errors: [secret] },
    { code: "this.log.error(pin)", filename: f, errors: [secret] },
    // Every level.
    { code: "console.dir(token)", filename: f, errors: [secret] },
    { code: "console.table(token)", filename: f, errors: [secret] },
    { code: "console.assert(ok, token)", filename: f, errors: [secret] },
    { code: "console.group(token)", filename: f, errors: [secret] },
    { code: "console.groupCollapsed(token)", filename: f, errors: [secret] },
    { code: "logger.fatal(token)", filename: f, errors: [secret] },
    // Keys name secrets too, nested or not.
    { code: "console.log({ token: t })", filename: f, errors: [secret] },
    { code: "console.log({ auth: { apiKey: t } })", filename: f, errors: [secret] },
    // Through ?., ternaries, satisfies and method calls on the secret.
    { code: "console.log(o?.token)", filename: f, errors: [secret] },
    { code: 'console.log(b ? token : "")', filename: f, errors: [secret] },
    { code: "console.log(token satisfies string)", filename: f, errors: [secret] },
    { code: "console.log(token.slice(0, 6))", filename: f, errors: [secret] },
    // More secret names (ARCHITECTURE §4.7).
    { code: "console.log(proof)", filename: f, errors: [secret] },
    { code: "console.log(seedB64)", filename: f, errors: [secret] },
    { code: "console.log(secretKey)", filename: f, errors: [secret] },
    { code: "console.log(sessionKey)", filename: f, errors: [secret] },
    { code: "console.log(signingKey)", filename: f, errors: [secret] },
    { code: "console.log(h.authorization)", filename: f, errors: [secret] },
    { code: "console.log(cookie)", filename: f, errors: [secret] },
    { code: "console.log(bearer)", filename: f, errors: [secret] },
    { code: "console.log(otp)", filename: f, errors: [secret] },
    { code: "console.log(mnemonic)", filename: f, errors: [secret] },
    { code: "console.log(recoveryPin)", filename: f, errors: [secret] },
    // Harness and tool code outside src/ is checked too.
    { code: "console.log(token)", filename: "/repo/app/tests/fake-daemon/server.ts", errors: [secret] },
  ],
});
