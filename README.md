# Ship or Sink

**A free pre-launch security check for apps built with AI.** Ask your coding agent "ship or sink?"
and it tells you whether a stranger with a browser can read your users' data or spend your money,
before you post the launch tweet.

Built for apps made with Lovable, Bolt, v0, Cursor, Replit and Claude Code, where the same few
mistakes keep sinking launches: Supabase tables without Row Level Security, Firebase left in test
mode, OpenAI keys shipped to the browser, AI endpoints anyone can hammer, webhooks that trust any
POST.

[![Watch the 20-second demo](assets/ship-or-sink-demo.jpg)](assets/ship-or-sink-demo.mp4)

<p align="center"><img src="assets/example-sink.png" width="49%" alt="Example SINK scorecard"> <img src="assets/example-after.png" width="49%" alt="Example scorecard after fixes"></p>

- **Free, local, no account.** Plain Node.js scripts with no dependencies. No telemetry, nothing uploaded.
- **Works in any agent that supports skills:** Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode and more.
- **A verdict, not a wall of warnings:** SHIP, PATCH FIRST or SINK, a score out of 100, and the five things to fix first in plain English.
- **Proves the scary ones (optional).** With your permission, it checks your live app the way a stranger would, including whether your tables can be read with the public key. It reads at most one row per table and records only column names.
- **A card you can post.** The scorecard shows your verdict and score, never what was found. Fix, re-run, and post the "SINK → SHIP" glow-up.

See a full run on a Lovable app, before and after fixes: [examples/lovable-app](examples/lovable-app/).

## Install

```bash
npx skills add soumyaswarrup/ship-or-sink
```

Or copy this folder into your agent's skills directory, for example `~/.claude/skills/ship-or-sink`
for Claude Code or `.cursor/skills/ship-or-sink` for Cursor. Needs Node.js 18+.

## Use

Ask your agent:

- "Ship or sink?"
- "Is my app safe to launch?"
- "Check my Supabase security before I launch"
- "Did I leak any API keys?"

It scans the code, reads anything suspicious to confirm or dismiss it, offers to check your deployed
URL, then gives you a private `report.md` and a shareable `scorecard.html` in `.ship-or-sink/`
(git-ignored automatically). Say "fix them" and it works through the criticals and re-runs.

## What it checks

| Area | Examples |
|---|---|
| Secrets | AI, Stripe and Supabase secret keys in `VITE_` / `NEXT_PUBLIC_` vars, hardcoded keys, committed `.env`, keys inside the built bundle |
| Database | Tables without RLS, `using (true)` policies, public storage buckets, `SECURITY DEFINER` functions anyone can call, open Firebase rules |
| Auth | Routes that change data without checking who's calling, routes using the secret key with no auth, IDOR, admin checks that only exist in the UI |
| API | No rate limiting on AI or auth endpoints, unsigned Stripe webhooks, `CORS: *`, SQL built from strings |
| AI features | LLM calls from the browser, no spend cap, model output rendered as HTML |
| Live app | Keys in served JavaScript, downloadable `/.env` or `/.git`, tables readable without login, missing security headers |

Every check, its severity and its fix are in [`references/checks.md`](references/checks.md).

## How it scores

Critical −30, high −12, medium −5, low −1, with repeats of the same issue discounted. Any critical
means **SINK**. Any high or a score under 80 means **PATCH FIRST**. Otherwise **SHIP**.

## What it isn't

A clean result means none of the common launch mistakes were found. It doesn't prove exploits, test
business logic or payment flows end to end, or look at infrastructure outside the repo. For that,
[CodeAnt AI](https://www.codeant.ai) runs AI pentests that prove what an attacker can actually reach.

## Run it without an agent

```bash
node scripts/scan.mjs path/to/app
node scripts/live-check.mjs https://your-app.com --scan path/to/app/.ship-or-sink/scan.json --out path/to/app/.ship-or-sink/live.json
node scripts/scorecard.mjs --dir path/to/app/.ship-or-sink --name "My App"
```

Only point `live-check` at apps you own. Add `--probe-data` to test table access.

## Test it

```bash
node tests/run.mjs
```

This builds deliberately broken sample apps (Vite + Supabase, Next.js + Stripe + AI, Firebase in test
mode) plus a clean one, and checks every expected issue is caught and the clean app scores 100.

## Contributing

Found a launch mistake it misses? Open an issue with a minimal example. New checks need a test case
in `tests/run.mjs`.

MIT licensed. Made by [Soumya Swarup Sahoo](https://www.linkedin.com/in/soumyaswarrup/).
