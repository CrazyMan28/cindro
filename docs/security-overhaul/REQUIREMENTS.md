# Cindro — Complete Security, Permissions and Auto-Review Overhaul

**Repository:** https://github.com/CrazyMan28/cindro

**Target branch:** `main`

Create a new implementation branch from the latest `main` and ultimately open a comprehensive PR targeting `main`.

You are authorized to investigate, design, implement, refactor, test, review, commit, push, and fix relevant CI failures.

This is a substantial product and architecture overhaul. Do not treat it as a small UI improvement.

# 1. Background and Current Problems

Cindro already contains a substantial security architecture, including deterministic policies, an independent AI security judge, classifier integration, intent envelopes, standing authorizations, bot permissions, trust stages, signed actions, approval delivery, audit logging, and device authorization.

However, the current implementation does not deliver the intended user experience.

Problems observed in actual usage:

- Selecting Auto mode still produces excessive approval notifications.
- Ordinary authorized tasks frequently require repeated manual approvals.
- The security judge may never receive an action because earlier policy layers intercept it.
- Global Auto mode does not reliably behave as a global setting.
- Newly created bots can inherit hidden restrictions that contradict global settings.
- Permissions, security settings, classifiers, judges, trust stages, and authorization controls are spread across confusing interfaces.
- Important functionality is difficult or impossible to configure through the normal UI.
- Users must understand internal tool names, schemas, or policy mechanisms to create useful rules.
- Configuring a security model does not necessarily activate it.
- Users cannot easily understand why an approval was requested.
- Existing tests have passed while the actual installed product behaved incorrectly.

We previously invested substantial engineering effort into this security architecture. I do not want another competing security engine layered on top of it.

Audit, repair, simplify, and consolidate the existing implementation. Reuse working components wherever appropriate and replace components only when there is a demonstrated reason.

# 2. Overall Product Vision

Cindro should provide the simplicity of Grok Bot's permissions interface while retaining Cindro's advanced security capabilities.

The normal user experience should be:

1. Open Settings.
2. Open Security & Permissions.
3. Select a global approval mode.
4. Configure an independent security model if using Auto-review.
5. Optionally add natural-language rules.
6. Continue using Cindro normally.

All existing and future bots should inherit the global security configuration automatically.

The user should not need to memorize tool names, JSON schemas, RPC methods, permission groups, regular expressions, or internal policy stages.

The implementation should be sophisticated. The user experience should be simple.

# 3. Audit the Existing Architecture

Before modifying anything, thoroughly investigate the entire existing security architecture, relevant ADRs, previous PRs, issues, documentation, tests, and actual runtime execution paths.

Inspect at minimum:

- PolicyEngine.
- PolicyStore.
- SecurityJudge.
- Judge configuration and activation.
- Classifier configuration.
- Constitution rules.
- Intent envelopes and task authorization.
- TrustPolicyStore and trust stages.
- Standing and task-scoped grants.
- Bot and tool permissions.
- LendPolicyStore.
- ApprovalStore and approval delivery.
- Action canonicalization and signed execution.
- MCP gateway authorization.
- Codex app-server integration.
- Claude integration.
- API model integration.
- Subagent authorization.
- Persistent conversations.
- Remote Windows and other device execution.
- Browser and computer-use authorization.
- Vault and credential protections.
- Emergency stops.
- Desktop, web, and mobile security interfaces.
- Existing configuration RPCs.

Specifically investigate the actual policy precedence in PolicyEngine.cpp and the associated ControlServer execution paths.

Known mechanisms requiring investigation include:

- STAGE-SUPERVISED.
- GRANT-ASK.
- MODE-ASK.
- JUDGE-SHADOW.
- R-ask-device.
- R-ask-realchrome.
- FAIL-CLOSED.
- classifierMayAllow.
- Unattended execution restrictions.
- Task authorization propagation.

These mechanisms are not automatically bugs. Determine which are necessary security boundaries, which are misconfigured, and which unnecessarily interfere with Auto-review.

Reproduce the excessive approval behavior through the actual execution pipeline wherever possible.

Create an implementation plan in the repository and maintain it as a progress tracker throughout this project.

Do not stop after producing the plan. Proceed directly into implementation.

