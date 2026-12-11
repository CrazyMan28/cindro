# Cindro — Autonomous Companion Architecture and Natural Conversation Experience

Repository: CrazyMan28/cindro  
Target branch: main

## 1. Objective

Transform Cindro from a chatbot with tools into a persistent, autonomous personal companion system.

The current experience still feels too much like a coding chatbot. Bots constantly narrate operations, display tool calls even in Simple mode and treat conversations as individual execution requests rather than ongoing relationships with persistent responsibilities and work.

I want an experience similar to Grok's companion bots, but with Cindro's substantially broader computer-use, memory, task management, automation and device capabilities.

Each bot should:

- Communicate naturally.
- Work independently and silently when appropriate.
- Maintain its personality.
- Continue working while I talk to it.
- Manage multiple tasks.
- Initiate useful conversations.
- Independently identify and undertake appropriate work.
- Remember its responsibilities and ongoing activities.
- Communicate meaningful discoveries without constantly narrating execution.
- Remain functional when I close the client.
- Respect configurable communication preferences, resource budgets and permissions.

Do not solve this merely by hiding tool messages. Implement the underlying architecture necessary to support genuine persistent companion behavior.

## 2. Inspect the existing architecture

Before implementing, inspect the latest main branch and relevant architecture documents, decisions, issues and recent PRs.

Pay particular attention to:

- Permanent bot conversations.
- Executive and specialist personalities.
- Provider adapters.
- Codex and Claude integrations.
- API-based model integrations.
- Existing Simple and Detail modes.
- Conversation rendering and streaming.
- Task management.
- Background execution.
- Action and Continuation Manager.
- Auto mode.
- Inter-bot communication.
- Memory and skills.
- Scheduling and proactive routines.
- Event handling.
- Notification delivery.
- Desktop and Android clients.

PR #758 introduced durable actions, scoped authorization and wait, notify and silent continuation. Build on that architecture.

Inspect newer changes rather than assuming the original implementation plan accurately represents current main.

Do not create competing task managers, memory systems, conversation stores, approval systems or provider infrastructures.

Other agents are working on computer-use capability parity and distributed device MCP integration. Preserve their work and coordinate shared interfaces.

## 3. Persistent companion identity

Every standing bot should behave as a persistent individual with its own:

- Name.
- Personality.
- Responsibilities.
- Communication style.
- Memory.
- Objectives.
- Current tasks.
- Recent discoveries.
- Relationships with other bots.
- Permissions.
- Communication preferences.
- Proactivity settings.

A bot should remain recognizably the same companion whether it is casually chatting, using its computer, managing background tasks or proactively contacting me.

Technical work should not cause its personality to be replaced with a generic coding-agent personality.

Maintain a single canonical user-facing conversation for each standing bot.

Internally, the bot may use separate task execution sessions, workers and conversational turns where necessary, but these should remain associated with the same persistent bot identity.

Do not create unnecessary visible conversations for every task.

## 4. Separate conversation from task execution

This is one of the most important architectural requirements.

A bot's ability to communicate with me must not depend on its current background task finishing.

Separate:

- User-facing conversation.
- Task execution.
- Provider session management.
- Tool execution.
- Background operations.
- Progress tracking.
- Task discoveries.
- Approval requests.
- Notifications.
- Task completion.
- Internal execution history.

Use existing durable task and Action Manager infrastructure.

A long-running task should not prevent the bot from having a normal conversation.

Closing the Windows or Android client should not cancel authorized ongoing work.

Preserve appropriate task state across Core restarts and client reconnections.

The conversation and background execution components should share relevant bot context, personality, memory, objectives, current task status and recent discoveries.

Do not blindly share entire execution transcripts between every model session.

Design efficient context synchronization using structured task state, relevant discoveries, summaries, revisions and existing memory capabilities.

Prevent concurrent sessions from overwriting newer information or creating inconsistent task state.

## 5. Natural user-facing communication

Stop the current behavior where bots constantly announce individual operations.

For example, I do not want messages such as:

- I'm opening the browser.
- Now I'm checking the page.
- Now I'm clicking the button.
- Now I'm reading the results.
- Now I'm checking another page.
- Now I'm running a command.
- Now I'm inspecting the output.

Instead, a bot should be able to say something natural at the beginning, perform substantial work silently and communicate again when there is something meaningful to report.

Example:

User: Check my upcoming assignments and organize my week.

