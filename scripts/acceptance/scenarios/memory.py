"""Prototype scenario `memory` — Memory: compaction & dreaming (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="memory",
    title="Memory: compaction & dreaming",
    dirs=('011', '012'),
    blurb="A long conversation is compacted to fit the budget while keeping decisions and rules word for word. Overnight “dreaming” merges duplicates and flags contradictions on a fixed budget, and never rewrites what you said.",
    steps=[
        step("A long chat fills the context (40 turns)", "E16"),
        step("Context compiler compacts to a 12k budget", "E16"),
        step("Overnight: a duplicate inferred fact and a contradiction exist", "E40"),
        step("Dreaming runs", "E40"),
    ],
    checks=[
        pending("Compaction fit the budget", "E16"),
        pending("Decisions, rules and blockers kept verbatim", "E16"),
        pending("Originals kept outside the prompt, summary cites them", "E16"),
        pending("Duplicate merged; contradiction flagged for you", "E40"),
        pending("Stated preferences untouched; budget respected", "E40"),
    ],
)
