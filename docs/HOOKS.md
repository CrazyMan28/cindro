# Hooks — Claude-Code-style lifecycle hooks

User-configured shell commands that fire at Cindro lifecycle events. The config
schema matches Claude Code's `settings.json` `hooks` block, so existing CC hook
scripts are reusable.

## Config — `~/.config/jarvis/hooks.json`
```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|mouse_.*",
        "hooks": [ { "type": "command", "command": "/path/hook.sh", "timeout": 30 } ] }
    ],
    "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "..." } ] } ]
  }
}
```
`matcher` (a regex; `*`/empty = always) routes by **tool name** (PreToolUse/PostToolUse),
**source** (SessionStart/End), **notification type**, or **agent type** (SubagentStop).

## Events
`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Notification`, `Stop`, `SubagentStop`,
`SessionStart`, `SessionEnd`, `PreCompact`.

## The protocol (per hook command)
The command receives a JSON event on **stdin** (`session_id`, `hook_event_name`,
`tool_name`, `tool_input`, `user_prompt`, `source`, …) and communicates back via:
- **exit 0** — success. stdout may be JSON: `{"continue":false}` or
  `{"decision":"block","reason":...}` block; `{"additionalContext":"..."}` (or
  `hookSpecificOutput.additionalContext`, or plain non-JSON stdout) injects context;
  `hookSpecificOutput.permissionDecision:"deny"` blocks.
- **exit 2** — hard block; stderr is the reason fed back to the model.
- **other** — non-blocking error (stderr collected, not fatal).

## Where Cindro fires them (and what's enforceable)
`HookStore::run()` is a **no-op fast path** when an event has no hooks, so fire points
cost ~nothing by default (`core/src/HookStore.cpp`; `daemon/src/ControlServer.cpp`):
- **UserPromptSubmit** — can **block** the turn or **inject** context. (Fully enforced.)
- **SessionStart** — injects `additionalContext` into the session's first turn.
- **Stop, SubagentStop, PreToolUse, PostToolUse, Notification** — **observational** callbacks.
  The brain's CLI executes MCP tools itself, so a PreToolUse hook runs as a side effect
  and **cannot abort** an in-flight tool call (honest limitation vs. Claude Code, where the
  harness owns execution).

## Manage them (admin-only since E44.05)
- Contract A: `hooks.list` / `hooks.add{event, command, matcher?, timeout?, allow_write?, network?}` /
  `hooks.remove` / `hooks.test` — **admin token only** (the desktop's Settings → Hooks). The engine
  token gets `forbidden`, and the device channel rejects `hooks.*` outright. The model's MCP tools
  `hooks_list`/`hooks_add`/`hooks_remove`/`hooks_test` only explain that the user must do it.

## Sandbox (E44.05)
Every hook runs confined (`PluginSandbox::commandPlan`): bubblewrap when installed, else a transient
`systemd-run --user --pipe --wait` service.
- The filesystem is **read-only** except `~/.local/share/jarvis/hooks/work` (the cwd and `TMPDIR`)
  and the absolute paths in the hook's own `"allow_write": [...]`. `/tmp` is visible read-only.
- No network unless the hook entry has `"network": true`.
- `~/.config/jarvis/admin/` (the admin token) is masked; the environment is scrubbed to
  PATH/HOME/LANG/LC_ALL/TZ.
- With **no** sandbox backend (Windows, a box without bwrap or a systemd user manager) hooks are
  **skipped** (fail closed; `hooks.test` notes say why). Recovery: install bubblewrap, or turn on the
  admin setting `hooks_allow_unsandboxed` (settings.set) to run them unconfined (env still scrubbed).
  `settings.get` reports `hooks_sandbox` = `bwrap` | `systemd-run` | `none`.

Tests: `core/tests/hook_store_test.cpp` (matcher routing, exit-2 block, `decision:block`,
`additionalContext` inject, non-JSON context, CRUD round-trip — real hook scripts) and
`core/tests/e44_security_test.cpp` (a real bwrap run proving a hook cannot write outside its
allowed paths or read the admin token, and the fail-closed path).
