/**
 * Intent ghost chips (S05, DESIGN §5 `<IntentChip>`): a fixed local table, never the model. A
 * phrase in the draft (whole words, any case) offers one chip above the composer; Tab or a tap
 * opens the place. S06 and S11 add their card intents here.
 */
import type { Sheet } from "../routes/search";

export interface Intent {
  id: string;
  phrases: readonly string[];
  label: string;
  /** The page to open. */
  to: string;
  /** Or a Cindro sheet tile, opened over the current page. */
  sheet?: Sheet;
  /** Or, in a chat, a setup card shown in that chat (S11). */
  card?: "pair";
}

export const INTENTS: readonly Intent[] = [
  { id: "pair", phrases: ["set up my phone", "pair my phone", "connect my phone", "add my phone"], label: "↵ Show the pair card", to: "/home", sheet: "connected", card: "pair" },
  { id: "inbox", phrases: ["open my inbox", "open the inbox", "open inbox", "show my inbox", "what needs me"], label: "↵ Open Inbox", to: "/inbox" },
  { id: "team", phrases: ["show my team", "open my team", "open team", "show my bots"], label: "↵ Open Team", to: "/team" },
  { id: "home", phrases: ["go home", "open home", "show home"], label: "↵ Open Home", to: "/home" },
  { id: "safety", phrases: ["safety settings", "open safety", "stop settings"], label: "↵ Open Safety", to: "/home", sheet: "safety" },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MATCHERS = INTENTS.map((i) => ({
  intent: i,
  re: new RegExp(`(^|[^\\p{L}\\p{N}])(${i.phrases.map((p) => escape(p).replace(/ +/g, "\\s+")).join("|")})(?=$|[^\\p{L}\\p{N}])`, "iu"),
}));

/** The first intent whose phrase is in the draft, as whole words. */
export function matchIntent(draft: string): Intent | undefined {
  if (!draft.trim()) return undefined;
  return MATCHERS.find((m) => m.re.test(draft))?.intent;
}