Bot: I'll check your classes and calendar and figure out what needs to get done.

The bot then performs all necessary authorized tool calls without narrating each operation.

If it discovers something important, it might say:

"You have two assignments due Thursday. I'm moving the lower-priority work around them."

When finished, it provides the actual result.

Do not require an acknowledgment for every request. Simple questions should receive direct answers, and trivial actions should not require artificial progress messages.

The bot's communication should be driven by usefulness rather than the number of tool calls.

## 6. Explicit communication channels

Implement distinct event types and delivery channels for:

- User-facing conversational messages.
- Meaningful progress updates.
- Important discoveries.
- Questions requiring user input.
- Approval requests.
- Task completion.
- Proactive messages.
- Technical execution events.
- Tool calls and results.
- Internal planning state.
- Provider-exposed reasoning summaries.
- Background action progress.
- Audit and diagnostic events.

Consider a native communication capability, such as `native__communicate`, that allows a working bot to deliberately send a user-facing message without ending its current task.

Use existing messaging infrastructure where possible.

The model should be able to execute many tools without creating a conversational message for each one.

Avoid requiring another inference request for every communication or tool completion event.

Preserve legitimate model-generated conversational responses. Do not simply hide all assistant text generated before tool calls, because some of that text may be meaningful communication.

Design clear communication semantics so the system can distinguish intended user-facing messages from execution narration.

## 7. Simple mode

Simple mode should be the default natural companion experience.

Hide routine technical information including:

- Tool names.
- Tool arguments.
- Raw tool results.
- MCP request details.
- Provider execution events.
- Internal planning details.
- Routine action lifecycle events.
- Debug logs.
- Repetitive operation announcements.
- Technical completion acknowledgments.

Keep visible:

- Natural conversation.
- Meaningful progress updates.
- Important discoveries.
- Questions requiring my input.
- Approval cards.
- Security warnings.
- Important failures.
- Generated widgets.
- Documents.
- Images.
- Actual task results.
- Proactive messages.

Simple mode must not reduce available tools, intelligence, reasoning effort, permissions or execution capabilities.

It is a presentation mode, not a restricted execution mode.

A bot should be able to perform 100 authorized tool calls while the user sees only a natural conversation and a compact indication that work is ongoing.

Do not hide important information merely to make the conversation appear cleaner.

## 8. Detail mode

Detail mode should reveal the underlying execution history.

Include expandable information for:

- Tool calls.
- Tool arguments with sensitive information redacted.
- Tool results.
- Execution targets.
- Running tasks.
- Action states.
- Permission decisions.
- Technical errors.
- Timing.
- Relevant command output.
- Provider-exposed reasoning summaries or thinking indicators when available.
- Background operation details.
- Task dependencies.
- Relevant execution logs.

Do not attempt to reveal private reasoning that a provider does not expose.

Do not fabricate thinking summaries or execution details.

Simple and Detail modes must use the same canonical conversation and underlying event history.

Switching modes must not:

- Restart the bot.
- Cancel an active task.
- Create a new conversation.
- Change available tools.
- Change permissions.
- Change the model.
- Change reasoning effort.
- Lose execution history.

Technical information hidden in Simple mode should remain available for authorized inspection in Detail mode.

Implement consistent behavior across Windows, Linux and Android.

## 9. Talk to the bot while it is working

This is a critical requirement.

I should be able to send messages to a bot while it is actively performing a long-running task.

For example:

User: Fix this bug in Voidcraft Prime.

Bot: I'll investigate it and test a fix.

The bot starts working.

User: What do you think about adding another ship?

Bot: Responds naturally to the question while the original bug-fixing task continues.

The bot should not automatically cancel, restart or abandon its existing work simply because I sent another message.

Support:

- Asking for task progress.
- Casual conversation.
- Unrelated questions.
- Additional task requirements.
- Corrections.
- Changing priorities.
- Creating independent tasks.
- Pausing work.
- Resuming work.
- Canceling specific tasks.
- Canceling all work.

Use supported provider live-steering functionality where available.

Where a provider cannot accept additional messages during an active generation, implement a safe task-aware conversational mechanism that preserves the existing work.

This may require separate conversational and execution contexts internally.

Do not assume every provider supports concurrent messages or live steering identically.

Do not claim that an instruction reached a running session if it was actually queued.

Normal conversational questions should not need to wait for a lengthy computer operation or coding task to finish when the architecture can safely respond independently.

