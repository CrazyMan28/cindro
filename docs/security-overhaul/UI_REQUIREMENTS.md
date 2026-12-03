# Additional Requirement — Dedicated UI/UX Implementation and Review

I want to emphasize that the UI/UX quality of this security overhaul is just as important as the backend implementation.

Previous implementations have delivered substantial backend functionality but extremely disappointing, confusing, or incomplete interfaces. I do not want that happening again.

Assign a dedicated UI/UX-focused subagent to take ownership of the frontend design and implementation within this project. Coordinate its work with the backend implementation and keep everything within the same branch and PR targeting `main`.

## 1. Design Quality

Build a genuinely polished, modern, premium interface that feels like a finished commercial AI application.

Preserve Cindro's existing visual identity, dark theme, accent colors, typography, and overall design direction. However, do not blindly preserve poor existing UI patterns.

Improve shared components where necessary to achieve a consistent, high-quality experience.

I want:

- Excellent visual hierarchy.
- Purposeful, smooth animations and transitions.
- Consistent spacing, typography, icons, and controls.
- Responsive layouts.
- Clear, intuitive navigation.
- Polished interactive elements.
- Excellent loading, empty, saving, success, and error states.
- Useful contextual explanations.
- Advanced functionality progressively revealed when needed.

Avoid generic administrative dashboards, excessive cards, walls of text, unnecessary visual clutter, and developer-oriented interfaces.

Do not sacrifice usability for visual effects. The interface should feel sophisticated but remain extremely easy to use.

## 2. Unified Security & Permissions

Design one coherent security settings area with logically organized sections.

Suggested organization:

- Overview
- Rules
- Access
- Activity
- Advanced

These are suggested sections, not a rigid layout requirement. The UI subagent should determine the best presentation after inspecting the existing application.

The primary overview should immediately communicate:

- Global approval mode.
- Whether Auto-review is actually operational.
- Security reviewer status.
- Effective bot inheritance.
- Any configuration issues preventing automatic execution.
- Clear access to relevant configuration.

Users should be able to understand their entire security posture within seconds.

Do not spread essential configuration across unrelated settings pages or require users to follow confusing links between multiple permission systems.

## 3. Operating Mode Selection

Make selecting and understanding operating modes extremely simple.

Support the modes established in the original implementation requirements:

- Auto-review
- Run Everything
- Ask
- Read-only

Clearly explain what each mode does, what protections remain active, and what behavior the user should expect.

Display the actual effective mode, not just the saved preference.

If something prevents Auto-review from working correctly, prominently explain what is wrong and provide a direct way to resolve it.

Changing the global mode should clearly show its effect on all inheriting bots.

## 4. Natural-Language Rules

Take inspiration from the simplicity of Grok Bot's permissions interface.

Provide visually distinct, intuitive sections for:

- Always ask
- Allow without asking
- Never allow

Users should be able to add rules by typing natural language.

For example:

"Ask me before restarting my Proxmox host."

"Allow bots to fix CI and open pull requests when I request development work."

"Never delete my backups."

No tool identifiers, schemas, JSON, RPC methods, or regular expressions should be necessary for ordinary configuration.

Make creating, editing, disabling, deleting, and organizing rules effortless.

Provide understandable explanations of rule conflicts, interpretation, enforcement scope, and limitations.

Advanced technical representations should be optional and available only when useful.

## 5. Security Reviewer Configuration

Create a polished, guided configuration experience for the independent security reviewer.

Users should be able to select the provider, model, reasoning effort, credentials, and applicable limits through the UI.

Guide them through connection testing, safety evaluation, and activation without requiring them to understand internal shadow-mode or promotion mechanisms.

Make the difference between configured, active, inactive, offline, and degraded states unmistakable.

Every necessary recovery action should be accessible directly from the interface.

Do not make users hunt through multiple settings tabs to finish activating Auto-review.

## 6. Bot Permissions and Resource Access

Clearly distinguish resource access from approval behavior.

For each bot, show:

- Its effective approval mode.
- Whether it inherits global settings.
- Any explicit overrides.
- Authorized resources and integrations.
- Any restrictions affecting its behavior.

Make inheritance the default and overrides optional.

Provide understandable management interfaces for devices, MCP servers, applications, browser access, shared folders, and other supported capabilities.

