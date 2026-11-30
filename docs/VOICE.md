# Cindro Voice — Mistral Voxtral (STT + TTS)

The onboarding voice card and desktop Voice settings can configure Mistral speech
independently of the bots' reasoning provider. The daemon checks the key's audio model
capabilities, retrieves preset voices, and synthesizes a short WAV to transcribe before saving
the speech configuration in the server vault. If Whisper and Piper are installed on the
server, the same card can select local speech.

Permanent bots can select their own voice from their profile. Desktop Voice Mode and
desktop and Android chat read-back use that voice. Bots without a voice inherit the default.

User directive: **use Mistral for TTS and STT.** Key validated (GET /v1/models -> 200; account has the
voxtral-mini-tts + voxtral realtime/transcribe models).

## Credentials
- Key file: `~/.config/jarvis/mistral_api_key` (mode 0600, NOT in git). Also register it in the Cindro
  SettingsStore as the `mistral` secret so `settings.get` reports it set. Bearer auth:
  `Authorization: Bearer <key>`. Base URL `https://api.mistral.ai`.

## STT (speech -> text) — Voxtral transcribe
- Endpoint: `POST https://api.mistral.ai/v1/audio/transcriptions` (multipart form: `file=<audio>`,
  `model=voxtral-mini-latest`; `voxtral-small-latest` for higher accuracy). Features: speaker
  diarization, word-level timestamps, context biasing, 13 languages. ~$0.003/min.
- Low-latency / live: `voxtral-mini-transcribe-realtime-*` / `voxtral-mini-realtime-*` via Mistral's
  realtime (streaming) API — use for "Hey Cindro" continuous listening; otherwise push-to-talk +
  one-shot transcription is fine for v1.
- Docs: https://docs.mistral.ai/api/endpoint/audio/transcriptions , https://docs.mistral.ai/studio-api/audio/speech_to_text

## TTS (text -> speech) — Voxtral TTS
- Model `voxtral-mini-tts-latest` / `voxtral-mini-tts-2603`. `POST /v1/audio/speech`:
  `{model, input:<text>, voice_id:<slug> | ref_audio:<b64>, response_format:"pcm"|"wav"|"mp3"|"flac"|"opus"}`.
  Non-streaming response: `{audio_data:<base64>}`. A **voice OR ref_audio is required**.
  multilingual (en/fr/es/pt/it/nl/de/hi/ar). ~$0.016/1k chars.
- Docs: https://docs.mistral.ai/studio-api/audio/text_to_speech

## Voice cloning — "Jarvice" (the DEFAULT voice)
Mistral clones a voice **zero-shot per request** via `ref_audio` — there is **no** "create a saved
voice / `voice_id`" call (the `client.audio.voices.create(...)` you'll see in ChatGPT/Gemini snippets
does not exist for Mistral). You pass a short base64 **reference clip** on each `/v1/audio/speech`
call and it clones the timbre on the fly.

- **Reference clip:** a clean, single-speaker ~15–30s mono sample lives at
  `~/.config/jarvis/voices/jarvice_ref.{mp3,wav,opus,flac,ogg}` — **never in git** (source clips are
  often copyrighted). Cleaner beats longer: an interview's full audio includes the interviewer/music
  and muddies the clone; trim to one continuous answer.
- **CLI / Form-Coach hook:** `scripts/jarvice_voice.py`
  - `build-ref <source> --start S --dur D` — trim+clean a reference clip (high-pass, denoise, loudnorm).
  - `say "<text>" [-o out.wav] [--no-play]` — synth in the cloned voice (used for the boot greeting
    "Good morning, sir." and live coaching callouts like "Keep your guard up, sir.").
  - Reads the key from `$MISTRAL_API_KEY` or `~/.config/jarvis/mistral_api_key`; no SDK dependency.