## 10. Intelligent message classification

Determine the relationship between a new user message and existing work.

Possible classifications include:

- Ordinary conversation.
- Progress inquiry.
- Additional information.
- Modification to an existing task.
- New independent task.
- Priority change.
- Pause request.
- Resume request.
- Cancellation request.
- Communication preference change.

Examples:

"How's it going?" should return truthful current task progress without interrupting execution.

"Also check the other bug" should extend the appropriate task or create a related task.

"What do you think of this idea?" should permit ordinary conversation without automatically stopping existing work.

"Do this first instead" should reprioritize the appropriate work.

"Stop everything" should actually cancel active work and verify that execution stopped.

"Keep working, don't message me" should update the communication preference for the applicable task without suppressing essential approvals or blockers.

Use contextual interpretation rather than requiring special command syntax.

Prefer deterministic handling for explicit stop, pause and similar control operations.

Avoid a separate expensive model classification call for every message where existing context or provider processing can determine intent reliably.

When multiple active tasks make an instruction genuinely ambiguous, resolve the intended target before applying potentially destructive changes.

## 11. Task steering and context updates

Additional instructions should reach the correct ongoing task.

Implement durable task-context revisions or an equivalent mechanism.

When I modify a requirement:

- Record the new requirement.
- Associate it with the correct task.
- Determine whether current work remains valid.
- Deliver the update through supported provider steering or the next safe execution boundary.
- Prevent stale instructions from continuing to authorize conflicting actions.
- Preserve unaffected completed work.
- Communicate meaningful changes when necessary.

Do not restart an entire task simply because I added a small requirement.

Do not automatically rerun completed side effects.

Ensure workers receive relevant task changes and cannot continue operating under revoked or superseded authority.

## 12. Multiple simultaneous tasks

Each bot should be capable of managing multiple independent tasks.

For example, Day Manager could simultaneously:

- Check upcoming assignments.
- Wait for my laptop to reconnect.
- Monitor a calendar change.
- Answer a casual question.
- Prepare a later briefing.

Tasks should have independent execution state while sharing the bot's relevant knowledge.

Support priorities, dependencies, waiting states, cancellation and resource ownership.

Use appropriate leases and locks to prevent multiple tasks from fighting over:

- The same desktop.
- Browser state.
- Files.
- Worktrees.
- Applications.
- External resources.
- Other exclusive execution environments.

Do not spawn a separate unrestricted inference session for every minor task.

Use configurable concurrency limits, task queues and efficient scheduling.

A task waiting for a device, approval, scheduled time or background process should not continuously consume inference.

## 13. Configurable per-bot proactivity

We decided on configurable proactivity for each bot, with proactive companion behavior as the default.

Implement three primary levels.

### Reactive

The bot primarily responds when contacted.

It still delivers necessary results, requested reminders, approval requests and important task blockers.

### Proactive — default

The bot independently initiates useful conversations when it discovers relevant information, remembers commitments, detects important changes or has a meaningful suggestion.

It can perform appropriate event-driven investigations within its assigned responsibilities.

### Highly proactive

The bot can independently investigate authorized sources, identify opportunities, propose improvements and create appropriate tasks within its responsibilities and configured budgets.

All levels remain subject to permissions, task scope, resource limits and security policy.

Proactivity settings must not grant additional authority.

Allow different bots to have different preferences.

For example, an engineering bot may proactively investigate CI failures, while another bot may communicate only when asked.

## 14. Per-bot communication preferences

Provide a clean settings interface for each bot.

Include configurable:

- Proactivity level.
- Progress update frequency.
- Communication style.
- Conversation while working.
- Independent idea suggestions.
- Independent task creation.
- Notification preferences.
- Quiet hours behavior.
- Relevant event subscriptions.
- Resource and inference budgets.

Progress update options should include:

- Minimal: important blockers and completion.
- Meaningful milestones: default.
- Frequent progress updates.

Communication style should support:

- Natural, based on the bot's personality.
- Concise and direct.
- Detailed and technical.
- Casual and conversational.

These preferences should guide the bot rather than force every message into rigid templates.

Support conversation-based preference changes where appropriate.

For example, I should be able to tell a bot to stop sending unnecessary progress messages without manually searching through settings.

Preserve preferences across restarts and synchronize them across devices.

## 15. Independent initiative

Allow authorized bots to independently create tasks within their assigned responsibilities.

