// @ts-check
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";
import cindro from "./tools/lint-rules/index.js";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "src-tauri/target/**",
      "src-tauri/gen/**",
      // Design references (mockups), not app code.
      "docs/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      cindro,
    },
    rules: {
      "cindro/no-raw-style-values": "error",
      "cindro/no-link-in-components": "error",
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],
    },
  },
  {
    files: ["*.{js,ts}", "tools/**/*.ts", "tests/**/*.ts"],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Plain JS configs are in no tsconfig, so they get the rules that need no type info.
    files: ["eslint.config.js", "stylelint.config.js", "tools/lint-rules/**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
