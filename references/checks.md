# Ship or Sink — check catalogue

Every finding has a check ID. `scan` means `scripts/scan.mjs` finds it by itself, `live` means
`scripts/live-check.mjs` finds it on the deployed app, and `review` means the agent has to read the
code to decide. Scan results marked `lead` are only suspicions: confirm or dismiss each one by reading
the code before it counts toward the score.

## Severity

| Severity | Meaning | Score cost |
|---|---|---|
| critical | A stranger with a browser can read or change other people's data, or spend your money, today. Any critical means **SINK**. | 30 |
| high | One small step away from critical, or a critical that needs a logged-in account. | 12 |
| medium | Real weakness that makes an attack easier or a mistake worse. | 5 |
| low | Hygiene. Fix when convenient. | 1 |

Repeats of the same check cost a quarter of the weight each, capped at twice the weight, so one
pattern copied across 40 files doesn't zero the score on its own.

Verdict:
- **SINK**: at least one critical.
- **PATCH FIRST**: no critical, but at least one high, or a score under 80.
- **SHIP**: no critical, no high, score 80 or more.

---

## SEC: Secrets

### SEC-01 Secret in a browser-exposed env var · critical · scan
Variables prefixed `NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_`, `REACT_APP_`, `PUBLIC_`, `NUXT_PUBLIC_`
or `GATSBY_` are pasted into the JavaScript bundle that every visitor downloads. An OpenAI, Anthropic,
Gemini, Stripe secret, Supabase secret/service_role or database key with one of those prefixes is
public the moment the site deploys.
- Not a finding: Supabase publishable/anon key, Stripe publishable key, Firebase web config,
  analytics IDs. Those are designed to be public.
- Generic `VITE_*_API_KEY` names the scanner can't classify come out as a `lead` (medium). Look up
  what the key is for: if the provider says "never use in client-side code", confirm it as critical.
- Fix: rename without the prefix, move the call that uses it into a server route / Edge Function,
  and **rotate the key**: it is already in every bundle ever deployed.

### SEC-02 Hardcoded secret in source · critical (client) / high (server) · scan
A recognised secret pattern (Stripe `sk_live_`, Supabase `sb_secret_`, a `service_role` JWT, OpenAI
`sk-…`, Anthropic `sk-ant-…`, AWS `AKIA…`, GitHub tokens, private key blocks, database URLs with a
password) written directly in a file.
- Client files: critical, the value ships to visitors.
- Server files: high, it's in git, readable by anyone with repo access and every fork/clone.
- Fix: move to an env var read on the server, rotate the key.

### SEC-03 Real .env file committed to git · high · scan
`.env`, `.env.local`, `.env.production` tracked by git (example/sample/template files are fine).
Fix: `git rm --cached .env`, add `.env*` and `!.env.example` to `.gitignore`, rotate what was in it.
History still has it: tell the user to rotate, not just delete.

### SEC-04 Secret in git history · high · review
Run: `git log --all -p -G "sk_live_|sb_secret_|service_role|sk-ant-|sk-proj-|AKIA|BEGIN .*PRIVATE KEY" --format="%h %ad %s" --date=short | head -200`
Any hit means the key was public to everyone with repo access (everyone, if the repo is public).
Fix: rotate. Rewriting history is optional and doesn't help once a key has leaked.

### SEC-05 Secret inside the built bundle · critical · scan
A secret pattern inside `dist/`, `build/`, `.next/static/`, `out/` or `.output/public/`. This is
proof the deployed site ships it. Fix as SEC-01.

### SEC-06 .env not ignored · medium · scan
`.gitignore` missing or doesn't cover `.env`. Nothing leaked yet, but the next `git add .` will.

---

## DB: Database (Supabase, Firebase)

Background: on Supabase the publishable (anon) key is public on purpose. **Row Level Security is the
only thing between a visitor and every row.** This is the pattern behind CVE-2025-48757, where 170+
Lovable-built apps exposed their tables.

### DB-01 Table without Row Level Security · critical · scan
A `create table` in the `public` schema (in `supabase/migrations/*.sql` or any `.sql`) with no
matching `alter table … enable row level security`. Anyone with the publishable key can read and
write it through the REST API.
- If the project has no migrations in the repo (common with Lovable/Bolt), say so and recommend the
  live check (`LIVE-04`) or running Supabase's Security Advisor in the dashboard.
