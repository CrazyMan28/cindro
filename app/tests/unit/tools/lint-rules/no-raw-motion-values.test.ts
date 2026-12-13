import rule from "../../../../tools/lint-rules/no-raw-motion-values.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/Home.tsx`;
const raw = { messageId: "raw" };
const interval = { messageId: "interval" };

tester.run("cindro/no-raw-motion-values", rule, {
  valid: [
    { code: "<motion.div transition={motion.enter} animate={{ opacity: 1 }} />", filename: f },
    { code: "<motion.div transition={{ duration: s(ms('enter')), ease: ease.out }} />", filename: f },
    { code: "setTimeout(done, ms('copied'))", filename: f },
    { code: "setTimeout(done, 0)", filename: f },
    { code: "el.animate(frames, { duration: spec.blinkMs, easing: curve })", filename: f },
    // Non-motion timers use the timing tokens.
    { code: "setTimeout(search, wait('debounce'))", filename: f },
    { code: "const n = 0; setTimeout(f, n);", filename: f },
    { code: "const t = motion.card; const A = () => <motion.div transition={t} />;", filename: f },
    { code: "<motion.div variants={{ show: { opacity: 1, transition: motion.card } }} />", filename: f },
    { code: "<motion.ul transition={{ delayChildren: stagger(i) }} />", filename: f },
    { code: "animate(el, { x: 100 }, motion.card)", filename: f },
    // The motion module itself defines the numbers.
    { code: "export const spring = { stiffness: 400, damping: 30 };", filename: `${SRC}/design/motion.ts` },
    // Protocol timeouts are not motion; the shared clock owns the one interval.
    { code: "setTimeout(fail, 30000)", filename: `${SRC}/protocol/link/WsLink.ts` },
    { code: "setInterval(tick, 1000)", filename: `${SRC}/store/clock.ts` },
    // Tests may wait.
    { code: "setTimeout(done, 300)", filename: `${SRC}/ui/Button.test.tsx` },
    { code: "setTimeout(done, 300)", filename: `${SRC}/ui/useFlash.test.ts` },
  ],
  invalid: [
    { code: "<motion.div transition={{ duration: 0.3 }} />", filename: f, errors: [raw] },
    { code: "<motion.div transition={{ type: 'spring', stiffness: 300, damping: 20 }} />", filename: f, errors: [raw, raw] },
    { code: "<motion.div exit={{ opacity: 0, transition: { delay: 0.1 } }} />", filename: f, errors: [raw] },
    { code: "<motion.div transition={{ ease: [0.2, 0.8, 0.2, 1] }} />", filename: f, errors: [raw] },
    { code: "setTimeout(done, 300)", filename: f, errors: [raw] },
    { code: "el.animate(frames, { duration: 240 })", filename: f, errors: [raw] },
    { code: "el.animate(frames, 240)", filename: f, errors: [raw] },
    // Components never call setInterval: they subscribe to the shared clock.
    { code: "window.setInterval(tick, 1000)", filename: f, errors: [interval] },
    { code: "setInterval(tick, ms('tap'))", filename: f, errors: [interval] },
    { code: "setInterval(tick, 1000)", filename: `${SRC}/screens/home/useHome.ts`, errors: [interval] },
    // Same-file consts are resolved.
    { code: "const t = { duration: 0.3 }; const A = () => <motion.div transition={t} />;", filename: f, errors: [raw] },
    { code: "const DELAY = 300; setTimeout(g, DELAY);", filename: f, errors: [raw] },
    { code: "const curve = [0.2, 0.8, 0.2, 1]; const A = () => <motion.div transition={{ ease: curve }} />;", filename: f, errors: [raw] },
    // variants, standalone animate(), useSpring, stagger() and named easings.
    { code: "<motion.div variants={{ show: { opacity: 1, transition: { duration: 0.3 } } }} />", filename: f, errors: [raw] },
    { code: "animate(el, { x: 100 }, { duration: 0.3 })", filename: f, errors: [raw] },
    { code: "useSpring(0, { stiffness: 300, damping: 20 })", filename: f, errors: [raw, raw] },
    { code: "<motion.ul transition={{ delayChildren: stagger(0.1) }} />", filename: f, errors: [raw] },
    { code: '<motion.div transition={{ ease: "easeInOut" }} />', filename: f, errors: [raw] },
    // Hooks and helpers next to components (.ts in ui/, screens/, cards/, face/).
    { code: "setTimeout(g, 300)", filename: `${SRC}/ui/useFlash.ts`, errors: [raw] },
    { code: "setTimeout(g, 300)", filename: `${SRC}/screens/home/useHome.ts`, errors: [raw] },
    { code: "setTimeout(g, 300)", filename: `${SRC}/cards/useCardTimer.ts`, errors: [raw] },
    { code: "setTimeout(g, 300)", filename: `${SRC}/face/blink.ts`, errors: [raw] },
    { code: "setTimeout(g, 300)", filename: "C:\\repo\\app\\src\\ui\\useFlash.ts", errors: [raw] },
  ],
});