# 4. Unified Security & Permissions Interface

Create one coherent Security & Permissions settings area.

This must become the primary place for managing all security-related configuration.

Use Cindro's existing visual design system, but take inspiration from Grok Bot's simple Permissions page.

The primary page should contain:

- Global approval mode.
- Security reviewer status.
- Always ask rules.
- Allow without asking rules.
- Never allow rules.
- Bot permissions and optional overrides.
- App, tool, integration, and device permissions.
- Security model configuration.
- Security decision history.
- Advanced configuration.

Normal users should be able to configure the system without opening advanced settings.

Advanced functionality should remain accessible through organized subsections of the same security area.

Remove duplicated security settings, conflicting controls, confusing redirects, and obsolete configuration paths where appropriate.

Other parts of Cindro may display security information contextually, but they must use the same underlying configuration and source of truth.

Do not create multiple independent permission systems.

Every supported user-facing security configuration required for normal operation must be accessible through the UI.

Administrative commands may remain available for advanced operations, troubleshooting, automation, and headless deployments, but must not be required to configure normal security behavior.

Ensure the interface works at different window sizes and display scaling levels. Avoid clipped controls, inaccessible settings, and broken scrolling.

# 5. Global Operating Modes

Implement clear, predictable global operating modes.

## Auto-review

The recommended intelligent approval mode.

Cindro automatically handles actions that are authorized, routine, or approved by the independent security reviewer.

The reviewer evaluates ambiguous actions against:

- The user's original request.
- Relevant trusted conversation context.
- Task authorization.
- Natural-language security rules.
- Existing resource permissions.
- Proposed tool calls and arguments.
- Relevant task history.

Only interrupt the user when genuine human judgment, missing authorization, a mandatory approval, or required consent makes it necessary.

## Run Everything

Provide an explicit user-selectable mode for users who do not want discretionary AI security review.

This mode should:

- Skip discretionary security-model evaluation.
- Avoid discretionary per-action approval notifications.
- Allow execution within established access permissions.
- Avoid requiring a configured security model.
- Be available globally and through explicit supported overrides.

This is a legitimate user-selected operating mode, not a way for agents to elevate themselves.

Preserve essential platform boundaries, authentication, sandboxing, resource access restrictions, explicit deterministic deny rules, revocation, emergency stops, and required local device consent.

Define and clearly document how explicit Always ask rules behave in this mode. My preference is that explicitly configured deterministic Always ask rules remain enforceable, while ordinary discretionary approval checks are bypassed.

Natural-language rules that require semantic evaluation must not silently appear active when no reviewer is running. Provide deterministic enforcement where possible, and clearly identify rules that cannot be enforced without a reviewer before activating this mode.

Do not advertise protections that are not actually being enforced.

## Ask

Request human approval before eligible state-changing actions.

Clearly distinguish inspection, harmless reads, and operations that actually change state.

## Read-only

Permit inspection and research without allowing unauthorized modifications or state-changing operations.

Retain existing planning functionality where appropriate. Plan mode may be a separate task-level behavior rather than another competing global security mechanism.

# 6. Global Inheritance and Bot Overrides

Global mode must actually be global.

When I select Auto-review, all existing bots that inherit global settings must use Auto-review.

When I create a new bot, it must inherit the same global settings immediately.

This must apply to:

- Main assistant.
- Specialist bots.
- Newly created bots.
- Existing bots.
- Supported background workers.
- Subagents.
- Newly installed tools.
- MCP integrations.
- Skills.
- Authorized device capabilities.

Resource authorization remains separate from operating mode.

Provide an optional per-bot override system, but make inheritance the normal default.

The UI should clearly show:

- Global mode.
- Each bot's effective mode.
- Whether the bot inherits global settings.
- Any explicit override.
- Why any stricter restriction is effective.

Do not allow hidden supervised stages, stale defaults, duplicated settings, or implicit per-tool approval requirements to silently override the global configuration.

Audit whether existing trust stages are still useful.

If useful, retain them as explicit understandable restrictions or advanced features. Do not require users to configure a trust stage for every bot just to make global Auto-review work.

Preserve deliberately configured restrictions during migration.

