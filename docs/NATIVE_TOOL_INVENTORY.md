# Cindro native tool inventory

The policy fixture enumerates 242 names. It combines aliases, provider tools and
surface-specific commands with backend operations. Those names do not constitute a
catalog of tools Cindro Core can safely offer a standing companion.

## Native catalog

The standing executive previously had six team tools during active onboarding.
An available isolated desktop could add seven baseline tools. The previous count
was therefore six with the desktop asleep and thirteen with those desktop tools
present. Configured phone tools and user-added MCP servers can change either count.
The Linux smoke observed 41 discoverable tools with no graphical desktop or
configured connectors. That count includes 34 capability registry operations,
six setup/team tools and the separate widget tool.

The capability registry defines typed operations and reports their current availability. Tool Studio reports the
available subset for each actual companion, including policy restrictions,
missing connections and missing account grants. The gateway repeats its checks
on every invocation. Connector reads repeat those checks before returning their
response. A new grant takes effect immediately in the gateway's next discovery
request, and a cached tool name gives no rights after revocation.

| Area | Native operations | Access |
| --- | --- | --- |
| Memory | Search, list, expand, remember, correct, timeline | Memory ACLs. New facts are private by default. Corrections are limited to the owning bot. |
| Conversation | Search messages, context budget | Authenticated standing conversation only. |
| Team | List reachable teammates, list and acknowledge inbox, read thread, send message or work request | Existing user-established links, trust domains, policy and sender binding. |
| Tasks | List and inspect work and summaries | Existing tasks owned by the calling bot. |
| Schedule | Current time, list, create, edit and cancel reminders and check-ins | Core resolves relative delays and time zones. Signed actions run in Core. Simple reminders need no model turn to deliver. |
| Actions | List action history and suspended dependencies, inspect an outcome, cancel a pending action | Restricted to the originating standing conversation. |
| Permissions | Inspect your standing authorizations or request a time-limited authorization for one operation on an exact resource | Current bot identity and policy. A request uses signed approval and the managed action lifecycle. Provider binding details are kept in Core. |
| Briefings | Generate, list and read scoped briefings | Executive only. Generated briefings use the executive's own tasks and approvals. |
| Skills | Discover, read and create Markdown procedures | Cindro library only. New skills require executive role and bound approval. |
| Workspaces | List roots, list and filter files, read, write, request root, inspect sync status | Current registry share, trust domain, excluded paths and descriptor-based broker. Existing-file writes use revision checks. New managed roots use signed approval. |
| Coding | Build and test with Make or CMake | Existing writable workspace access and task or signed approval scope. Linux Core runs an exact, size-limited source snapshot offline. Temporary files and build outputs stay in the sandbox. |
| Connections | Discover account access, Calendar event reads, proposals and creation, Gmail message references, recent Drive files, GitHub pulls and reviewed-head merges, Canvas courses and assignments | Connected account, current per-companion grant and matching tool policy. Calendar writes require exact authorization. Merging requires a signed review bound to the head commit. |
| Computer | Desktop status, Core resource usage | Desktop status is tied to this conversation. Core resource usage is executive-only. |
| Widgets | Render and update an inline widget | The separate built-in widget capability checks conversation scope and validated data bindings. |

Workspace builds and tests run one at a time on Linux Core. Install bubblewrap,
prlimit and the project's Make or CMake toolchain. Core captures at most 4,096
workspace entries and 64 MiB of source, applies current file policies, and
binds the request to the captured bytes. Build logs are available to the calling
companion. Action History shows the outcome. To run the offline capability smoke,
use `scripts/workspace_recipe_smoke.py --jarvisd build/daemon/jarvisd`.

With a connected GitHub account, Core can publish completed file writes from the
current task as a new branch, commit, and draft pull request. Name the repository
with its GitHub URL when assigning the coding task. The workspace and GitHub read
and write permissions must already be active. Core publishes the selected revisions.

The Linux protocol smoke passed 61 assertions against the standalone daemon. It
exercised the Codex app-server adapter during onboarding, the paired-device Tool
Studio, context budget, private memory and conversation search, a scoped briefing,
team messaging, reviewed skill creation, live Core metrics, signed scheduling,
workspace grants and file revisions. A local Canvas endpoint verified an actual
connector read and revocation during a request. GitHub policy denial was checked
against a configured connection. Provider authentication and successful Google
and GitHub account queries still need their own integration runs.

## Milestone 5 audit

- **#553 and #557** bind desktops to persistent bot identities and enforce the
  awake pool. They support truthful status and existing private screenshots.
  Direct input still needs a gateway-scoped execution lane that cannot reach
  the daemon's local authority or credential locations.
- **#586** makes nested pointer drags reach the correct coordinates. It does not
  protect daemon files from a GUI app launched through that input.
- **#591** adds explicit Outpost inventory enrollment. Enrollment alone is not an
  execution grant. The later per-agent fleet gateway changes are not part of the
  audited baseline.
