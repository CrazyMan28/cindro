# Scheduled / sequential work — how it works

How a Cindro scheduled job (cron/at) runs, where its output goes, and how the user
is told. Implemented in `Scheduler` (fires) + `ControlServer::fireScheduledJob`
(runs) + `DeviceServer` (notifies).

## Reminders in chat

Cindro Core gives the model the current instant and local time on each turn.
Set a preferred zone in Proactive settings, such as `America/Chicago` for
Central Time with daylight saving. With no preference, chat uses the sending
device's zone and falls back to Core's system zone when the device supplies none.
The `native__time_now` tool reads the latest time during a turn.

`native__schedule_reminder` accepts relative times such as `in 5 minutes`, a
recurring cadence such as `daily 09:00`, and future wall times such as
`once 2027-03-24 09:00`. Include an ISO 8601 offset for a specific instant
during a repeated daylight-saving hour. Core resolves a relative delay when
the model proposes it and binds the resolved deadline to the approval. An
approval after the deadline fails with a request to choose a new time.

A reminder sends its approved text as a notification and adds it to the bot's
conversation when due. It uses Core's notification router directly, so it can
run while the model is busy or offline. Focus modes can hold notifications.
The Windows app uses its tray and Android uses its notification channel. Devices
can replay notifications with the same ID on reconnect.

## Create
- `schedule.create {name, cron|when, prompt, brain?, model?, profile?}` (or the
  `schedule_task` MCP tool / the phone Schedules screen / desktop Schedules page).
- `when` accepts a 5-field cron, `every 30m`, `at 14:30`, or `in 5 minutes`. Core
  stores one-off times as fixed instants.
- `ScheduleRow::targetRef` (`target` param) is a free-text ref, no FK — its
  first real consumer is the Proxmox workload manager
  (`docs/PROXMOX_WORKLOAD_MANAGER.md`): a targetRef of `"proxmox-<hostname>"`
  is threaded through `fireScheduledJob` → `createSession`'s
  `scheduleTargetRef` param → `SessionRow::targetRef`, and
  `ControlServer::makeBrain`'s api-brain branch checks it to route the
  session's MCP endpoint at that agent's own tool server instead of the
  desktop engine. Any future per-target routing can follow the same pattern.

## Fire (when the cadence ticks)
`Scheduler` ticks → `ControlServer::fireScheduledJob(row)`:
1. **Creates a NEW session** (a NEW chat) titled with the job's `name`, using the
   row's brain/model/profile (else daemon defaults). **It does NOT reuse an open
   chat** — every fire is its own isolated conversation, so a recurring job builds
   a clean history per run and never collides with whatever you're typing.
2. Sends the job's `prompt` as the first turn; the brain runs it like any session.
3. The session shows up in the Sessions list (desktop + phone) and can be opened,
   continued, or deleted like any other.

## Notify the user
- The new session broadcasts `session.opened` → connected desktop/phone surfaces
  raise/refresh.
- `fireScheduledJob` ALSO sends an **FCM push** `{title:"Scheduled task started",
  body:<job name>, data:{kind:"schedule_fired", session_id}}` to every paired
  phone — so even a backgrounded phone is notified the moment the job starts.
  Tapping it deep-links into that session's chat (the phone already routes
  `session_id` deep-links).
- When the run finishes its turn, the existing `final` notification ("Task
  complete") fires.

## Summary of the answers
- **New chat or existing?** New chat (new session) per fire.
- **Notification on start?** Yes — FCM push to the phone + a `session.opened`
  raise on connected surfaces.
- **Where's the output?** In that scheduled session's transcript (openable from
  Sessions on either surface).

## Possible follow-ups (not yet built)
- A "scheduled" tag/filter in the Sessions list so recurring runs group together.
- Option to APPEND recurring runs into one rolling session instead of a new one
  per fire (a per-schedule toggle).
