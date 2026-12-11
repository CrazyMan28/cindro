# Connectors (E45)

The daemon's **connector broker** holds every third-party credential. Refresh
tokens, the GitHub App private key and personal tokens stay in the daemon's
secrets file. They are registered with the redactor and are never placed in a
worker's context, a tool result or a log. Each bot gets read or write *grants*
per service (`connector.grant` / `connector.ungrant`). Revoking a connection
wipes its secrets and every grant on it.

## Rollout order (E45.12)

| Wave | What | Status |
|---|---|---|
| 1 (M3) | **GitHub**: the Cindro GitHub App (installation tokens), or a fine-grained personal token as a fallback | shipped |
| 1 (M3) | **Personal Google**: Calendar, Gmail (read), Drive (metadata) | shipped |
| 2 (later) | **School Google**: admin-managed Workspace consent, which an admin may block | not offered in setup |
| 2 (later) | **Canvas**: courses, assignments, due dates (the reader exists, set with `connector.canvas.set`) | not offered in setup |

The setup wizard and Settings → Connections only offer wave 1.

## Optional Google scopes for proactive work (E46)

Two opt-in switches in Settings → Connections add services when you connect
Google. Neither is asked for by default.

| Service | Google scope | What it is for |
|---|---|---|
| `gmail_push` ("Tell me about new mail as it arrives") | `https://www.googleapis.com/auth/pubsub` | Gmail watch with a Pub/Sub pull loop in your own Cloud project (`connector.google.watch.setup`) |
| `gmail_compose` ("Let Cindro save reply drafts") | `https://www.googleapis.com/auth/gmail.compose` | `gmail.draft`, `gmail.send_draft` |

Actions: `gmail.draft` writes a draft into the account. `gmail.send_draft` and
`calendar.respond` always ask first. See `docs/PROACTIVE.md`.

## GitHub App: minimum permissions (E45.13)

Register the app at <https://github.com/settings/apps/new> with exactly the
permissions below. `connector.github.app.manifest` returns the same thing as a
GitHub App manifest JSON (plus the create URL, or the org one with `org`).
Install the app on the repos Cindro should see. Then hand the app to the daemon
with `connector.github.app.set {app_id, private_key, installation_id,
webhook_secret, watch_repos}`. The key is checked by signing a JWT before it is
stored. Settings → Connections currently offers only the token fallback below;
a form for the app fields is a follow-up.

| Permission | Level | Why |
|---|---|---|
| Metadata | read | required by GitHub |
| Contents | write | merging a PR (always asks you first, once per approval) |
| Pull requests | write | review requests, PR comments |
| Issues | write | issue comments and replies |
| Checks | read | failing-check detection for `watch_repos` |
| Actions | write | re-running a failed workflow (`github.rerun`) |

Webhook events: `check_run`, `pull_request`, `issues`, `issue_comment`. They
are delivered to `/events/github` on the computer-use server and checked with
the app's webhook secret (HMAC-SHA256, constant-time). Without a public URL the
daemon polls instead (`JARVIS_POLL_SECONDS`, default 300).

A **fine-grained token** (`connector.github.token.set`) with the same
permissions works as the fallback, but only for the repositories you select.

## Personal Google OAuth client: minimum scopes (E45.13)

Create a **Desktop app** OAuth client in Google Cloud Console (APIs & Services
→ Credentials) and enable the Calendar, Gmail and Drive APIs. Then enter the
client id and secret in Settings → Connections → Google. The desktop app runs
the consent flow on a loopback redirect with PKCE (`connector.google.oauth.begin`
/ `finish`; loopback clients only). Only the refresh token is stored, in the
daemon.

| Service | Scope | Why |
|---|---|---|
| Calendar | `https://www.googleapis.com/auth/calendar.events` | read today's events; create or move an event only after you approve it in Review |
| Gmail | `https://www.googleapis.com/auth/gmail.readonly` | message refs for briefings (subject/from/snippet). It never sends. |
| Drive | `https://www.googleapis.com/auth/drive.metadata.readonly` | recent file names and links; never file contents |
| (always) | `openid email` | to show which account is connected |

Only the services you tick are requested. An app left in Google's "testing"
status issues refresh tokens that expire after 7 days. Publish the app to
"In production" (a personal, unverified app works for your own account after a
warning screen) or reconnect weekly.

## Who registers what

Cindro does not ship a shared OAuth client or a shared GitHub App: each install
registers its own, so no third party ever holds a token for your account. The
manifest and the scope lists above are the "minimum scopes" contract. A change
to them is a DECISIONS.md entry.