- **#603 and #605** provide signed workspace changes and descriptor-based file
  access. Native file calls reuse those paths and bind requests to the companion.
- **#607 and #610** provide Syncthing peer status and sensitive-file exclusions.
  Native read/write/list applies those exclusions, and sync status omits device
  paths and peer configuration.

## Policy fixture cross-reference

The following headings group every fixture name by the closest server-first
status. Some names are aliases for a capability shown above. Local desktop
behavior and provider commands continue through their existing execution paths.

### Native equivalents

```text
briefing_now  calendar_suggest  cancel_schedule  checkin_create  checkin_list  checkin_update
context_budget  create_skill  get_skill  get_thread_messages  history_expand  inbox_ack
inbox_read  inbox_send  list_memories  list_schedules  list_skills  memory_correct
memory_expand  memory_timeline  recall  remember  schedule_task  search_memory  session_search
store_memory  team_list  workspace_list
```

### Depends on configured services

```text
call_user  connector_query  device_sms  notify_user  twilio_call_and_wait  twilio_sms
```

### Consent or signed approval

```text
ask_user  request_approval_by_phone  team_hire
```

### Existing scoped desktop observation

```text
desktop_screenshot  mouse_move  session_info  window_list
```

### Generative chat rendering

```text
render_widget  widget_edit  widget_get  widget_render
```

### Unavailable on server-first desktop for security

```text
app_launch  bg_list  bg_logs  bg_start  bg_status  bg_stop  bg_wait  browser_cdp  browser_click
browser_click_xy  browser_console  browser_drag_xy  browser_eval  browser_input_release
browser_key_press  browser_mouse_down  browser_mouse_down_xy  browser_mouse_move_xy
browser_mouse_up  browser_mouse_up_xy  browser_move_xy  browser_navigate  browser_profile_use
browser_screenshot  browser_scroll  browser_scroll_xy  browser_select  browser_snapshot
browser_tab_activate  browser_tab_close  browser_tab_new  browser_tabs  browser_type
browser_type_trusted  browser_visual_inspect  clipboard_get  clipboard_set  desktop_calibrate
desktop_reset  exec_command  key_press  mouse_click  mouse_drag  proxmox_agent_checkin
proxmox_answer_question  proxmox_ask_agent  proxmox_check_status  proxmox_get_report
proxmox_give_direction  proxmox_list_questions  proxmox_pinged_add  proxmox_pinged_list
proxmox_pinged_remove  proxmox_scout  proxmox_scout_status  proxmox_vm_profile  scroll  shell
type_text  vault_list  vault_login  widget_live  widget_live_list  widget_live_stop
window_activate  window_close  window_set
```

### Provider, legacy client or surface-specific

```text
Agent  apply_patch  Bash  call_extension  Edit  Glob  Grep  list_extensions  LS  lsp_diagnostics
lsp_server_status  MultiEdit  NotebookEdit  Read  Task  TodoWrite  tui_add_page  tui_edit_page
tui_list_pages  tui_remove_page  tui_reorder_pages  video_analyze  video_configure  video_detail
video_info  video_setup  video_watch  web_search  WebFetch  WebSearch  Write
```

### Existing operations awaiting a scoped adapter or readiness verification

```text
agent_committee  agent_create  agent_get  agent_list  agent_moa  agent_remove  agent_result
agent_send  agent_start  agent_status  agent_stop  agent_wait  app_list  ask_on_call_and_wait
browser_status  call_user_and_wait  canvas_clear  canvas_del  canvas_edit  canvas_list
connector_action  create_slash_command  edit_memory  edit_skill  end_call  enter_plan_mode
exit_plan_mode  forget  get_call_summary  get_call_transcript  get_voice_profile  home_clear
home_list  home_move  home_pin  home_unpin  hooks_add  hooks_list  hooks_remove  hooks_test
life_update  list_active_calls  list_agents  list_archived_skills  list_inbox
list_slash_commands  memory_capture  mode_set  monitor  notify_user_and_wait  phone_tool
pin_skill  post_group_message  present_plan  priority_hold  proactive_settings  queue_add
queue_cancel  queue_list  red_alert  remove_skill  remove_slash_command  send_call_message
send_file  session_context  set_goal  set_voice_profile  skill_load  start_group_chat
task_checkpoint  todo_add  todo_clear  todo_del  todo_done  todo_edit  todo_read  todo_write
twilio_allowlist_add  twilio_allowlist_list  twilio_register_inbound_agent
twilio_screening_disable  twilio_screening_enable  twilio_set_user_number  unarchive_skill
update_plan  view_image  wait_for_message_reply  wake_me_in  watch  widget_del  widget_list
widget_save  workflow_create  workflow_delete  workflow_list  workflow_update  workspace_create
workspace_rename  workspace_switch
```