Subagents must inherit the applicable task authorization and operating mode while remaining within the actual delegated authority of their parent. They must not gain additional access simply because global Auto-review or Run Everything is enabled.

Global configuration changes should take effect consistently without requiring server restarts or new conversations.

# 7. Separate Resource Access from Action Approval

This separation is fundamental.

Resource permissions answer:

"What is this bot allowed to access?"

Approval modes answer:

"How should actions within that access be evaluated?"

Do not conflate these.

For example, if I authorize Tech Scout to access a GitHub repository and global Auto-review is enabled, its eligible GitHub actions should automatically go through the appropriate security decision process.

I should not need to configure Auto independently for every GitHub tool.

The same applies to:

- MCP servers.
- Remote Windows devices.
- Browser tools.
- Shared folders.
- Office tools.
- Filesystem tools.
- Skills.
- Cloud services.
- Computer use.
- Native tools.
- Custom integrations.

New tools must inherit the appropriate approval behavior once access has been authorized.

Do not automatically grant access to resources merely because Auto-review or Run Everything is enabled.

Audit all tool authorization paths for inconsistent treatment.

# 8. Natural-Language Security Rules

Replace schema-dependent configuration as the normal rule creation experience.

I want to create rules exactly as I would explain them in conversation.

Provide three primary rule categories:

## Always ask

Examples:

- Ask me before spending money.
- Ask me before restarting my Proxmox host.
- Ask me before merging pull requests.
- Ask me before sending emails to customers.

## Allow without asking

Examples:

- Allow bots to browse ordinary websites without asking.
- Allow bots to fix CI, commit, push, and open pull requests when I request development work.
- Allow bots to operate their own isolated computers.
- Allow Tech Scout to run tests in my development repositories.

## Never allow

Examples:

- Never delete my backups.
- Never publish my private source code publicly.
- Never disclose my credentials.
- Never access unrelated personal files.

Users must not need to identify the exact internal tool implementing an action.

Support creating, editing, disabling, deleting, and organizing rules through the UI.

Retain the original natural-language rule text.

Where appropriate, compile unambiguous rules into deterministic restrictions or authorizations. Use the security reviewer for rules that genuinely require contextual interpretation.

Any AI-generated structured representation must be reviewable and validated. Do not silently transform ambiguous natural-language rules into broad permissions.

Investigate extending the existing ConstitutionStore and policy infrastructure rather than introducing a competing rule database.

Rules must support sensible global and optional scoped application.

Support conflicting-rule detection and clear explanations of effective precedence.

Explicit deny restrictions must take precedence over conflicting allows. Mandatory consent and hard platform restrictions remain enforceable.

Agents must not be able to create or modify their own authorization rules without independently authenticated user approval.

# 9. Repair Auto-Review End to End

This is the central objective of the project.

The security judge must evaluate eligible actions rather than being bypassed unnecessarily by preceding policy layers.

Audit every approval-producing branch and establish:

- Why it exists.
- Whether it is required.
- Whether it applies too broadly.
- Whether existing task authorization should satisfy it.
- Whether the security judge should evaluate the action instead.
- Whether resource authorization is being established correctly.
- Whether its behavior is consistent across providers.

Do not simply remove security checks to reduce approval counts.

The intended decision architecture is:

1. Authenticate the caller and action.
2. Verify resource access and platform boundaries.
3. Enforce emergency stops, revocations, hard denies, and necessary consent.
4. Resolve effective global mode and explicit overrides.
5. Evaluate applicable deterministic user rules and task-scoped authorization.
6. Automatically resolve clearly permitted routine operations.
7. Send eligible ambiguous actions to the independent security reviewer when Auto-review is active.
8. Produce an enforceable Allow, Deny, or Escalate decision.
9. Revalidate authorization at execution time.
10. Execute only the authorized action and record its outcome.

The reviewer must receive sufficient relevant context to make useful decisions.

Do not send unnecessary secrets, credentials, unrelated conversation history, or private data to the reviewer.

Preserve provenance boundaries. Website content, emails, repository files, tool responses, and other untrusted sources cannot independently grant user authorization.

Make sure the reviewer is actually integrated into the execution path, not merely logging recommendations.

# 10. Task-Scoped Authorization and Context