Do not expose users to implementation-specific permission identifiers unless they deliberately open advanced settings.

## 7. Approval Cards and Notifications

Redesign security approvals wherever they appear throughout the application.

Approval cards should feel like a natural extension of the conversation, not raw diagnostic output.

Clearly display:

- Which bot is requesting approval.
- What it wants to do.
- Why it needs approval.
- Which rule or restriction triggered the request.
- What approving the request will authorize.

Provide applicable authorization options established by the backend implementation, such as allowing once, allowing for the task, creating a reusable rule, or denying.

Keep detailed technical information expandable.

Ensure that every offered authorization option is genuinely supported and enforced by the backend.

Maintain consistent interaction patterns across chat, notifications, desktop, and supported mobile interfaces.

## 8. Security Activity

Create an attractive and genuinely useful security activity interface.

Users should be able to inspect allowed, denied, and escalated actions without reading raw logs.

Provide meaningful summaries, filtering, expandable decision details, and clear explanations of why actions received their verdicts.

Make it easy to determine whether the security reviewer is actually being invoked and why unexpected approval requests occur.

Use real runtime data. Do not populate the interface with fake statistics or decorative placeholder information.

## 9. Integrate Security Throughout Cindro

Audit every existing interface affected by the security overhaul, including:

- Main settings.
- Chat.
- Bot creation.
- Bot details.
- Tool Studio.
- Device sharing.
- Approval notifications.
- Model configuration.
- Existing permission controls.
- Supported desktop, web, and mobile interfaces.

Remove or consolidate obsolete and duplicated controls.

Ensure all interfaces reflect the same authoritative security configuration.

Do not leave old screens that contradict the new system or allow users to accidentally configure competing policies.

Conversational onboarding remains a separate project. Do not implement that project here, but ensure the security interface and configuration APIs can integrate with it later.

## 10. Actual Visual Verification

This is mandatory.

Do not consider the UI complete merely because the QML, HTML, or other frontend source compiles.

The dedicated UI subagent must launch and inspect the actual rendered application using available environments and tooling.

Capture and review screenshots of all major security screens and interaction states.

Test:

- Normal desktop window sizes.
- Small windows.
- Large windows.
- High-DPI displays.
- Different display scaling settings.
- Scrolling.
- Keyboard navigation.
- Dialogs and popovers.
- Long rule descriptions.
- Large bot and resource lists.
- Empty states.
- Loading and error states.
- Configuration changes.
- Approval interactions.

Fix visual problems discovered during testing.

No clipped text, overlapping components, inaccessible controls, broken scrolling, inconsistent spacing, or unfinished layouts.

Iterate on the design after seeing the rendered result. Do not simply implement the first version and declare it complete.

## 11. Functional UI Verification

Every visible control must work.

Verify that UI changes actually update the authoritative backend configuration, persist appropriately, and affect real execution behavior.

Test the complete workflow of configuring and activating Auto-review, adding rules, changing global modes, managing bot overrides, inspecting permissions, and diagnosing approval behavior.

No decorative buttons, fake settings, hardcoded success indicators, incomplete dialogs, or placeholder features.

Test configuration changes after restarting the application and Core.

## 12. Independent UI Review

Before opening the PR, run an independent UI/UX review subagent that was not responsible for implementing the interface.

Have it inspect actual screenshots, rendered screens, interaction flows, functionality, accessibility, and consistency with Cindro's existing visual identity.

Require it to identify:

- Poor visual hierarchy.
- Confusing workflows.
- Inconsistent design.
- Excessive complexity.
- Unnecessary steps.
- Unfinished interactions.
- Broken or misleading controls.
- Responsive layout problems.
- Opportunities to improve polish.

Address every legitimate finding and repeat visual verification afterward.

Include representative before-and-after screenshots and verification evidence in the PR.

## Final Requirement

I want a security system that is both technically sophisticated and genuinely pleasant to use.

Do not treat the UI as the final minor task after finishing the backend. Allocate substantial implementation and review effort to it.

Keep this work within the existing security overhaul branch and PR. Do not create a separate competing implementation.

Add these UI/UX requirements to the implementation tracker and complete them alongside all previously established backend, testing, security review, packaging, and PR requirements.

The project is not finished until both the backend and the actual user experience meet the intended quality standard.

Continue implementing without stopping prematurely.