# Ship or Sink: Tasklet (Lovable demo)

## 🕳️ SINK · 0/100 (grade F)

Do not launch yet. At least one problem lets a stranger read or change data, or spend your money.

| Critical | High | Medium | Low | Not verified |
|---|---|---|---|---|
| 11 | 4 | 2 | 1 | 0 |

Stack: vite · Supabase · AI (openai) · built with lovable

## Rotate these keys today
Fixing the code does not un-leak a key. Anything below has been in your repo or your bundle, so create a new key at the provider and delete the old one:

- Secret exposed to the browser through VITE_OPENAI_API_KEY (`VITE_OPENAI_API_KEY`)
- Supabase service_role key (legacy) hardcoded in browser code (`eyJhbGci••••ocJ`)
- .env is committed to git (`1 secret value(s), e.g. sk-proj-••••f8r`)
- OpenAI API key inside the built bundle (dist/) (`sk-proj-••••f8r`)
- AI provider called directly from the browser (`from 'openai'`)
- OpenAI API key is served to every visitor (`sk-proj-••••f8r`)
- /.env is downloadable

## Fix before launch
- **[CRITICAL] AI provider called directly from the browser** · AI-01 · `src/lib/ai.ts:1`
  - Evidence: `from 'openai'`
  - Fix: Call the model from a server route that checks the user and rate-limits; rotate the key.
- **[CRITICAL] Any visitor can make themselves admin** · AUTH-03 · `supabase/migrations/20260101_init.sql:5`
  - The open update policy on profiles covers the role column, and make_admin() can be called by anyone through rpc().
  - Fix: Drop the open update policy, let users update only their own non-role columns, and revoke execute on make_admin from public and anon.
- **[CRITICAL] Table "tasks" has no Row Level Security** · DB-01 · `supabase/migrations/20260101_init.sql:6`
  - Evidence: `create table tasks without enable row level security`
  - Fix: alter table public.tasks enable row level security; then add owner-scoped policies.
- **[CRITICAL] Anyone can update rows in "profiles"** · DB-02 · `supabase/migrations/20260101_init.sql:5`
  - Evidence: `policy "anyone can update" on profiles: for update to public using (true)`
  - Fix: Replace true with a check like auth.uid() = user_id, in both using and with check.
- **[CRITICAL] SECURITY DEFINER function public.make_admin runs with owner rights and anyone can call it through rpc()** · DB-06 · `supabase/migrations/20260101_init.sql:10`
  - It never checks the caller and has no fixed search_path. Confirm what it does: anything that changes roles, credits or other users' rows is critical.
  - Fix: Add `set search_path = ''`, check auth.uid() inside, and `revoke execute on function ... from public, anon` unless it must be public.
- **[CRITICAL] OpenAI API key is served to every visitor** · LIVE-01 · live site
  - Evidence: `sk-proj-••••f8r`
  - in /assets/index-abc.js
  - Fix: Move the call server-side, redeploy, and rotate the key now: assume it has been copied.
- **[CRITICAL] /.env is downloadable** · LIVE-02 · live site
  - 3 variables
  - Fix: Block dotfiles at the host, remove the file from the deploy, rotate everything in it.
- **[CRITICAL] Anyone can read the "profiles" table with your public key** · LIVE-04 · live site
  - Evidence: `personal-looking columns: email, full_name`
  - columns returned: id, email, full_name, role
  - Fix: Enable RLS on profiles and add a select policy scoped to auth.uid(). Values were not recorded.
- **[CRITICAL] Secret exposed to the browser through VITE_OPENAI_API_KEY** · SEC-01 · `.env:3`
  - Evidence: `VITE_OPENAI_API_KEY`
  - Anything prefixed VITE_ is copied into the JavaScript every visitor downloads.
  - Fix: Rename it without the VITE_ prefix, call the provider from a server route, and rotate the key.
- **[CRITICAL] Supabase service_role key (legacy) hardcoded in browser code** · SEC-02 · `src/pages/Admin.tsx:2`
  - Evidence: `eyJhbGci••••ocJ`
  - Fix: Move it to a server-side env var and rotate the key: it is already in git history.
- **[CRITICAL] OpenAI API key inside the built bundle (dist/)** · SEC-05 · `dist/assets/index-abc.js`
  - Evidence: `sk-proj-••••f8r`
  - Fix: Remove it from client code/env, rebuild, redeploy and rotate the key.
- **[HIGH] "profiles" is readable by anyone: confirm it is public data** · DB-02 · `supabase/migrations/20260101_init.sql:4`
  - Evidence: `policy "profiles are viewable" on profiles: for select to public using (true)`
  - Fix: If the table holds personal data, scope reads to the owner.
- **[HIGH] Storage bucket "invoices" may be public** · DB-03 · `supabase/migrations/20260101_init.sql`
  - Fix: Make it private and serve files through signed URLs unless it only holds public assets.
- **[HIGH] Anyone can read the "tasks" table with your public key** · LIVE-04 · live site
  - columns returned: id, user_id, title
  - Fix: Enable RLS on tasks and add a select policy scoped to auth.uid(). Values were not recorded.
- **[HIGH] .env is committed to git** · SEC-03 · `.env`
  - Evidence: `1 secret value(s), e.g. sk-proj-••••f8r`
  - Fix: git rm --cached .env, add .env* (and !.env.example) to .gitignore, rotate every key in it.

## Fix soon
- **[MEDIUM] Missing security headers: Content-Security-Policy, X-Content-Type-Options, X-Frame-Options / frame-ancestors** · LIVE-03 · live site
  - Fix: Set them in your host config (vercel.json headers, netlify _headers, next.config headers()).
- **[MEDIUM] .gitignore does not cover .env files** · SEC-06 · project-wide
  - Fix: Add `.env*` and `!.env.example` to .gitignore.

## Hygiene
- **[LOW] No lockfile committed** · DEP-02 · project-wide
  - Fix: Commit package-lock.json / pnpm-lock.yaml so installs are reproducible.

## Dismissed after review
- DB-02#3: posts are public blog content
- WEB-01#1: HTML comes from a constant in the repo, not users

## What was checked
- Code: 9 files, 0 server route(s), 1 SQL file(s).
- Live site: http://localhost:8787, 1 script(s) read, public-key data probe run (read-only, no values stored).
- Supabase probe: 3 table(s) tried, 2 readable without login.
- Lovable-style app: React + Vite in the browser, Supabase for data and auth, OpenAI called from the browser.

Not covered: business-logic flaws, payment flows end to end, infrastructure outside the repo, and anything that needs an attacker to actually try. A clean score means none of the common launch mistakes were found, not that the app can't be broken.

---
Checked with [Ship or Sink](https://github.com/soumyaswarrup/ship-or-sink) v1.0.0, a free skill by Soumya Swarup Sahoo. Want proof of what an attacker can actually reach? [CodeAnt AI](https://www.codeant.ai) runs AI pentests on your live app.