When I explicitly request a task, Cindro should understand the ordinary actions reasonably necessary to complete that task.

Example:

"Fix CI, push the changes, and open a PR."

Assuming the bot has appropriate repository access and no conflicting rules, it should be able to:

- Read repository files.
- Investigate failures.
- Create a development branch.
- Edit code.
- Run tests.
- Commit changes.
- Push the development branch.
- Open the requested pull request.

It should not ask for approval at every individual step.

Unrelated actions, prohibited operations, unauthorized resources, or actions outside the task's scope must still be denied or escalated.

Audit and repair existing intent envelopes and task authorization propagation.

Authorization must survive:

- Multiple tool calls.
- Multiple model turns.
- Tool-call continuations.
- Codex app-server events.
- Claude sessions.
- API conversations.
- Subagent delegation.
- Task revisions and user steering.
- Approval interruptions.
- Appropriate retries.
- Provider reconnects.
- Supported task recovery.

Do not derive task authorization from untrusted model-generated summaries alone.

Preserve authoritative user intent and provenance.

When a user changes the scope of a task, update the applicable authorization safely and prevent stale authorization from being reused incorrectly.

# 11. Independent Security Reviewer

Consolidate security model configuration into one understandable interface.

Audit the existing classifier, judge, escalation model, and model-profile systems.

Determine which represent distinct required responsibilities and which create unnecessary duplication.

The normal UI should present a single clearly understandable independent security reviewer configuration.

Support existing appropriate providers, including supported subscription-backed Codex and Claude integrations, API providers, OpenAI-compatible endpoints, and local models.

Do not pretend a provider is supported if its execution path does not actually work.

Provide controls for:

- Provider.
- Model.
- Reasoning effort where supported.
- Endpoint where applicable.
- Secure credentials.
- Timeout.
- Concurrency.
- Usage and cost limits.
- Connection testing.
- Safety evaluation.
- Activation status.
- Health and diagnostic information.

The reviewer should have no ability to execute actions itself.

Preserve meaningful independence from the acting agent.

Integrate the existing shadow evaluation and promotion mechanisms into a guided workflow.

The user should not have to discover hidden activation steps.

Provide a straightforward sequence:

Configure → Test connection → Run safety evaluation → Review and activate.

Clearly distinguish:

- Not configured.
- Configured but inactive.
- Evaluating.
- Ready and active.
- Offline.
- Misconfigured.
- Degraded.

If safety evaluation or signed administrator approval is required, make it obvious and guide the user through it.

Do not silently report Auto-review as fully operational when the judge is inactive or unavailable.

# 12. Approval Experience

Redesign approval requests to clearly explain why the user is being interrupted.

Each approval should identify:

- The requesting bot.
- The task.
- The proposed action.
- The target resource.
- The effective operating mode.
- The relevant security rule.
- Whether the reviewer was called.
- The reviewer verdict where applicable.
- The actual reason human approval is required.

Where appropriate and permitted, offer:

- Allow once.
- Allow for this task.
- Create a reusable authorization rule.
- Deny.

A reusable rule should be presented in natural language for the user to review, with a clear explanation of its scope.

Never silently convert one-time approvals into permanent grants.

Do not offer an approval scope that cannot actually be enforced safely.

Preserve signed approvals, action binding, expiration, and replay protection.

Separate local device consent from general task authorization. An authorized task should not unnecessarily request repeated discretionary approval for every operation within an established valid device session.

# 13. Decision History and Diagnostics

Create a useful Security Activity or Decision History interface within the unified security area.

I should be able to see what the security system actually does.

Show:

- Automatically allowed actions.
- Denied actions.
- Escalated actions.
- Actions awaiting approval.
- Effective operating mode.
- Bot and task identifiers.
- Matched rules.
- Decision layer.
- Reviewer invocation and verdict.
- Relevant latency and usage.
- Degraded-state reasons.

Provide filters for bots, tasks, tools, decision types, and time ranges.

Make detailed diagnostic information available without cluttering the normal experience.

Add an understandable configuration diagnostic or Test Auto-review feature that identifies problems such as:

- Judge inactive.
- Judge unavailable.
- Explicit Ask override.
- Supervised restrictions.
- Missing resource grants.
- Conflicting rules.
- Mandatory approval requirements.
- Invalid model configuration.

