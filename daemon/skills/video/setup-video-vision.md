The user ran /setup-video-vision {{ARGS}}

Run the video subsystem's setup wizard. If {{ARGS}} contains "defaults"
(case-insensitive), skip straight to the dependency check below — don't ask
anything.

Otherwise ask ONE question at a time, waiting for the answer before the
next, and write each answer through `video_configure` as you get it:
1. Backend: local / gemini-api / openai-api?
2. If local: whisper engine (faster-whisper / whisper-cpp / openai-whisper),
   model size (tiny..large-v3), and device (auto/cpu/cuda)?
3. Frame resolution (default 512), format (jpeg/png/webp), and mode
   (images vs descriptions)?

Finish by calling `video_setup` to verify ffmpeg and the chosen whisper
engine are actually installed and working, and to pre-warm the model so the
first real video isn't slowed down by a cold load. Report what it found,
including any install hints for anything missing.
