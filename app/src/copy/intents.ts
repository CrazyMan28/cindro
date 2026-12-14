/** S05 intent ghost chips: a fixed local table. Built in the green step. */
export interface Intent {
  id: string;
  phrases: readonly string[];
  label: string;
  to: string;
}

export const INTENTS: readonly Intent[] = [];

export function matchIntent(draft: string): Intent | undefined {
  void draft;
  return undefined;
}