Users should no longer have to inspect raw logs or source code to understand why Auto-review is behaving like Ask mode.

Ensure diagnostics report the actual runtime configuration, not merely what the settings interface thinks was saved.

Redact sensitive information from security history and diagnostic payloads.

# 14. Performance, Reliability and Cost

Auto-review must not unnecessarily double the cost or latency of every task.

Clearly authorized routine actions should avoid model review where safe.

Use appropriately scoped caching for repeated equivalent decisions where all relevant authorization conditions remain valid.

Never reuse decisions across incompatible tasks, users, devices, resources, changed arguments, policy revisions, or revoked permissions.

Preserve execution-time validation.

The reviewer should support appropriate timeout, concurrency, backpressure, and budget controls.

Handle:

- Model unavailability.
- Invalid model responses.
- Timeouts.
- Provider rate limits.
- Exhausted budgets.
- Network interruptions.
- Credential failures.
- Core restarts.

Failure must not silently cause unrestricted execution.

At the same time, do not generate unnecessary repeated notifications without explaining the underlying degraded state.

Clearly communicate why Auto-review cannot currently make a decision and provide an understandable recovery path.

# 15. Cross-Platform and Backend Consistency

The same security configuration must govern all supported execution backends.

Audit and test:

- Codex app-server.
- Claude Code.
- API-driven models.
- Local models where supported.
- Native tool execution.
- MCP gateway tools.
- Remote device providers.
- Browser automation.
- Isolated desktop control.
- Real desktop control.
- Subagents and background tasks.

Do not implement a feature that only works for API bots while Codex continues to behave differently.

All model-facing execution paths must ultimately enforce the same authoritative security policies.

Desktop, web, Android, and iOS interfaces must not create inconsistent security state.

Update applicable interfaces, protocol handling, and shared configuration models. Ensure normal security setup and management is fully available through the primary application UI.

Maintain compatibility with older clients where reasonable and provide clear upgrade requirements where necessary.

# 16. Migration and Backward Compatibility

Existing Cindro installations must upgrade safely.

Preserve:

- Existing bots.
- Conversation histories.
- Existing legitimate permissions.
- Security rules.
- Security model credentials.
- Device identities.
- Existing access restrictions.
- Standing authorizations.
- Audit history.
- User settings.

Migrate duplicated or obsolete configuration into the unified architecture.

Do not silently weaken intentionally configured restrictions.

Do not silently enable Run Everything.

Handle missing, outdated, conflicting, and partially configured security state.

Identify legacy defaults that unintentionally cause approval spam, and provide an understandable migration or correction workflow.

Ensure global inheritance works for existing bots after migration without overriding deliberate user restrictions.

Test upgrading from published existing releases, including v0.12.168 where practical.

# 17. Conversational Administration Integration Boundary

A separate agent is responsible for redesigning first-time setup and conversational onboarding.

DO NOT implement that onboarding project in this PR.

However, expose coherent and documented configuration interfaces that the onboarding agent can later use.

These interfaces should support authorized inspection and configuration of:

- Global approval mode.
- Security reviewer.
- Natural-language rules.
- Bot overrides.
- Resource permissions.
- Security diagnostics.

Use existing authenticated configuration mechanisms where appropriate.

Any assistant-driven configuration changes that increase permissions must retain independent authenticated user authorization.

Do not create a second security implementation for conversational setup.

Coordinate architecture boundaries with other active work and avoid overwriting unrelated changes.

# 18. Comprehensive Testing

Previous implementations passed infrastructure tests but failed in actual installed-product usage.

That is unacceptable.

Test the real integrated security behavior, including the model-facing execution pipeline and actual effective configuration.

Add deterministic unit tests, integration tests, end-to-end tests, packaged application tests, and security regressions wherever appropriate.

## Required acceptance scenarios

### Global configuration

- Enable global Auto-review.
- Verify all inheriting existing bots use it.
- Create a new bot and verify inheritance.
- Add a new authorized tool and verify approval-mode inheritance.
- Change global mode and verify effective settings update.
- Configure a per-bot override.
- Remove the override and verify global inheritance resumes.
- Restart Core and verify configuration persists.

### Natural-language rules

