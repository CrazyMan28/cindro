"""Prototype scenario `search` — Search, graph & revoke (docs/redesign/prototype/scenarios.js).

Steps and checks are the prototype's, word for word; each is tagged with the epic whose work
makes it real. Pending checks name that epic. Baseline checks run against today's jarvisd.
"""

from verifier import scenario, step, pending, live

SCENARIO = scenario(
    id="search",
    title="Search, graph & revoke",
    dirs=('030', '011', '012', '032'),
    blurb="One search finds the lesson, the PR, the session and the skill. Revoking GitHub removes PRs. School scope can’t see business records or graph nodes. Graph corrections, merges and source removal cascade.",
    steps=[
        step("⌘K “reconnect” on the laptop", "E36"),
        step("Revoke the GitHub connector", "E36"),
        step("Sage’s scoped search and graph walk", "E37"),
        step("You merge a duplicate node and correct a guessed relation", "E37"),
        step("You remove the Canvas source", "E37"),
        step("Semantic search: “chat loses my last message after wifi drops”", "E36"),
    ],
    checks=[
        pending("Found the lesson and the PR (and the palette showed them)", "E36"),
        pending("Found the skill", "E36"),
        pending("PR results gone after revoke", "E36"),
        pending("School scope saw no business records", "E36"),
        pending("Graph walk respected scope", "E37"),
        pending("Merge and correction applied", "E37"),
        pending("Removing a source removed its derived links", "E37"),
        pending("Semantic match found the lesson without the exact words", "E36"),
        pending("A bot without GitHub access doesn’t see PR results", "E36"),
        pending("Results show index time and incomplete coverage when the laptop is off", "E36"),
    ],
    plan=[
        pending("Results cite their source and open it through a deep link", "E36", note="CINDRO_PLAN.md A030.2 (not simulated in the prototype)"),
        pending("A large index under CI load stays within its latency budget", "E36", note="CINDRO_PLAN.md A030.4 (not simulated in the prototype)"),
        pending("An authorized dependency impact is detected across linked project/VM/task/deadline records", "E37", note="CINDRO_PLAN.md A032.1 (not simulated in the prototype)"),
    ],
)
