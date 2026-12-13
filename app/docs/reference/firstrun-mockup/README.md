# First run + sign-in mockup (design reference)

This is the clickable prototype from the plan page. It is a reference for the
**flow and content** of the first run, not for pixels:

1. The face wakes up (glow, particles), says hello.
2. Pick how Cindro thinks (model provider), one card.
3. Sign in to ChatGPT with a device code: the code, Copy, Open link, and a
   countdown ring around the face, plus the exact error if it fails.
4. Secure cards for keys: lock, one masked field, "Goes straight to Cindro's
   vault. I never see it." Save turns into a green check. The model only ever
   hears "saved".
5. Phone, laptop, GitHub, devices, briefings: every setup step is a card in the
   first chat. Settings is never needed.

The React app must build this flow in its own new visual style and do it
better than the mockup: smoother motion, anticipation (next card is
pre-fetched and already slides in), keyboard-first, works the same on
Windows, Linux and Android. Strict TDD (Vitest for state, Playwright for the
flow) and a live test against a real jarvisd.

## The setup chat (the whole vision, approved by the user)

`setup-chat.html` is the clickable mockup of the full setup chat. Build it in
the new app as the first-run experience:

- Wake-up, then "What should I call you?".
- Detect what's already installed and offer one "Use them" button. If nothing
  is installed, the first card is a sign-in: Claude Code, ChatGPT / Codex, a
  local model, or an API key.
- "What do you want me for?" chips decide which cards follow.
- Every card ends with proof (a real test), has "Later", and failures show the
  exact error plus one fix button.
- Vault cards plus a paste guard in the composer (a pasted key becomes a vault
  card and never reaches the model).
- Phone joins the same chat by QR, then a fingerprint approval test.
- Bots are born at the end, then a first real task.
- Progress dots (Brain, Accounts, Devices, Phone, Bots) and a Finish setup tray.
- The daemon owns a setup map (states, detectors, cards, real tests); the
  model only talks and shows cards.
- Cindro is a personal app for one user: no licence or starter-model talk.
