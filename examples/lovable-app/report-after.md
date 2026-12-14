# Ship or Sink: Tasklet (Lovable demo)

## 🚢 SHIP · 95/100 (grade A)

No launch-blocking problems found. Ship it, and keep re-running this before big releases.

Last run: 0/100 (SINK). Now: 95/100. 18 issue(s) fixed since then.

| Critical | High | Medium | Low | Not verified |
|---|---|---|---|---|
| 0 | 0 | 1 | 0 | 0 |

Stack: vite · Supabase · AI (openai) · built with lovable

## Fix before launch
_Nothing critical or high._

## Fix soon
- **[MEDIUM] SECURITY DEFINER function public.make_admin has no fixed search_path** · DB-06 · `supabase/migrations/20260101_init.sql:10`
  - Fix: Add `set search_path = ''`, check auth.uid() inside, and `revoke execute on function ... from public, anon` unless it must be public.

## Dismissed after review
- DB-02#1: posts are public blog content
- WEB-01#1: HTML comes from a constant in the repo, not users

## What was checked
- Code: 11 files, 1 server route(s), 3 SQL file(s).
- Live site: not checked. Run the live check against your deployed URL for the strongest signal.
- AI calls moved to a Supabase Edge Function with auth and rate limiting. Old OpenAI and service_role keys rotated.

Not covered: business-logic flaws, payment flows end to end, infrastructure outside the repo, and anything that needs an attacker to actually try. A clean score means none of the common launch mistakes were found, not that the app can't be broken.

---
Checked with [Ship or Sink](https://github.com/soumyaswarrup/ship-or-sink) v1.0.0, a free skill by Soumya Swarup Sahoo. Want proof of what an attacker can actually reach? [CodeAnt AI](https://www.codeant.ai) runs AI pentests on your live app.
