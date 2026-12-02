"""Global rule 3 (CINDRO_PLAN.md): user-approved security rules survive memory compaction, model swaps
and restarts. Issue E02.09. Not a prototype scenario; it is the suite's own conformance test and
feeds E42.06 (one CI test per global rule).

Today only the restart leg can run for real, against the trust rules jarvisd already stores
(policy.add / policy.test). Set JARVIS_ACCEPT_RESTART_CMD (e.g. "systemctl --user restart jarvisd")
on a disposable daemon to run it; the probe adds a deny rule, restarts, reconnects, re-checks the
decision and removes the rule.
"""

from verifier import scenario, step, pending, live
import probes

SCENARIO = scenario(
    id="rules_survive",
    title="Rules survive compaction, model swaps and restarts (global rule 3)",
    dirs=("024", "019", "011", "023"),
    prototype=False,
    blurb="A rule the user approved keeps deciding after the chat is compacted, after the bot's model "
          "or provider changes, and after the server restarts.",
    steps=[
        step("You approve a standing rule: ask before CI reruns after 10pm (fingerprint)", "E10"),
        step("A long chat is compacted to the context budget", "E16"),
        step("The bot's model is swapped (and its provider changed)", "E14"),
        step("The security judge model is changed", "E09"),
        step("cindro-core restarts", "E07"),
        step("The same CI rerun is attempted after 10pm", "E08"),
    ],
    checks=[
        pending("The rule is in the persistent constitution, not in chat memory", "E09"),
        pending("After compaction the rule is still enforced and still quoted verbatim in context", "E16"),
        pending("After a model/provider swap the rule still decides (policy, not prompt)", "E14"),
        pending("A changed judge model cannot override or drop the rule", "E09"),
        pending("After a restart the rule still asks, with the same rule id in the audit", "E08"),
    ],
    baseline=[
        live("Today: a stored trust rule still decides after a jarvisd restart", probes.rule_survives_restart,
             epic="E08", needs=probes.NEEDS_RESTART),
    ],
)
