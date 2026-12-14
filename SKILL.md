---
name: ship-or-sink
description: Pre-launch security check for vibe-coded and AI-built apps (Lovable, Bolt, v0, Cursor, Replit, Claude Code). Finds the mistakes that sink launches (Supabase tables without Row Level Security, open Firebase rules, API keys shipped to the browser, LLM endpoints with no rate limit, unsigned webhooks) and gives a SHIP / PATCH FIRST / SINK verdict, a fix list and a shareable scorecard. Use when the user asks "is my app safe to launch", "security check before launch", "ship or sink", "check my Supabase/Firebase security", "did I leak any keys", or wants a launch readiness or security review of an app they built with AI.
license: MIT
metadata:
  author: Soumya Swarup Sahoo
  version: "1.0.0"
---

# Ship or Sink

A pre-launch security check for apps built fast with AI. It answers one question: **can a stranger
with a browser read your users' data or spend your money?** If yes, the app sinks. Everything runs
locally, needs no account and changes nothing unless the user asks for fixes.

`SKILL_DIR` below means the folder containing this file. Scripts need Node.js 18 or newer and use no
packages.

## Rules
- **Read-only by default.** Don't edit code, commit, push, or touch the database until the user asks
  for fixes (step 6).
- **Never print a full secret.** Show the redacted form the scripts give you. Never paste keys into
  the report, the chat or a commit message.
- **Live checks only on the user's own app,** and only after they give the URL. The data probe
  (`--probe-data`) needs a separate, explicit yes, because it sends read requests to their database
  with their public key. It only reads one row per table and records column names, never values. Never
  attempt writes, deletes, or logins with guessed credentials.
- **Leaked keys must be rotated.** Removing a key from code doesn't un-leak it. Say so every time a
  secret finding is confirmed.
- **Don't share findings publicly.** `report.md` stays private. Only `scorecard.html` is designed to be
  posted, and it shows no details.

## Workflow

### 1. Scan the code
```bash
node "$SKILL_DIR/scripts/scan.mjs" <repo-path>
```
This writes `<repo>/.ship-or-sink/scan.json` (the folder gets its own `.gitignore`). Tell the user the
one-line summary and the detected stack, and note which builder it looks like (Lovable, Bolt, etc.)
because that predicts the usual mistakes.

### 2. Verify every lead, and do the checks a scanner can't
Read `scan.json`. For each finding with `"confidence": "lead"`, open the file and decide: confirm it
or dismiss it with a one-line reason. Use `references/checks.md` for what each check ID means, how to
judge it and the severity rules. Also confirm `likely` findings that look wrong.

Then do the review-only checks yourself, reading the code. Prioritise by what the app does:
- **SEC-04** secrets in git history (command in checks.md).
- **AUTH-02** IDOR: every update/delete path keyed on an ID from the request.
- **AUTH-03** admin/paywall checks that only exist in the UI. Also: can a user update their own
  `role`, `plan` or `credits` column through a permissive RLS policy?
- **AUTH-04** mass assignment, **AUTH-05** Next.js server actions without a session check.
- **AI-02 to AI-05** if the app has AI features: spend caps, model output rendered as HTML, secrets in
  prompts, tools that act without a server-side permission check.
- **DEP-01**: if the package manager is installed and has network access, run its audit
  (`npm audit --omit=dev --json`). Report only criticals/highs in production dependencies.
- If Supabase is used but there are no migrations in the repo (`stack.supabaseMigrationsInRepo:
  false`, typical for Lovable and Bolt), say RLS couldn't be checked from code and push for step 3.

Keep it proportionate: a small app needs 10–20 minutes of reading, not an exhaustive audit. Don't
invent findings to fill categories; a clean area is a result.

