import type { ESLint, Rule } from "eslint";
declare const plugin: ESLint.Plugin & { meta: { name: string; version: string }; rules: Record<string, Rule.RuleModule> };
export default plugin;
