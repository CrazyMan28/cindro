/**
 * Plain CSS in src/ (vanilla-extract styles are checked by ESLint's cindro/no-raw-style-values).
 * Raw hex is only allowed in the generated src/design/tokens.css.
 */
/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-standard"],
  ignoreFiles: ["dist/**", "coverage/**", "src-tauri/**", "node_modules/**", "**/src/design/tokens.css"],
  rules: {
    "color-no-hex": true,
    "color-named": "never",
  },
};
