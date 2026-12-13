// @ts-check
import noRawStyleValues from "./no-raw-style-values.js";
import emptyStateAction from "./empty-state-action.js";
import glossaryCopy from "./glossary-copy.js";
import noFaintOnRaised from "./no-faint-on-raised.js";
import noSecretLog from "./no-secret-log.js";
import onePrimaryPerCard from "./one-primary-per-card.js";
import noRawIdsInSimple from "./no-raw-ids-in-simple.js";
import noRawMotionValues from "./no-raw-motion-values.js";
import noLinkInComponents from "./no-link-in-components.js";
import { readFileSync } from "node:fs";

/** @type {{ version: string }} */
const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

/** eslint-plugin-cindro (local): the app's own rules (ARCHITECTURE §12, PLAN F10). */
export default {
  meta: { name: "eslint-plugin-cindro", version: pkg.version },
  rules: {
    "no-raw-style-values": noRawStyleValues,
    "empty-state-action": emptyStateAction,
    "glossary-copy": glossaryCopy,
    "no-faint-on-raised": noFaintOnRaised,
    "no-secret-log": noSecretLog,
    "one-primary-per-card": onePrimaryPerCard,
    "no-raw-ids-in-simple": noRawIdsInSimple,
    "no-raw-motion-values": noRawMotionValues,
    "no-link-in-components": noLinkInComponents,
  },
};
