# Alice

[Live →](https://itsme-akshit.github.io/Alice/)

Alice finds the moments in long videos that actually deserve to be posted — then makes them
postable. It reads the words, the loudness and the live chat, picks the clips worth keeping,
cuts them vertical, writes the captions, hook and title, and posts them straight to your
YouTube, Instagram or TikTok.

You run it on your own machine or your own server. There is no account, no sign-in, and no
middleman between you and the AI you pick: the site opens straight into the dashboard,
because on your own setup the person using it *is* the owner.

## What it does

- **Finds the good moments.** A link (YouTube, Twitch, Kick) or an upload goes in; the AI
  reads the transcript and picks the clips, with a hook, title and hashtags for each. Without
  an AI key it still works — clips are picked by loudness alone.
- **Makes them look right.** Vertical layouts (full screen, blur, or gameplay with the
  facecam), word-by-word captions in any of several styles, and your own brand kit — colours,
  fonts and a logo placed on every clip.
- **Records live streams.** Point it at a stream and it watches words, loudness and chat
  the whole time, clipping as it goes. Gaming streams get special handling: it knows which
  game is being played and finds the facecam in the picture (see [GAMING.md](GAMING.md)).
- **Posts to your accounts.** Connect YouTube, Instagram or TikTok with one button — you sign
  in on the platform's own page and come back. No more, no less.
- **Knows where the trends are.** If you add a trends source, hashtags are honestly labelled
  "trending"; without one, every hashtag is marked "AI-suggested", never "trending".
- **Watches its own spending.** Every AI call and its tokens are recorded on an AI usage page,
  so the key is always your own and the bill is always yours.

## What you need

- **Python 3.10 or newer** and **ffmpeg** on the same machine.
- A short, permanent folder to put it in. A suggestion: `C:\alice` on Windows, `~/alice` on
  Mac or Linux. Don't put it in a long or temporary path — the speech library cannot load when
  the full path is more than 260 characters long, which is easy to hit in temp or app
  folders. (Updating later? Clone the new copy into a short folder, copy across `.env`,
  `storage.json` and the `data` folder if there is one, and check the clips are there before
  you delete anything.)
- Optional: an AI key (next section).

## Getting started

```
git clone https://github.com/ItsMe-Akshit/Alice
cd Alice
pip install -r requirements.txt
python -m studio.server
```

Open **http://127.0.0.1:8765** in your browser. The first start downloads the speech model
(about 480 MB, one time only) — or you can get it ahead of time with
`python -m studio.fetch_model`.

That's it. Settings live in `.env` (copy `.env.example` to `.env` if you want a file; on your
own computer you need nothing in it) and in the dashboard itself:

- **Settings, AI** — choose a service, paste the key, pick the models. What you save here is
  used instead of anything in `.env`.
- **Settings, Connected apps** — the Connect buttons, and (for the person who set up the
  server) a one-time "Set up" panel where the app's id and secret are pasted in. After that
  everyone else just presses Connect.
- Everything else — creators, clip styles, limits, the storage folder — has its own panel.

## Choose your AI

Alice uses an AI model to pick the moments and to write the copy. You bring the key, pay the
service directly, and Alice adds nothing on top. Any of these work:

| Provider | Where the key comes from | Example model |
|---|---|---|
| Gemini | aistudio.google.com/apikey | `gemini-2.5-flash` |
| OpenAI | platform.openai.com/api-keys | `gpt-4o-mini` |
| Claude (Anthropic) | console.anthropic.com | `claude-sonnet-4-5` |
| xAI | console.x.ai | `grok-4` |
| Groq | console.groq.com/keys | `llama-3.3-70b-versatile` |
| OpenRouter | openrouter.ai/keys | any model listed there |
| DeepSeek | platform.deepseek.com | `deepseek-chat` |
| Mistral | console.mistral.ai | `mistral-small-latest` |
| Together, Fireworks, Perplexity, Cohere, Cerebras | their dashboards | — |
| Ollama / LM Studio / vLLM | a model running on this machine | `llama3.1` |
| Custom | any service that speaks the OpenAI chat format | — |

The dashboard's own field fills in the service when you paste a key it recognises. If there is
no key at all, Alice looks for a model running on this machine (Ollama on
`127.0.0.1:11434`) and uses the first one it finds.

## Connecting YouTube, Instagram and TikTok

People connect their accounts with one click in **Settings, Connected apps**: press **Connect**,
sign in on the platform's own page, come back. The app credentials are kept on the server,
encrypted, and are never part of what a normal user sees.

An admin does it once per platform: press **Set up**, register the server with the platform
(the panel shows the steps and the exact redirect address to copy), and paste the app's id and
secret. Notes for each platform:

- **YouTube** (Google Cloud, "Web application" OAuth client): until Google verifies the app,
  people see a warning screen and uploads stay private.
- **Instagram** (Meta for Developers): a Business app with Instagram. Until Meta reviews it,
  only accounts added as testers can connect. Clips reach Instagram over a one-hour signed
  link, so the site needs a public https address.
- **TikTok** (TikTok for Developers): an app with Login Kit and the Content Posting API. Until
  TikTok audits it, clips are posted as private and Alice says so on the account.

Instagram and TikTok only accept https redirect addresses; a home computer uses
`http://127.0.0.1:8765/oauth/...` while developing.

## No sign-in, by design

There is no sign-in page and there must not be: every request belongs to one built-in owner,
and the gate that runs before each request (who is asking, the limits, the headers) is what
protects the site — oversized bodies are refused, cross-site requests are refused, and the
visitor's address can't be forged. On a public address, put it behind your own access control
(a VPN, or a web server with authentication) and keep the limits in `.env` sensible.

## Putting it on a server

Docker Compose, PostgreSQL, Caddy: see **[DEPLOY.md](DEPLOY.md)** — including a graphics card
on a second machine for faster speech-to-text, Cloudflare in front, and a server that already
runs other sites.

## Tests

```
python tests/run.py
```

It starts a throwaway copy of Alice on a spare port with an empty data folder and runs the
whole suite against it. No keys needed. For a risky change you want to try by hand without
touching real data: `PEAKCUT_DATA=<empty folder> PEAKCUT_PORT=8766 python -m studio.server`.

## Where things live

| File | What it does |
|---|---|
| `studio/server.py` | Every web route, and the gate that runs before each request |
| `studio/config.py` | Every setting, read from environment variables |
| `studio/ai.py` | The only code that talks to an AI service |
| `studio/brain.py` | The prompts: finding clips, live judging, hooks and titles |
| `studio/usage.py` | The record of AI calls and tokens on the AI usage page |
| `studio/jobs.py` | The video pipeline and the fair queue |
| `studio/live.py` | Live recording and clipping |
| `studio/transcribe.py` | Speech to text, here or on a second machine |
| `studio/render.py` | Cutting, layouts and captions |
| `studio/media.py` | Downloading, probing, audio |
| `studio/auth.py`, `account.py`, `admin.py` | The owner, deleting things, the admin dashboard |
| `studio/db.py` | The database tables |
| `web/index.html` | The whole app, one file, no build step |

More detail for people changing the code is in [AGENTS.md](AGENTS.md).

## Good to know

- **Data**: videos, clips, the database and the speech model live in one data folder
  (`PEAKCUT_DATA`, `./data` by default). Back it up.
- **Settings**: `PEAKCUT_*` environment variables (the names still say "PeakCut" — that was
  its first name). The dashboard's choices win over the file.
- **Updates**: Alice looks at GitHub once a minute (switch it off with
  `PEAKCUT_UPDATE_CHECK=0`) and says when a new version is out.