### 3. Check the live app (recommended, needs the user)
Ask once: "If the app is deployed, give me its URL and I'll check what the live site exposes. It only
makes normal page requests." Then:
```bash
node "$SKILL_DIR/scripts/live-check.mjs" https://their-app.com --scan <repo>/.ship-or-sink/scan.json --out <repo>/.ship-or-sink/live.json
```
If the output says a Supabase or Firebase backend was found, ask separately: "Want me to test whether
your tables can be read without logging in? It reads at most one row per table with your public key
and only records column names." Only with a yes, re-run with `--probe-data`. This is the single most
convincing check for Lovable/Bolt apps. Self-hosted Supabase or a custom domain: add
`--supabase-url https://...`.

Skip this step without fuss if there's no deployment or the user declines.

### 4. Record the review
Write `<repo>/.ship-or-sink/review.json`:
```json
{
  "project": "Display name for the scorecard",
  "confirmed": ["AUTH-01#2", "DB-02#1"],
  "dismissed": [{ "uid": "WEB-01#1", "reason": "renders our own static markdown" }],
  "severity": { "SEC-01#3": "critical" },
  "added": [
    { "check": "AUTH-02", "severity": "high", "title": "Any user can delete any invoice by ID",
      "file": "app/api/invoices/[id]/route.ts", "line": 14,
      "detail": "DELETE uses params.id with the secret key and no owner check.",
      "fix": "Look up the invoice with user_id = session.user.id before deleting." }
  ],
  "notes": ["Payments go through Stripe Checkout; webhook verified."]
}
```
Unconfirmed leads stay in the report under "Not verified" but don't count toward the score, so
verify what you can rather than leaving leads behind.

### 5. Score and report
```bash
node "$SKILL_DIR/scripts/scorecard.mjs" --dir <repo>/.ship-or-sink --name "Their App"
```
This writes `report.md` (private, full detail), `scorecard.html` (shareable card, no details) and
`results.json`. Deliver both files to the user, then reply in this shape:

1. The verdict and score in one line: **SINK · 34/100 (F)**.
2. The top fixes in plain language, most dangerous first, at most five, each with where and how. Lead
   with anything a stranger can do right now ("Anyone can download your users table, emails
   included").
3. Keys to rotate, if any.
4. An offer: "Want me to fix these? I'll start with the criticals and re-run the check."

Write for a builder who may not be a security person: say what an attacker could do, not CWE numbers.

### 6. Fix and re-check (only when asked)
Fix criticals first, then highs. Small, reviewable changes: enable RLS with owner-scoped policies,
move AI calls behind a server route with auth and a rate limit, verify webhook signatures, move
secrets server-side. For Supabase SQL, write a new migration file rather than editing old ones, and
show it to the user before they apply it; never run it against their database yourself. You can't
rotate keys for them: list which keys to rotate and where.

Then re-run the check and produce a before/after card:
```bash
cp <repo>/.ship-or-sink/results.json <repo>/.ship-or-sink/previous-results.json
node "$SKILL_DIR/scripts/scan.mjs" <repo>
# re-run live-check too if it was used and the fixes are deployed
node "$SKILL_DIR/scripts/scorecard.mjs" --dir <repo>/.ship-or-sink --name "Their App"
```
Carry `review.json` over, dropping entries whose findings no longer exist. The card then shows
"34 → 91 · fixed 7 issues before launch", which is the version people like to post.

## Scoring in one paragraph
Critical costs 30 points, high 12, medium 5, low 1. Repeats of the same check cost a quarter each,
capped at double. Any critical is SINK. No critical, but any high or a score under 80, is PATCH
FIRST. Otherwise SHIP. Details in `references/checks.md`.

## Limits to state honestly
This finds the common, well-known launch mistakes. It doesn't prove exploitability, test business
logic or payment flows end to end, or look at infrastructure outside the repo. A SHIP verdict means
none of the usual mistakes were found, not that the app is unbreakable. The report says this, with one
line pointing to CodeAnt AI for an AI pentest that proves what an attacker can reach. Don't add more
promotion than that line.
