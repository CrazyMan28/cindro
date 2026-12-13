// TODO(F02): styles live in vanilla-extract `*.css.ts` files (ARCHITECTURE §6), which the
// `lint:style` glob (`src/**/*.css`) never matches, so this layer checks nothing yet. F02 must
// lint the `.css.ts` files (a custom syntax such as postcss-styled-syntax, or an ESLint rule)
// and add the "no raw hex outside tokens.css" rule, so its "stylelint passes" DoD means something.

/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-standard"],
  ignoreFiles: ["dist/**", "coverage/**", "src-tauri/**", "node_modules/**"],
};