- Fix: `alter table public.<t> enable row level security;` then add policies per operation, scoped to
  `auth.uid()`.

### DB-02 Wide-open policy · critical/high/medium · scan
A policy with `using (true)` or `with check (true)`.
- `for all / insert / update / delete` with no `to` role, or `to anon`/`public`: **critical**, any
  visitor can write.
- Same but `to authenticated`: **high**, any signed-up user can edit everyone's rows.
- `for select` with `true`: **medium lead**. Fine for genuinely public content (blog posts, product
  list). Not fine for profiles, orders, messages. Read the table's columns to decide.
- Fix: `using (auth.uid() = user_id)` and the same in `with check` for writes.

### DB-03 Public storage bucket · medium · scan (lead)
`storage.buckets` with `public = true` or `createBucket(..., { public: true })`. Fine for avatars and
marketing images, not for invoices, IDs, uploads. Confirm by what's stored there.

### DB-04 Service/secret key used in browser code · critical · scan
`service_role`, `sb_secret_` or `SUPABASE_SECRET`/`SERVICE_ROLE` referenced in a client file. The
secret key bypasses every RLS policy. Fix: only use it in server routes / Edge Functions that check
who the caller is first.

### DB-05 Firebase rules open · critical/high · scan
`allow read, write: if true`, a bare `allow read, write;`, the test-mode rule
`request.time < timestamp.date(...)`, or Realtime Database `".read": true` / `".write": true`.
`if request.auth != null` on a catch-all `{document=**}` write is **high** (any signed-up user can
overwrite everyone).
Fix: match per collection, compare `request.auth.uid` to the document owner.

### DB-06 SECURITY DEFINER function · high lead / medium · scan
A Postgres function marked `security definer` runs with its owner's rights, which skips RLS.
- In the `public` schema, with no `revoke execute … from public/anon` and no `auth.uid()` check
  inside: **high lead**. Supabase exposes it through `supabase.rpc()` to anyone with the public key.
  Read what it does: if it changes roles, credits, payments or other users' rows, confirm it as
  **critical**.
- Otherwise, if it has no `set search_path = ''`: **medium** (search-path hijacking).
- Fix: check `auth.uid()` inside, set `search_path = ''`, and revoke execute from `public, anon`
  unless it must be public.

### DB-07 Broad grants to anon · medium · scan (lead)
`grant … to anon` on tables or functions. Confirm each one is meant to be public.

---

## AUTH: Who can do what

### AUTH-01 API route with no auth check · medium lead (high with secret key) · scan
A server route (Next.js `route.ts` / `pages/api`, Express handler, Supabase Edge Function, Vercel or
Netlify function) that never looks at a session, token or user. Dismiss for routes that are public on
purpose (health check, public content, webhooks that verify signatures).
**High** when the same route uses the Supabase secret key: it skips RLS for whoever calls it.

### AUTH-02 IDOR: acting on an ID the client sends · high · review
A route or server action that reads/updates/deletes by an `id` from the request without checking it
belongs to the caller (`where id = req.body.id` with no `user_id = session.user.id`). Look at every
update/delete path. Test idea for the report: "log in as user A, change the ID to user B's".

### AUTH-03 Admin or paywall enforced only in the browser · high · review
`if (user.role === 'admin')` or `isPro` checks that only hide UI, while the matching API/table has no
server-side check. Also: role/plan stored in a table the user can update themselves.

### AUTH-04 Mass assignment · high · review
Request bodies spread straight into insert/update (`.update(req.body)`, `.insert({...body})`) on
tables with `role`, `is_admin`, `plan`, `credits`, `balance` or `verified` columns.

### AUTH-05 Server actions without auth · medium · review
Next.js `'use server'` functions are public POST endpoints. Each one that changes data needs its own
session check.

---

## API: Endpoints

### API-01 No rate limiting · high (LLM/paid APIs) / medium · scan
No rate-limit library or middleware anywhere (`@upstash/ratelimit`, `express-rate-limit`,
`rate-limiter-flexible`, `slowapi`, Cloudflare/Vercel firewall rules in config…).
- **High** when a server route calls an LLM or other paid API: one script can run up the bill
  ("denial of wallet").
- **Medium** when only auth/signup routes exist (credential stuffing, signup spam). Supabase Auth
  has built-in limits for its own endpoints; custom auth routes don't.
