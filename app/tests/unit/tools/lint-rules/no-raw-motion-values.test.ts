import rule from "../../../../tools/lint-rules/no-raw-motion-values.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/Home.tsx`;

tester.run("cindro/no-raw-motion-values", rule, {
  valid: [
    { code: "<motion.div transition={motion.enter} animate={{ opacity: 1 }} />", filename: f },
    { code: "<motion.div transition={{ duration: s(ms('enter')), ease: ease.out }} />", filename: f },
    { code: "setTimeout(done, ms('copied'))", filename: f },
    { code: "setTimeout(done, 0)", filename: f },
    { code: "el.animate(frames, { duration: spec.blinkMs, easing: curve })", filename: f },
    // The motion module itself defines the numbers.
    { code: "export const spring = { stiffness: 400, damping: 30 };", filename: `${SRC}/design/motion.ts` },
    // Protocol timeouts are not motion.
    { code: "setTimeout(fail, 30000)", filename: `${SRC}/protocol/link/WsLink.ts` },
  ],
  invalid: [
    { code: "<motion.div transition={{ duration: 0.3 }} />", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<motion.div transition={{ type: 'spring', stiffness: 300, damping: 20 }} />", filename: f, errors: [{ messageId: "raw" }, { messageId: "raw" }] },
    { code: "<motion.div exit={{ opacity: 0, transition: { delay: 0.1 } }} />", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<motion.div transition={{ ease: [0.2, 0.8, 0.2, 1] }} />", filename: f, errors: [{ messageId: "raw" }] },
    { code: "setTimeout(done, 300)", filename: f, errors: [{ messageId: "raw" }] },
    { code: "window.setInterval(tick, 1000)", filename: f, errors: [{ messageId: "raw" }] },
    { code: "el.animate(frames, { duration: 240 })", filename: f, errors: [{ messageId: "raw" }] },
    { code: "el.animate(frames, 240)", filename: f, errors: [{ messageId: "raw" }] },
  ],
});
