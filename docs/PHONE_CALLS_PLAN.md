# Phone calls, custom path: plan

Status: Phases 1 and 2 are built on this branch. Phases 3 and 4 are still to do.
Scope: only the custom path (the vendored phone server with Mistral STT/TTS). Willow is left
out. iOS stays frozen.

## 1. What exists and what broke

### What exists (all on `main`)

| Piece | Where | State |
|---|---|---|
| Phone server (Fastify, SQLite, WS hub, Mistral STT/TTS, optional Twilio) | `phone/server` (vendored, never hand-edited) | Works and its tests pass. Listens on `:8801` and reads `~/.config/jarvis/phone.env`. |
| Extension registry | Phone server DB | Seeds 100 (user device) and 101 (agent). Remote agents connect over `/ws` with role `agent`. |
| Bot extension provisioning | `daemon/src/ControlServerPhoneIdentity.cpp` | Maps exec to 101. Gives each specialist an extension in 2000–9999 through `/api/agents/onboard` with `adapter_type: "cindro"`. |
| Proxies | `phone.mcp`, `phone.http` (path allow-list), `phone.ws.send`, `phone.config`, `phone.policy.*`, `phone.event.subscribe` | Work. The bearer stays in the daemon. |
| Event bridge | `ControlServer::connectPhoneWs` | Connects as ext 100 (device role) and fans out `phone.event`. |
| Brain tools | `computer-use/.../tools_phone.py` | `call_user`, `device_sms`, … through `phone.mcp`. |
| Phone Permissions | `core/PhonePolicyStore` | `outbound_calls`, `answer_calls`, … allow/ask/deny. |
| Desktop UI | `desktop/qml/Phone*.qml` (Linux and Windows use the same QML) | Phone hub tabs, plus a call overlay that only polls. |
| Android UI | `com.agentphone.*` (vendored app) | Launched from the Phone destination. It needs a server URL and a token typed in by hand. |

### What broke, and why the Phone area says "no phone.env"

1. **Nothing creates `phone.env`.** `install.sh` never writes it, and `bootstrap-install.sh` only
   builds the server. Every daemon path (`phone.mcp`, the event bridge, `seedPhoneMcp`)
   therefore returns `phone_not_configured`.
2. **The service is never installed.** `packaging/jarvis-phone.service` is not copied by
   `install.sh`. It also hard-codes `WorkingDirectory=%h/projects/computer_use/phone/server`,
   a path from before the repo was renamed.
3. **The build step fails.** `npm ci --omit=dev && npm run build` drops `typescript`, so `tsc`
   is missing.
4. **Nothing answers a bot's extension.** Provisioning registers specialists as remote
   `cindro` agents and expects exec on 101, but no process connects as those agents. A call to
   them fails with "remote agent … is not connected". The old answer for 101 was
   `agents.config.json` → `codex-bridge.mjs`. That spawns a separate Codex outside the daemon,
   so it bypasses the talker/worker jobs, memory, approvals and the chat history.
5. **The UI can't show calls in chat.** Calls never appear in the bot's conversation, and the
   status line knows nothing about calls.

## 2. Architecture

```
 Android app (ext 100) ──audio──►  phone server :8801  ◄──PSTN── Twilio (optional)
 Desktop (ext 100, text)            │  Mistral STT → transcript_final
                                    │  call_message{synthesize} → Mistral TTS
                                    ▼
                    jarvisd  PhoneCallBridge (one WS per bot extension, role "agent")
                        │ incoming_call → gate → call_accept
                        │ transcript_final ──► PHONE AGENT (small fast model, 4 tools)
                        │                        say ──► call_message → TTS
                        │                        hand_off ──► chat_events + user turn ──► TALKER
                        │ talker send_message ──► spoken on the live call
                        │ start_job → worker; job_result → talker → send_message → spoken
                        ▼
                 chat card "call" + admin event phone.call.changed → UIs
```

