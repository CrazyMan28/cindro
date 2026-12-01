# Schedules and reminders

Core gives the model the current instant and local time on each turn.
`native__time_now` and `native__current_time` read the clock during a turn.
Set an IANA time zone in Proactive settings, such as `America/Chicago` for
Central Time with daylight saving. With no preference, chat uses the sending
device's zone and falls back to Core's system zone if the device supplies none.

## Schedule a reminder or a task

Use `native__schedule_reminder` with a short `name`, a `prompt` to deliver,
and a `when` expression such as `in 5 minutes`. Use `native__schedule_create`
to schedule reasoning work with the prompt as its objective. Existing calls
to `native__schedule_create` with `kind=reminder` also register a notification.

Provide one timing input:

| Input | Example | Interpretation |
| --- | --- | --- |
| `delay_seconds` | `300` | A one-time delay measured by Core. |
| `when`, relative | `in 5 minutes` | A one-time delay anchored when Core receives the request. |
| `when`, absolute | `2026-12-01T13:12:00-06:00` | One instant with an explicit offset. |
| `when`, local | `once 2026-12-01 13:12` | One local wall time in `tz` or the configured zone. |
| `when`, recurring | `daily 09:00`, `every 30m`, `0 9 * * 1-5` | Local clock or cron recurrence, or elapsed-time interval. Native work must be at least 15 minutes apart on the configured cadence. |

A request-relative delay starts when Core receives the tool call. Use
`delay_from=approval` if the delay should start when the action is authorized.
Core pins request-relative and local one-time inputs to an absolute UTC instant
before asking for approval. If it passes while approval is pending, the action
fails with a past-time result. For example, five minutes after 1:07 PM in
America/Chicago on December 1, 2026 is 19:12 UTC on December 1.

A one-off local time in a daylight saving gap is invalid. During a repeated hour,
provide an offset to select the intended instant. A recurring clock or cron
slot in a gap moves to the first valid minute, and a repeated slot fires at the
first occurrence only. The schedule keeps its time zone across restarts.

Approval and registration are separate states. When policy requires review, Core
records the requested schedule and executes registration after authorization.
The action result records the registered schedule ID, its next UTC and local
times and its settings. Silent continuation is the default for schedule
mutations. Use `native__schedule_list` to inspect a companion's own schedules.

## Due delivery and recovery

Core persists a schedule and its options in one database write. The timer
targets the next occurrence and checks periodically for clock corrections. The
scheduler uses the schedule ID and occurrence timestamp to deduplicate the
enqueue. If Core stops after enqueueing and before advancing the schedule, the
same key is safe to enqueue again.

- **Reminder.** Core stores a notification and adds the reminder to the
  companion's conversation when it is due. Delivery uses the existing
  notification routing and personal mode rules. No additional model turn is
  required. Windows uses the system tray and Android uses its notification
  channel. Paired devices acknowledge the same notification independently.
  Recent reminders replay when an offline device reconnects.
- **Task.** Core queues a structured `scheduled.task.due` event for the
  companion's existing conversation. Delivery waits for an available turn and
  follows the background work settings and budget. One delayed occurrence can
  catch up within an hour.
- **Recovery.** Reminders catch up once after downtime, and recurring schedules
  advance past missed slots. Enqueue failures retry with persisted backoff and
  a fixed attempt limit. Emergency stop pauses scheduled work, and resuming
  skips occurrences that fell within the pause.

Standalone `schedule.*` jobs accept relative `when` values and can use brain,
model, profile and workload routing overrides. Generic jobs can open their
own session on each occurrence. See [Proxmox workload manager](PROXMOX_WORKLOAD_MANAGER.md)
for an example that routes a job to a different target.