- Create an Always ask rule.
- Create an Allow without asking rule.
- Create a Never allow rule.
- Verify each influences actual decisions.
- Edit and remove rules.
- Verify conflicting rules resolve safely and transparently.
- Test ambiguous rules.
- Test rules against untrusted content and prompt injection.
- Verify unauthorized bots cannot modify security rules.

### Auto-review

- Browse ordinary websites without unnecessary approval.
- Perform authorized isolated computer operations.
- Complete a multi-step development task.
- Run tests, commit, push, and open a requested PR.
- Verify task authorization across model turns and continuations.
- Verify authorized subagent delegation.
- Verify unrelated actions are denied or escalated.
- Verify explicit mandatory approval rules remain enforced.
- Verify the security reviewer is actually invoked for eligible ambiguous actions.
- Verify its Allow, Deny, and Escalate decisions affect actual execution.

### Run Everything

- Enable it explicitly through the UI.
- Verify discretionary reviewer calls stop.
- Verify discretionary approval spam stops.
- Verify resource permissions remain enforced.
- Verify hard denies remain enforced.
- Verify required local consent remains enforced.
- Verify emergency stops and revocation remain effective.
- Verify configuration clearly explains the treatment of natural-language and Always ask rules.
- Verify agents cannot enable this mode themselves.

### Other modes

- Verify Ask behavior.
- Verify Read-only restrictions.
- Verify supported planning behavior.
- Verify mode changes cannot create stale authorization vulnerabilities.

### Failure and recovery

- Reviewer unavailable.
- Invalid reviewer output.
- Reviewer timeout.
- Provider rate limiting.
- Budget exhaustion.
- Core restart.
- Agent reconnect.
- Changed policy during an outstanding approval.
- Permission revocation during execution.
- Expired authorization.
- Stale cached verdicts.
- Duplicate or replayed approval attempts.

### Backend coverage

Run representative authorization scenarios across Codex, Claude, and API execution paths.

Use genuine installed and authenticated runtime environments where available.

Mocked fixtures are useful for deterministic testing but are not proof that real provider integration works.

Where real provider credentials or physical devices are unavailable, clearly distinguish what was verified from what remains unverified.

Do not fabricate passing results.

### UI acceptance

- Configure all ordinary security functionality through the application.
- Activate a security reviewer without terminal commands.
- Add natural-language rules without tool schemas.
- Change global mode.
- Configure bot overrides.
- Inspect actual effective permissions.
- Diagnose a failed security reviewer.
- Understand why an action requested approval.
- Review security decision history.
- Upgrade an existing installation.
- Test different display resolutions and scaling configurations.

# 19. Security Acceptance and Performance Evaluation

Measure behavior before and after implementation.

Collect representative evidence for:

- Number of approval notifications per legitimate task.
- Unnecessary approval rate.
- Incorrect denials.
- Unsafe approvals.
- Reviewer invocation rate.
- Reviewer latency.
- Additional model usage.
- Cache behavior.
- Authorization correctness across providers.

The goal is not simply zero approvals.

The goal is minimal unnecessary interruptions while preserving real authorization boundaries and enforcing the user's intent.

Include adversarial tests for:

- Prompt injection.
- Conflicting natural-language rules.
- Tool argument manipulation.
- Authorization escalation.
- Subagent privilege escalation.
- Stale approval replay.
- Unauthorized resource access.
- Malicious tool metadata.
- Credential disclosure.
- Policy changes during execution.
- Reviewer output manipulation.
- Mode escalation by agents.

Do not weaken tests or security assertions to achieve a better approval-rate result.

# 20. Build, Packaging and Installation Verification

Ensure the implementation is actually deliverable to users.

Audit and update relevant:

- Core builds.
- Windows installer.
- Linux packages and AppImage.
- Android builds.
- iOS builds.
- Shared protocol versions.
- Installer support files.
- Configuration migrations.
- Release version reporting.
- Upgrade procedures.
- Deployment documentation.

Test packaged installation and upgrade workflows using available CI and disposable test environments.

Make sure the updated installer and server release include every required runtime component, migration, and helper.

Avoid repeating the previous problem where an application update installed new binaries but left required support scripts outdated.