- **The daemon is the custom extension.** A new `PhoneCallBridge` (in
  `daemon/src/ControlServerPhoneCalls.cpp`) opens one agent socket for each provisioned bot
  extension, using `AGENT_TOKEN`. The phone server does the audio (VAD, Mistral STT, Mistral
  TTS, Twilio media). The daemon only sees text, so `phone/server` stays unedited.
- **A thin phone agent in front of the talker.** Each call gets its own short-lived session
  (`agent: "phone"`, title "Phone call · Name"). It runs on the **phone** model role (default
  `api:mistral` / `mistral-small-latest` when a Mistral key exists, else the bot's own model)
  and has exactly four tools: `say` (one or two spoken sentences), `check_job`, `hand_off` and
  `end_call`. It never starts jobs itself.
- **Same Cindro, same memory.** Each phone-agent turn gets the standing chat's last messages,
  the bot's jobs and notes, and this call's transcript as context. `hand_off` enqueues a
  `phone_handoff` event and queues the **caller's own words** as a user message in the
  standing chat ("(on the phone) …"), so the talker starts jobs exactly as it does for text.
  The talker's `send_message` is spoken while the call is live; job results reach the call the
  same way, or come back as a callback (`call_user`) once the call has ended.
- **Barge-in.** If the caller speaks while the phone agent is still thinking, its turn is
  cancelled and restarted with the new words, and a late `say` from the cancelled turn is dropped.
  (The phone server has no "stop speaking" message, so audio already playing finishes.)
- **Transcript in the chat.** When the call ends, the call card with the whole transcript is
  posted into the bot's chat. `JARVIS_PHONE_AGENT=off` falls back to the talker answering directly.
- **Talker preamble.** While a call is live, the talker turn gets an `[ON A PHONE CALL]` block:
  speak in one or two short sentences, no markdown, use jobs for real work, and say so before
  starting one.
- **Call card and status line.** When a call ends, the bot's chat gets a `chat_card` with
  `card_type: "call"` (direction, peer, duration, outcome, transcript lines). The admin event
  `phone.call.changed` drives the Calls tab and the chat status line ("On a call · 1:42").
- **Bot calls the user.** The talker tool `call_user{reason, urgency}` (and `phone.call.place`
  for the UI) sends `dial` from the bot's extension to 100. When the user answers, the phone
  agent speaks `reason` as the opening line and takes the call from there. `end_call` hangs up.
- **Per-role models.** The model roles `talker`, `phone` and `worker.default` (Settings → Models
  → Conversation roles, on desktop and Android) pick provider and model separately. A bot's own
  profile still wins for its talker.
- **Proactive (compatible, not built).** `PhoneCallGate` takes `origin`
  (`user | bot | proactive`) and `urgency` (`low | normal | high | critical`). E46's alert
  pipeline (#811, #815, #816) will call the same gate with `origin: "proactive"`, so quiet
  hours, rate limits and approval rules apply to it without a separate path.

## 3. Security

| Question | Rule |
|---|---|
| Who can call a bot? | **In-app**: only ext 100, which authenticates with the device token the daemon generated. **PSTN**: the phone server's screening decides. Unknown callers are screened, and `answer_calls: allowed_only` rejects them. A screening call (`reason` starts with `SCREENING`) never drives the talker. The bridge says a fixed line, takes a message (up to 3 utterances, 60 s), and puts it in chat as an **untrusted** notice. It never becomes a user turn. |
| What can a caller do? | The same as a chat message: talker tools only. Every real action runs in a job and goes through the normal policy, approval and fingerprint path. A phone call grants nothing extra. Caller ID can be spoofed, so a PSTN caller only gets a talker turn when screening has already allowed the number. |
| Bot dials out | `PhoneCallGate`. `origin: user` (the user pressed "Call me") is always allowed. `bot` / `proactive`: Phone Permissions `outbound_calls` `deny` → refused. `ask` or `allow` → an approval card (`ask_kind: "phone_call"`, fingerprint on the phone, 10 min expiry), and the call goes out only after **allow**. `allow` → dials. **Quiet hours** (default 22:00–08:00): only `critical` may ring, and still only after approval. **Rate limit**: at most 3 bot calls an hour and 10 minutes between them. `critical` ignores the spacing but not the hourly cap. |
| Secrets | `phone.env` is written by the daemon at 0600 with 32-byte random tokens and `PRODUCTION_MODE=true`. Tokens never reach any client. `phone.setup` is on the control (loopback) channel only, like `phone.config`. |
| Network | The server binds `127.0.0.1` by default. The opt-in `expose_tailnet` binds `0.0.0.0` so the Android app can reach it over Tailscale. Phase 3 replaces this with a relay over the device channel. |
| Audit | Every call start and end, dial attempt and gate decision is written to `m_audit` (`phone.call.*`). |

## 4. Config and setup

`phone.setup{action:"status"}` returns a checklist. `phone.setup{action:"apply", expose_tailnet?}`:

1. Writes `~/.config/jarvis/phone.env`, keeping any existing values:
   `SERVER_HOST`, `SERVER_PORT=8801`,
   `DATABASE_URL=file:~/.local/share/jarvis/phone.sqlite`,
   `ADMIN_TOKEN` / `DEVICE_TOKEN` / `AGENT_TOKEN` (generated, 43 characters),
   `PRODUCTION_MODE=true`, `MISTRAL_API_KEY` (the daemon's Mistral key),
   `MISTRAL_REAL_AUDIO=true`, `MISTRAL_STT_MODEL=voxtral-mini-transcribe-3-0`,
   `MISTRAL_TTS_MODEL=voxtral-mini-tts-3-0`, `MISTRAL_TTS_VOICE_ID`, and
   `AGENTS_CONFIG_PATH=~/.config/jarvis/phone-agents.json` (an empty list, so no
   `codex-bridge` is ever spawned for 101). Twilio keys stay optional (`phone.config`).
2. Writes the empty agents file and restarts `jarvis-phone.service`.
3. The daemon's event bridge and call bridge connect on their own, without a daemon restart.

Packaging:

- `jarvis-phone.service` is installed by `install.sh`, with the checkout path filled in.
- `bootstrap-install.sh` runs `npm ci`, then `npm run build`, then `npm prune --omit=dev`.
- On Windows (and Linux without the systemd unit), **jarvisd starts the phone server
  itself** (`node dist/main.js`, `AGENT_PHONE_ENV_FILE` pointing at `phone.env`, log in
  `phone-server.log` in the data folder) once `phone.env` exists, and restarts it after setup or
  config changes. `build.ps1` bundles Node and runs `npm ci`, build, then `npm prune --omit=dev`.

Real-world steps for the user: add a Mistral key (Settings → API keys), then open Phone →
Calls → **Set up calling** (the first-chat setup offers the same step as a `calls` card).

Call settings (`phone.calls.settings{action:"get"|"set"}`, stored in `phone-calls.json`):
`answer_calls` (off → calls are logged as missed), per-bot phone lines (`bot_id`, `enabled`;
turning a line off hangs up its live calls and stops answering that extension), and the call
voice (the default Mistral TTS voice). PSTN is optional: add the Twilio fields in Phone → Settings and
point a Tailscale Funnel at `/twilio`, as `docs/PHONE.md` describes.

## 5. UI per platform

**Linux and Windows desktop** (one QML tree, redesign tokens from `Theme`/`Tokens`):
- Phone → a new first tab, **Calls** (`PhoneCallsTab.qml`):
  - **Not set up**: a checklist card (Mistral key, phone server built, `phone.env`, service
    running, bots connected) with one primary button, **Set up calling**, and a note on what
    it writes.
  - **Set up**: a "Live" section with call rows (bot face, peer, direction, timer, transcript
    lines, **Answer** for one ringing to you, **End**). A "Call me" row with one button per bot
    that has an extension. "Recent" shows the last 20 calls from `/api/calls`.
- Chat: a `call` transcript card (`CallCard.qml`, a compact row with a phone icon, outcome,
  duration and an expandable transcript). Bot call requests use the existing approval card.
- The existing call overlay keeps handling ringing calls on the Phone page.

**Android** (Compose, redesign tokens) ✅:
- Settings → **Phone calls** (`PhoneCallsScreen`): live calls (Answer/Open phone, End or
  Decline), "Bots answer calls", a line per bot with **Call me** and an on/off switch, and
  recents with transcripts. It refreshes on `phone.call.changed` /
  `phone.calls.settings.changed`. Setting calling up stays on the desktop (`phone.setup` is
  control-only). The vendored `com.agentphone` app stays the in-call surface.
- The `call` card in chat (`CallBubble`), tap for the transcript.
- Models → Conversation roles: Talker, Phone agent, Worker.
- Later: zero-touch provisioning of the phone-server URL and a per-device token over the device
  channel.

## 6. Phases and GitHub issue changes (proposed, not applied)

| Phase | Content | Issue |
|---|---|---|
| 1 ✅ | `phone.setup`, packaging fixes, `PhoneCallGate` + tests, `PhoneCallBridge`, talker `call_user`, `phone.calls.list` / `phone.call.place` / `phone.call.end`, `phone.call.changed`, call card event | Narrow **#733** to the custom path (drop "without Twilio" verification wording only where it implies Willow) and link this plan. |
| 2 ✅ | Desktop Calls tab, setup checklist, Call me, live calls, call card in chat (Linux and Windows) | New: "Desktop Calls tab and call card (custom path)" under M8 (#351). |
| 3 ✅ (part) | Phone agent, per-role models, call settings, first-chat step, Android Calls screen and call card, Windows: jarvisd launches the phone server. Still open: device-channel provisioning of the phone URL and a per-device token | New: "Android Calls screen + zero-touch phone provisioning". Add a Windows launcher item to E22. |
| 4 | Device-channel audio relay (the phone server stays on loopback), desktop mic/speaker in calls, Mistral streaming STT, barge-in | Keep **#734** and point it at this bridge. |
| Later | E46 proactive alerts call `PhoneCallGate` with `origin: "proactive"` | Add a note to **#815** / **#816**: "urgent → `call_user` via `PhoneCallGate`". |

Willow: no issue changes. Leave it out until it is asked for.

## 7. Verification

- `ctest -R phone_call_gate`: gate rules (origins, policy, quiet hours, rate limits).
- `scripts/phone_call_bridge_smoke.py` (45 checks, passing) runs the real phone server
  (`phone/server/dist`, text-only with `MISTRAL_REAL_AUDIO=false`) against a real `jarvisd`:
  `phone.setup` status → apply (0600 `phone.env`, strong tokens, no spawnable agents), the
  daemon starting the server itself, the talker/phone/worker roles, call settings, the
  bridge answering ext 101, a call from ext 100 being greeted, the phone agent (exactly four
  tools; it answers, `start_job` is refused, `hand_off` lands the caller's words in the talker's
  chat), line off → "Call me" refused, answering off → missed, the talker's `send_message` being spoken back (without markdown or
  links), `phone.calls.list`, the `call` chat card on hang-up, "Call me" ringing ext 100 with
  the reason, `call_user` waiting for approval and ringing only after **allow**, and a call
  from another agent extension being refused. It needs Node and a built `phone/server`:
  `env -u PYTHONPATH python3 scripts/phone_call_bridge_smoke.py --jarvisd build/daemon/jarvisd`.
- `scripts/job_worker_smoke.py`, `phone_setup_smoke.py` and `native_phone_identity_smoke.py`
  still pass.
- QML: `QT_QPA_PLATFORM=offscreen build/desktop/cindro-sidebar --demo` loads the new tab.