- **In-app (Voice Mode / read-back):** selecting the **`jarvice`** voice slug (or `clone:<name>`)
  makes the daemon load the stored reference clip and synth via `ref_audio`. `jarvice` is the product
  **default** voice — used whenever no `tts_voice` is set — and is fully changeable in Settings on both
  desktop (TTS voice picker) and phone (TTS voice id field). If the reference clip is missing, the
  daemon falls back to the stock `en_paul_neutral` voice so TTS never breaks.
  - Plumbing: `VoiceService::tts(..., refAudioB64)` → `ref_audio`; `VoiceProvider::ttsWithProvider`
    routes clones straight to the cloud (local piper can't clone); `ControlServer::cloneRefAudioB64`
    resolves the slug → clip; `handleVoiceListVoices` lists Jarvice + reports it as the default.

## Named voice library — record/upload your own + "set as default" (2026-06-29)

`jarvice` generalized into a **managed library of named voices**. Record your own voice
(mic) or upload a clip, name it, and **set one as the default** — used everywhere Cindro
speaks (desktop TTS / voice mode, the phone app's spoken replies, and **phone calls** — when
it calls you and when it answers). Nothing was removed: `jarvice` is seeded as the initial
default "Cindro" voice and all prior behavior/pickers stay.

- **Storage (daemon-owned, single source of truth):** clips stay at
  `~/.config/jarvis/voices/<slug>_ref.<ext>` (the existing resolver) plus a manifest
  `~/.config/jarvis/voices/voices.json` (`{default, voices:[{id,name,slug,ext,source,raw,…}]}`).
  Seeded from any existing `jarvice_ref.*` on first run. Core class `VoiceLibrary`
  (`voice_library_test` ctest).
- **Contract A (control + device surfaces):** `voice.list_voices` now merges the named
  voices (flagged `custom:true`, with `is_default`) ahead of the stock presets;
  `voice.create_clone {name, audio_b64, format, clean=true, source}` (clean runs the same
  ffmpeg trim/clean as `jarvice_voice.py build-ref`; a raw toggle stores as-is),
  `voice.set_default {voice}`, `voice.delete_clone {id}`, `voice.rename_clone`,
  `voice.preview_clone {voice, text?}` (synths a sample).
- **"Set as default" propagation:** desktop TTS + the app's speak-replies key off `tts_voice`
  (instant); for **calls** the daemon rewrites `MISTRAL_TTS_REF_AUDIO_FILE` in
  `~/.config/jarvis/phone.env` (or clears it for a stock default) and **restarts
  `jarvis-phone.service`** so the phone server clones the new default.
- **UI:** a **"Default Voice"** card in **Settings → Voice** on desktop (`SettingsPage.qml`
  + `Bridge` record via `pw-record` / upload via `FileDialog`) and the **Cindro Android app**
  (`SettingsScreen.kt` + `AudioRecorder` / SAF upload) — list (default dot · name · source ·
  Preview / Set default / Delete), name field, Record/Upload, an Auto-clean toggle, Save.
- **"Both places" (phone):** the vendored agent-phone per-agent picker also sees the named
  voices — `phone/server/src/voices/cloneVoices.ts` lists `~/.config/jarvis/voices/` into
  `GET /api/voices`; `voiceProfiles.set` accepts a `clone:<slug>`/`jarvice` voiceId; and
  `audioGateway.synthesizeForCall` resolves it to `ref_audio` (works on PSTN too). So a
  specific clone can be assigned to a specific agent, not just the global default.
- Live-verified: `scripts/voice_library_smoke.py` (throwaway daemon round-trip).

## How Cindro uses it
- **Daemon-proxied (recommended): the key stays on the laptop.** Add Contract C (device WS) + Contract A
  methods: `voice.stt{audio_b64, lang?} -> {text, words?}` and `voice.tts{text, voice?, format?} ->
  {audio_b64}` (or a streamed binary frame for PCM). jarvisd reads `~/.config/jarvis/mistral_api_key`
  and calls Mistral; phone/desktop just send audio / receive audio.
- **Android (#18):** "Hey Cindro" wake (foreground service + notification) OR push-to-talk mic ->
  record -> `voice.stt` -> send as the chat message; assistant reply -> `voice.tts` -> stream-play PCM.
- **Desktop (#10):** a push-to-talk hotkey dictation into the input via `voice.stt`; optional TTS
  read-back of replies via `voice.tts`. Mic capture via PipeWire/pw-record or Qt Multimedia.
- Settings: a "Voice" section (provider=Mistral, STT model, TTS model+voice, wake on/off) on both
  desktop and phone.

## Spoken-reply playback ordering (desktop voice mode)

One assistant turn can arrive as **several** `message` events, and hands-free Voice Mode
(`VoiceMode.qml`) calls `bridge.speak()` on each one — so multiple `voice.tts` replies can come back
while a clip is still playing. The desktop **queues** these clips and plays them strictly in order:

- `Bridge::playTtsAudio()` **appends** each clip to `m_ttsQueue` instead of playing immediately.
- `Bridge::playNextTtsClip()` stages the head of the queue to a (ping-ponged) temp file and plays it;
  the next clip starts only when the current one fires `QMediaPlayer`'s `EndOfMedia` — not the
  transient `StoppedState` that source-swapping passes through.
- Hands-free **resume-listening / orb-idle happens once**, when the queue drains — not after every
  clip — so Cindro never starts listening (and capturing its own TTS tail) mid-reply.
- Ending the conversation (Space / leaving the page) is a barge-in: `stopConversation()` clears the
  queue and stops the player.

Without the queue, each new clip's `setSource()`+`play()` interrupted the one still mid-sentence, so
multi-segment replies cut each other off / overlapped. (Android speaks only the turn's **final**
assistant message once on the `final` event, so it never had this overlap.)
