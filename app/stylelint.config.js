/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-standard"],
  ignoreFiles: ["dist/**", "coverage/**", "src-tauri/**", "node_modules/**"],
};
