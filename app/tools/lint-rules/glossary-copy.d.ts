import type { Rule } from "eslint";
declare const rule: Rule.RuleModule;
export default rule;
/** Internal words banned in copy (singular; plurals match by rule), from src/copy/glossary.json. */
export declare const BANNED: string[];
/** Internal word → the word shown instead. */
export declare const SHOWN: Record<string, string>;