A bot should not always need a direct user message before performing useful work.

Examples:

- An engineering bot detects a failed CI run and investigates.
- Day Manager notices conflicting deadlines and prepares a revised plan.
- An infrastructure bot identifies an unusual resource spike and investigates.
- A bot discovers an unresolved problem related to its responsibilities and revisits it when appropriate.
- A specialist identifies an improvement and proposes it to me or the executive.

Self-created tasks must have:

- A recorded reason or triggering event.
- An owning bot.
- A clear objective.
- Relevant scope.
- Priority.
- Resource budget.
- Existing authorization.
- Appropriate completion criteria.

Self-created tasks do not automatically authorize external side effects.

Bots cannot grant themselves new permissions, broaden their trust domains or approve their own restricted actions.

Provide visibility into why a bot initiated work.

Prevent uncontrolled recursive task creation and repeated investigations of unchanged problems.

## 16. Event-driven intelligence

Do not implement proactivity by continuously running every bot's model.

Use event-driven intelligence.

Reuse existing event, scheduling, connector and task infrastructure.

Potential triggers include:

- GitHub CI failures.
- Relevant PR or issue updates.
- Calendar changes.
- Upcoming commitments.
- Assignment changes from authorized sources.
- Device reconnection.
- Background task completion.
- Messages from other bots.
- Significant resource changes.
- Previously scheduled reviews.
- Relevant changes to unresolved objectives.

Only wake a bot when an event is relevant to its responsibilities and preferences.

Implement event deduplication, cooldowns, batching, priority handling and bounded investigation budgets.

Avoid waking several bots unnecessarily for the same event.

Allow the executive to coordinate relevant specialists without creating infinite inter-bot communication loops.

Routine deterministic checks should not require model inference unless interpretation or a decision is actually necessary.

## 17. Communication judgment

Bots should decide whether information deserves:

- A normal chat message.
- A proactive message.
- A meaningful progress update.
- A notification.
- An approval request.
- An entry in task history.
- Silent completion.

Do not automatically send a message for every action outcome.

Examples:

Opening an application should normally be silent.

Inspecting a webpage should normally be silent.

A significant discovery may justify a progress update.

A required permission should produce an approval card.

Completing a requested task should produce an appropriate result.

Routine background maintenance may finish silently when configured.

Avoid sending the same information through multiple channels unnecessarily.

Respect existing quiet hours, personal modes, urgency settings and notification preferences.

Do not suppress mandatory security notifications or necessary user interaction.

## 18. Working indicators and activity UI

Simple mode should include a subtle, truthful working indicator rather than constant technical messages.

Possible states include:

- Working.
- Researching.
- Using its computer.
- Using an authorized connected device.
- Testing.
- Waiting for approval.
- Waiting for a device.
- Waiting for a background operation.
- Paused.
- Completed.
- Failed.

Do not invent progress percentages.

Show actual task state.

Allow me to expand the indicator to inspect current work without necessarily switching the entire conversation to Detail mode.

Provide a clean activity interface showing:

- Active tasks.
- Waiting tasks.
- Queued tasks.
- Completed tasks.
- Failed tasks.
- Current execution locations.
- Actual progress and milestones.
- Relevant results.
- Pause, resume and cancel controls.

Reuse existing activity and task interfaces.

Avoid introducing a large unrelated UI redesign.

## 19. Persistent context synchronization

Design efficient synchronization between conversational interactions, task execution sessions and workers.

A bot should know:

- What it is currently working on.
- What it has already completed.
- What it discovered.
- Which tasks require my input.
- Which tasks are waiting.
- What requirements recently changed.
- What it told me previously.

Use structured task records, relevant memory retrieval, current summaries and recent user messages.

Do not inject every historical tool call into every conversation.

Implement revision-aware context updates.

Prevent outdated task summaries from overwriting newer discoveries.

Ensure conversational responses distinguish verified task progress from assumptions.

If I ask whether a task succeeded, the bot should inspect actual execution state rather than guess from its previous intention.

## 20. Provider compatibility

Support the existing Codex, Claude and API-based provider architectures.

Investigate actual provider support for:

- Concurrent conversations.
- Streaming.
- Live steering.
- Message injection.
- Tool execution.
- Interruptions.
- Reasoning summaries.
- Background actions.
- Session continuation.
- Session recovery.
- Dynamic tool discovery.