- Fix: per-user and per-IP limits on LLM and auth routes, plus a hard monthly spend cap at the
  provider.

### API-02 CORS open · medium / high with credentials · scan
`Access-Control-Allow-Origin: *`, `cors()` with no options, `origin: '*'` or `origin: true`.
High if credentials are also allowed.

### API-03 Webhook without signature check · high · scan
A Stripe webhook route with no `constructEvent`/`constructEventAsync`, or another provider's webhook
(Clerk/Svix, Lemon Squeezy, Razorpay, GitHub) with no signature verification. Anyone can POST
"payment succeeded".

### API-04 SQL built from strings · high lead · scan
A template string or concatenation that puts request data into SQL. Confirm the interpolated value
can come from the user. Fix: parameters (`$1`) or the query builder.

### API-05 Unvalidated input · medium · review
Request bodies used without a schema (zod/yup/valibot) on routes that write data.

---

## AI: LLM features

### AI-01 LLM called straight from the browser · critical · scan
`openai`, `@anthropic-ai/sdk`, `@google/generative-ai`, `groq-sdk` imported in a client file,
`dangerouslyAllowBrowser: true`, or a `fetch` to `api.openai.com` / `api.anthropic.com` /
`generativelanguage.googleapis.com` from client code. The key is in the bundle.
Fix: proxy through a server route with auth and rate limits; rotate the key.

### AI-02 No spend or usage cap on LLM routes · high · review
Covered automatically by API-01 when there is no rate limiting at all. With a limiter present, check
the LLM routes actually use it and are per-user.

### AI-03 Model output rendered as HTML · medium · review
LLM output passed to `dangerouslySetInnerHTML`, `innerHTML`, `v-html` or a markdown renderer with raw
HTML enabled, without DOMPurify. Prompt injection becomes stored XSS.

### AI-04 Secrets or user data in system prompts · medium · review
API keys, internal URLs or other users' data inside a system prompt. Assume prompts leak.

### AI-05 Tools that act without a server-side check · high · review
Agent/tool-calling features where the model can delete, pay, email or change data and the server
doesn't check the user is allowed to.

---

## WEB: Front end and config

### WEB-01 Unsanitised HTML rendering · medium · scan
`dangerouslySetInnerHTML`, `.innerHTML =` or `v-html` in a file with no DOMPurify/sanitize. Confirm the
content can come from users or a model.

### WEB-02 Debug, seed or test routes · low lead · scan
Route paths containing `debug`, `test`, `seed`, `reset`, `backdoor`, `dev-only`. Dismiss if guarded.

### WEB-03 Production source maps · low · scan
`productionBrowserSourceMaps: true` (Next) or `build.sourcemap: true` (Vite). Hands your original
source to anyone, including comments and route names.

---

## DEP: Dependencies

### DEP-01 Known-vulnerable dependencies · per advisory · review
If a lockfile exists, run the package manager's audit (`npm audit --json`, `pnpm audit --json`,
`yarn npm audit`, `pip-audit`) only if it's available locally. Report criticals/highs that are
reachable in production code, not every dev-dependency advisory.

### DEP-02 No lockfile · low · scan
Builds aren't reproducible and a hijacked minor version installs silently.

---

## LIVE: Deployed app (only with the user's URL and permission)

### LIVE-01 Secret in served JavaScript · critical · live
Same patterns as SEC-02, found in the JS the live site actually serves.

### LIVE-02 Exposed .env or .git · critical · live
`/.env`, `/.env.local`, `/.env.production` or `/.git/config` returns real content.

### LIVE-03 Missing security headers · low each · live
No `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, or framing
protection (`X-Frame-Options` / CSP `frame-ancestors`). Grouped into one finding.

### LIVE-04 Table readable with the public key · critical/high · live (needs --probe-data)
A read-only `GET /rest/v1/<table>?select=*&limit=1` with the publishable key, or the Firestore REST
equivalent, returns a row. Critical when the columns look personal (email, phone, address, password,
token, payment, dob…); high otherwise. Only column names are recorded, never values.

### LIVE-05 Source maps served · low · live

---

## What the scorecard never shows
The shareable card shows the verdict, score, grade, category bars and counts. It never shows finding
titles, file paths, table names or URLs: a public card listing your open holes is a map for attackers.
