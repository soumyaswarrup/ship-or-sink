# Example: checking a Lovable app

This is a full Ship or Sink run on **Tasklet**, a small to-do app built the way Lovable builds apps:
React + Vite in the browser, Supabase for data and auth, and an "AI summary" feature calling OpenAI.
Tasklet is a demo app made for this example. Its keys are fake, and the live checks ran against a
local copy of its build.

## 1. Ask the agent

```
> ship or sink?
```

The agent runs the scan, opens each suspicious file to confirm or dismiss it, asks for the deployed
URL, and asks again before testing whether tables can be read without logging in.

## 2. Verdict: SINK · 0/100

![Before](scorecard-before.png)

The worst of what it found ([full report](report-before.md)):

- **Anyone could download the `profiles` table, emails included.** The live check used only the
  public key that every visitor already has. It recorded column names, not values.
- **Any visitor could make themselves admin.** An `update using (true)` policy on `profiles` covered
  the `role` column, and a `make_admin()` database function was callable by anyone.
- **The OpenAI key was in the JavaScript sent to every visitor** because it was named
  `VITE_OPENAI_API_KEY`, and the app called OpenAI straight from the browser.
- **The Supabase `service_role` key** (which skips every security rule) was hardcoded in an admin page.
- **`.env` was committed to git** and downloadable from the live site at `/.env`.
- **The `tasks` table had no Row Level Security at all.**

It also dismissed two things after reading the code: the `posts` table is meant to be public, and the
one `dangerouslySetInnerHTML` renders a constant, not user input.

## 3. Fix, re-run: SHIP · 95/100

The fixes: enable RLS with owner-only policies, drop the open update policy, lock down
`make_admin()`, move the AI call into a Supabase Edge Function with auth and rate limiting, untrack
`.env`, and rotate the leaked keys.

![After](scorecard-after.png)

One medium item is left (a database function without a fixed `search_path`), listed in the
[after report](report-after.md). The card shows the before-and-after score but never what was found,
so it's safe to post.