Use documented provider interfaces and actual supported mechanisms.

Maintain provider-specific adapters behind a consistent companion execution interface.

Preserve permanent conversation identifiers and history.

Do not silently create replacement permanent conversations when an existing provider session cannot resume.

Document actual provider limitations and implement appropriate fallback behavior.

A provider that cannot accept live steering should still support safe queued instructions or separate task-aware conversation where feasible.

Do not fabricate provider support.

## 21. Resource and usage management

The system runs on Cindro Core hosted in a Fedora VM on a Dell PowerEdge R710, with approximately four vCPUs currently allocated.

I also have limited model-provider usage, including Codex usage.

The architecture must not waste inference by constantly waking idle bots or generating unnecessary acknowledgment turns.

Implement efficient:

- Event batching.
- Relevant context retrieval.
- Task scheduling.
- Provider session reuse.
- Concurrency limits.
- Per-bot resource budgets.
- Per-task inference budgets.
- Proactive activity limits.
- Background waiting without inference.
- Duplicate event suppression.
- Repeated failure detection.
- Context compaction.

Prioritize direct user conversations appropriately without starving active tasks.

Do not create constant background inference loops.

Do not introduce artificial delays merely to make bots appear more human.

Track useful usage metrics where supported, including model turns, task execution, proactive wakeups and avoidable duplicate inference.

## 22. Integrate with existing Auto mode

Use the existing policy engine, independent security judge and Action and Continuation Manager.

Preserve:

- Task-scoped authorization.
- Per-bot standing permissions.
- Trust domains.
- Signed approvals.
- Allow, deny and escalate decisions.
- Wait, notify and silent continuation.
- Emergency stop.
- Cancellation.
- Permission revocation.
- Durable action history.
- Execution receipts.
- Existing device and desktop security.

Natural communication and autonomous task execution must not bypass policy.

The bot should be able to work silently through authorized operations, but important approvals must remain visible.

Do not create another execution authorization framework.

When a task waits for a signed approval, it should be able to release unnecessary model execution resources while preserving its continuation.

When the approval arrives, resume or complete the action through the existing durable architecture.

## 23. Cross-device continuity

The companion experience must remain consistent across:

- Windows.
- Fedora and other supported Linux clients.
- Android.
- Cindro Core.

I should be able to start a task on Windows, close the application, open Android and continue talking to the same bot while its original task remains active.

Synchronize:

- Canonical conversations.
- User-facing messages.
- Task states.
- Activity.
- Communication preferences.
- Approval cards.
- Progress updates.
- Results.
- Relevant technical history.

Prevent duplicate message delivery and repeated task execution after reconnection.

Support offline clients and ordered reconciliation.

The client should not become the authority for persistent companion work.

## 24. Example complete experiences

Implement and verify the following experiences.

### Scenario A — Silent computer use

I ask the bot to investigate a website.

It responds naturally, performs numerous authorized computer-use and browser operations silently and provides useful results.

Simple mode shows the conversation without tool spam.

Detail mode exposes the actual technical history.

### Scenario B — Conversation during coding

I ask the bot to investigate a Voidcraft Prime bug.

While it is working, I ask an unrelated question.

The bot answers naturally without canceling the original task.

I then add another requirement to the coding task.

The existing task receives the new requirement through the appropriate execution mechanism.

### Scenario C — Proactive companion

An authorized CI event indicates a failure.

The engineering bot wakes, inspects relevant evidence and independently creates an appropriate investigation task.

It contacts me only when it has a meaningful finding, requires input or has a verified result.

It does not continuously narrate the investigation.

### Scenario D — Multiple tasks

A bot is preparing a report, waiting for an authorized laptop to reconnect and managing a scheduled task.

I can still talk to it normally.

Each task retains independent state and respects execution ownership.

### Scenario E — Communication preferences

I tell a bot to continue working without sending routine updates.

The bot respects this preference, continues its work and only communicates essential information.

Another bot with different preferences continues sending meaningful milestone updates.

### Scenario F — Cross-device continuity

I start work on Windows, disconnect and later open Android.

The same companion conversation and task state are available.

The bot continued authorized Core work while the clients were disconnected.

### Scenario G — Cancellation

I tell a bot to stop a specific task.

The correct task is canceled, associated actions and workers are stopped where possible, and the bot reports the actual outcome.

Unrelated tasks continue.

## 25. Security and reliability testing

Verify:

