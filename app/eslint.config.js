// @ts-check
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";
import cindro from "./tools/lint-rules/index.js";

const TESTS = "**/*.{test,spec}.{ts,tsx}";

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
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],
    },
  },
  // eslint-plugin-cindro (tools/lint-rules, ARCHITECTURE §10.1). No cindro rule runs on tests.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [TESTS],
    plugins: { cindro },
    rules: {
      "cindro/no-raw-style-values": "error",
      "cindro/empty-state-action": "error",
      "cindro/no-faint-on-raised": "error",
      "cindro/one-primary-per-card": "error",
      "cindro/no-raw-ids-in-simple": "error",
      "cindro/no-raw-motion-values": "error",
      "cindro/no-link-in-components": "error",
    },
  },
  {
    // Copy: src/copy and components. Style files (.css.ts) are not copy.
    files: ["src/copy/**/*.ts", "src/**/*.tsx"],
    ignores: [TESTS],
    plugins: { cindro },
    rules: {
      "cindro/glossary-copy": "error",
    },
  },
  {
    // Logs: the app, its harnesses and fakes, and the tools.
    files: ["src/**/*.{ts,tsx}", "tests/**/*.ts", "tools/**/*.{ts,js}", "design/**/*.ts", "*.ts"],
    ignores: [TESTS],
    plugins: { cindro },
    rules: {
      "cindro/no-secret-log": "error",
    },
  },
  {
    files: ["*.{js,ts}", "tools/**/*.{js,ts}", "tests/**/*.ts"],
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