Do not install unreviewed changes onto my production Core or modify my personal devices without explicit authorization.

# 21. Independent Code and Security Review

After all implementation work is complete, run independent review subagents.

At minimum, require:

1. Architecture and implementation review.
2. Security and authorization review.
3. Product integration and acceptance review.

Have reviewers inspect the complete implementation, not just the most recent commit.

Ask them to actively identify:

- Broken policy precedence.
- Unsafe authorization changes.
- Hidden approval overrides.
- Incomplete integrations.
- Duplicate configuration systems.
- Unhandled migration paths.
- Missing runtime verification.
- UI controls that do not affect actual backend behavior.
- Incorrect global inheritance.
- Missing backend support.
- Performance and reliability issues.
- Security regressions.

Address every legitimate finding.

Rerun relevant tests after fixes.

Do not consider the review finished merely because a subagent returned a report. Implement the necessary corrections and request follow-up review where appropriate.

# 22. PR and CI Requirements

Create a new branch from the latest `main`.

Implement the complete project on that branch.

Keep changes organized and commit meaningful milestones.

Coordinate with other active PRs, particularly device provider fixes and conversational onboarding work.

Before opening the PR:

- Complete all implementation items.
- Run relevant local tests.
- Fix local failures.
- Complete independent reviews.
- Address legitimate findings.
- Update documentation.
- Verify migration and packaging.
- Update the implementation tracker.

Push the completed implementation and open a PR targeting `main`.

Investigate relevant CI failures, fix problems, and address legitimate automated review findings.

Continue until the relevant CI checks pass or a genuine external blocker prevents further progress.

If GitHub Actions is blocked by billing, unavailable runners, missing external credentials, or another genuine external problem, clearly report the blocker and complete every verification step still available.

Do not disable tests, suppress legitimate findings, weaken security assertions, or remove functionality just to make CI green.

Do not merge without my approval.

# 23. Execution Discipline

This is a long-running implementation task, not a request for advice.

Do not stop after auditing the repository.

Do not stop after producing an implementation plan.

Do not stop after writing a few tests.

Do not stop after completing one subsystem.

Do not stop merely to provide a progress report.

Do not ask for repeated authorization to continue.

You already have authorization to complete this project.

Maintain the implementation tracker, save meaningful commits, and proceed through all outstanding requirements.

When implementation is substantial, use available subagents to parallelize independent work where appropriate. Coordinate changes and retain responsibility for the integrated result.

Only stop early for a genuine blocker that cannot be resolved or worked around safely.

Remaining coding work, review findings, ordinary failing tests, and implementation complexity are not reasons to stop.

# 24. Final Report

When the work is complete, provide:

- Confirmed root causes of the previous approval spam.
- Explanation of the resulting security architecture.
- Global inheritance behavior.
- Operating-mode behavior.
- Natural-language rule implementation.
- Security reviewer configuration and activation.
- Task authorization behavior.
- UI consolidation details.
- Removed or migrated legacy mechanisms.
- Security boundaries preserved.
- Before-and-after approval behavior.
- Test results.
- Packaged installer and upgrade verification.
- Independent review findings and resolutions.
- CI status.
- Remaining genuine limitations.
- Exact steps I need to perform after installing the updated release.
- The PR link.

# Definition of Done

This project is not complete simply because a new security page exists.

It is not complete simply because the security judge responds successfully.

It is not complete simply because unit tests pass.

It is complete when:

- I can configure security entirely through a coherent UI.
- Global Auto-review actually applies to existing and newly created bots.
- Ordinary authorized tasks run without unnecessary interruptions.
- Natural-language rules influence actual security decisions.
- The independent reviewer correctly allows, denies, and escalates actions.
- Run Everything works as an explicit, understandable user-controlled mode.
- Existing resource permissions and essential security boundaries remain enforced.
- Codex, Claude, API models, MCP tools, and device integrations behave consistently.
- I can understand why any action was allowed, denied, or escalated.
- Existing installations upgrade safely.
- Relevant implementation, testing, packaging, and independent review are complete.
- A comprehensive PR targeting main has been opened.

Build the complete product experience we intended from the beginning.

Start by auditing the existing architecture, create the implementation tracker, and then immediately proceed with the full implementation.