- A conversational turn cannot expand a background task's permissions.
- Self-created tasks cannot grant themselves new authority.
- Concurrent sessions cannot bypass resource ownership.
- Stale task revisions cannot authorize conflicting operations.
- Approval cards remain visible in Simple mode.
- Hidden technical events remain available in authorized Detail mode.
- Secrets never appear in tool history, progress updates or reasoning displays.
- External prompt injection cannot change task authority.
- Device disconnection is handled truthfully.
- Task completion is not fabricated.
- Cancellation stops actual execution.
- Restart does not duplicate side effects.
- Repeated events do not create unlimited tasks.
- Inter-bot communication cannot create infinite wake loops.
- Resource budgets remain enforced.
- Emergency stop remains effective without model cooperation.

Preserve the security boundaries introduced in the recent computer-use and device gateway work.

## 26. Real acceptance testing

Do not consider this complete based only on mocked providers or UI demonstrations.

Use actual daemon instances, real tool calls, native clients and actual model sessions wherever authenticated access permits.

At minimum, demonstrate:

- A task containing at least 20 actual tool calls without routine narration in Simple mode.
- Actual technical history available in Detail mode.
- Mode switching during active work.
- Concurrent conversational interaction during an ongoing task.
- A meaningful task update delivered while execution is active.
- Additional requirements reaching the correct task.
- Independent task creation within configured permissions.
- Proactive event-driven wakeup.
- Multiple tasks with safe execution ownership.
- Durable waiting without continuous inference.
- Client disconnection and reconnection.
- Core restart recovery.
- Correct approval visibility.
- Actual task cancellation.
- Configurable per-bot communication behavior.

Measure the number of provider turns and proactive wakeups.

Compare inference usage against the previous architecture for representative workflows.

Verify that the new design does not introduce unnecessary model calls for routine tool completion or user-facing status acknowledgments.

Distinguish real authenticated model results from provider fixtures, emulator testing and physical-device acceptance.

## 27. Coordination with other implementation agents

Other agents are currently working on:

- Complete Windows/Linux computer-use capability parity.
- Distributed MCP Device Fabric.
- Windows tool lending.
- Dynamic device discovery.
- Browser and extension integration.

This agent owns:

- Companion execution architecture.
- Persistent conversational behavior.
- Simple and Detail modes.
- Natural communication.
- Concurrent conversation during work.
- Task-aware message routing.
- Proactivity preferences.
- Independent initiative.
- Event-driven companion behavior.
- Working indicators and companion activity.

Do not independently rewrite the distributed gateway or computer-use backends.

Coordinate any required shared changes to task management, provider adapters, Action Manager and event interfaces.

Preserve existing and newly merged functionality.

## 28. Independent review

Use independent subagents to review:

- Companion architecture.
- Conversation and execution separation.
- Provider integration.
- Concurrent messaging.
- Task steering.
- Context synchronization.
- Simple and Detail UI.
- Proactivity.
- Usage efficiency.
- Security and authorization.
- Task cancellation.
- Cross-device continuity.
- Reliability.
- Code quality.
- Acceptance testing.

Fix all legitimate findings and rerun affected tests.

## 29. Completion and PR requirements

Implement the actual functionality, not just a design document, personality prompt or UI prototype.

Update relevant architecture documents and acceptance requirements.

Create or update GitHub issues for missing requirements without duplicating existing issues.

Open a PR targeting main.

Run relevant local tests and hosted CI.

Resolve failures, merge conflicts and independent review findings.

Merge when required checks and approvals permit.

Provide a final report covering:

- Companion architecture.
- Simple and Detail mode behavior.
- Actual communication improvements.
- Concurrent conversation support by provider.
- Task steering.
- Independent initiative.
- Configurable per-bot proactivity.
- Event-driven wakeup behavior.
- Context synchronization.
- Inference usage measurements.
- Security verification.
- Cross-device continuity.
- Real acceptance results.
- Remaining provider limitations.
- Outstanding physical-device tests.

The final result should feel like an actual persistent personal companion rather than a conventional chatbot or coding agent.

I should be able to give a bot a task, watch it continue working independently, talk to it naturally while it works, receive meaningful updates and inspect technical details whenever I choose.

It should have initiative without becoming annoying, autonomy without uncontrolled spending, and extensive capabilities without constantly displaying or narrating every tool operation.

Do not stop until all feasible implementation and verification work is complete.