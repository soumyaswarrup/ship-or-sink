#!/usr/bin/env node
// Ship or Sink: static pre-launch scan. Read-only. Zero dependencies, Node 18+.
// Usage: node scan.mjs [repoPath] [--out .ship-or-sink/scan.json]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { TOOL, findSecrets, redact, lineOf, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const ROOT = path.resolve(args._[0] || '.');
const OUT = path.resolve(ROOT, args.out || '.ship-or-sink/scan.json');

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', '.output', '.vercel', '.netlify',
  'coverage', '.turbo', '.cache', 'vendor', '.venv', 'venv', '__pycache__', '.ship-or-sink', '.expo', 'android', 'ios', '.svelte-kit']);
const BUILD_DIRS = ['dist', 'build', 'out', '.next/static', '.output/public'];
const TEXT_EXT = /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|rb|go|sql|rules|json|ya?ml|toml|html|env|md)$/i;
const MAX_BYTES = 1_000_000;

const findings = [];
let uidCounter = {};
function add(check, severity, title, { file, line, evidence, fix, confidence = 'confirmed', detail } = {}) {
  uidCounter[check] = (uidCounter[check] || 0) + 1;
  findings.push({ uid: `${check}#${uidCounter[check]}`, check, severity, title, file: file ? rel(file) : undefined,
    line, evidence, detail, fix, confidence, source: 'scan' });
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// ---------- walk ----------
function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(p, out);
    } else if (e.isFile() && (TEXT_EXT.test(e.name) || /^\.env/.test(e.name) || e.name === '.gitignore')) {
      try { if (fs.statSync(p).size <= MAX_BYTES) out.push(p); } catch {}
    }
  }
  return out;
}
function walkAll(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkAll(p, out);
    else if (/\.(m?js|cjs|html|json|txt|map)$/.test(e.name)) {
      try { if (fs.statSync(p).size <= 5 * MAX_BYTES) out.push(p); } catch {}
    }
  }
  return out;
}
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

const files = walk(ROOT);
const contents = new Map(files.map((f) => [f, read(f)]));

// ---------- stack detection ----------
const pkgPath = path.join(ROOT, 'package.json');
const pkg = fs.existsSync(pkgPath) ? JSON.parse(read(pkgPath) || '{}') : {};
const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
// also merge nested package.json deps (monorepos, /frontend /backend)
for (const f of files) {
  if (path.basename(f) === 'package.json' && f !== pkgPath) {
    try { const p = JSON.parse(contents.get(f)); Object.assign(deps, p.dependencies || {}, p.devDependencies || {}); } catch {}
  }
}
const has = (d) => Object.prototype.hasOwnProperty.call(deps, d);
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const anyFile = (re) => files.some((f) => re.test(rel(f)));

const stack = {
  framework: has('next') ? 'nextjs' : has('@remix-run/react') ? 'remix' : has('nuxt') ? 'nuxt' : has('@sveltejs/kit') ? 'sveltekit'
    : has('astro') ? 'astro' : has('expo') ? 'expo' : has('vite') ? 'vite' : has('react-scripts') ? 'cra' : has('express') ? 'express' : 'unknown',
  supabase: has('@supabase/supabase-js') || has('@supabase/ssr') || exists('supabase'),
  firebase: has('firebase') || has('firebase-admin') || exists('firebase.json') || anyFile(/\.rules$/),
  stripe: has('stripe') || has('@stripe/stripe-js'),
  llm: ['openai', '@anthropic-ai/sdk', '@google/generative-ai', '@google/genai', 'groq-sdk', 'ai', '@ai-sdk/openai', 'replicate', 'cohere-ai'].filter(has),
  builder: has('lovable-tagger') ? 'lovable' : exists('.bolt') ? 'bolt' : exists('.replit') ? 'replit' : exists('.cursor') || exists('.cursorrules') ? 'cursor' : exists('CLAUDE.md') ? 'claude-code' : 'unknown',
  rateLimiter: ['@upstash/ratelimit', 'express-rate-limit', 'rate-limiter-flexible', '@arcjet/next', '@arcjet/node', 'limiter', 'express-slow-down', 'next-rate-limit'].filter(has),
  lockfile: ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'].find(exists) || null,
  supabaseTables: [],
  firestoreCollections: [],
};

// ---------- client/server classification ----------
const SERVER_PATH = /(^|\/)(api|server|backend|supabase\/functions|functions|netlify\/functions|lambda|workers?|scripts|migrations|prisma|db)\/|(^|\/)route\.[jt]s$|\.server\.[jt]sx?$|(^|\/)middleware\.[jt]s$|(^|\/)(next|vite|nuxt|astro|svelte|tailwind|postcss)\.config\./i;
const CLIENT_PATH = /(^|\/)(src|app|components|pages|lib|hooks|public|views|store|utils|composables)\//i;
function side(file, text) {
  const r = rel(file);
  if (/\.(sql|rules|md|ya?ml|toml)$/.test(r) || /^\.env/.test(path.basename(r))) return 'config';
  if (/^\s*['"]use client['"]/m.test(text)) return 'client';
  if (/^\s*['"]use server['"]/m.test(text)) return 'server';
  if (/\.py$|\.go$|\.rb$/.test(r)) return 'server';
  if (stack.framework === 'nextjs') {
    if (/(^|\/)pages\/api\//.test(r) || SERVER_PATH.test(r)) return 'server';
    if (/(^|\/)pages\//.test(r) || /(^|\/)public\//.test(r)) return 'client';
    if (/import\s.*\bfrom\s+['"](react|@\/components)/.test(text) && /use(State|Effect)\(/.test(text)) return 'client';
    return 'unknown'; // App Router files are server components unless 'use client'
  }
  if (SERVER_PATH.test(r)) return 'server';
  if (['vite', 'cra', 'expo'].includes(stack.framework) && CLIENT_PATH.test(r)) return 'client';
  if (/(^|\/)(index\.html|public\/)/.test(r)) return 'client';
  return CLIENT_PATH.test(r) ? 'unknown' : 'server';
}

const codeFiles = files.filter((f) => /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|rb|go)$/.test(f));
const sides = new Map(codeFiles.map((f) => [f, side(f, contents.get(f))]));

// ---------- SEC-01 browser-exposed env vars ----------
const PUBLIC_PREFIX = /\b(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_|REACT_APP_|NUXT_PUBLIC_|GATSBY_|PUBLIC_)([A-Z0-9_]+)/g;
const SAFE_NAME = /(PUBLISHABLE|ANON|_URL$|URL_|SITE|APP_NAME|DOMAIN|PROJECT_ID|PROJECT_REF|MEASUREMENT|ANALYTICS|POSTHOG|SENTRY_DSN|GA_|GTM|CLERK_PUBLISHABLE|FIREBASE_(API_KEY|AUTH_DOMAIN|STORAGE_BUCKET|MESSAGING_SENDER_ID|APP_ID)|MAPBOX_TOKEN|TURNSTILE_SITE|RECAPTCHA_SITE|VAPID_PUBLIC|ENV$|MODE$|VERSION|BASE_PATH|API_BASE)/;
const SECRET_NAME = /(SECRET|SERVICE_ROLE|SERVICE_KEY|PRIVATE|OPENAI|ANTHROPIC|CLAUDE|GROQ|GEMINI|MISTRAL|COHERE|REPLICATE|ELEVENLABS|PERPLEXITY|DEEPSEEK|OPENROUTER|STRIPE_(SECRET|SK)|DATABASE_URL|DB_PASS|PASSWORD|RESEND|SENDGRID|TWILIO_AUTH|AWS_SECRET|WEBHOOK_SECRET|ADMIN_KEY|MASTER_KEY|JWT_SECRET)/;
const seenEnv = new Set();
for (const f of files) {
  const t = contents.get(f);
  const isEnvFile = /^\.env/.test(path.basename(f));
  if (!isEnvFile && sides.get(f) === 'server') continue;
  PUBLIC_PREFIX.lastIndex = 0;
  let m;
  while ((m = PUBLIC_PREFIX.exec(t))) {
    const full = m[0];
    const name = m[2];
    if (m[1] === 'PUBLIC_' && !['astro', 'sveltekit'].includes(stack.framework)) continue;
    if (SAFE_NAME.test(name) && !SECRET_NAME.test(name.replace(/PUBLISHABLE|ANON/g, ''))) continue;
    const key = full;
    if (seenEnv.has(key)) continue;
    if (SECRET_NAME.test(name)) {
      seenEnv.add(key);
      add('SEC-01', 'critical', `Secret exposed to the browser through ${full}`, {
        file: f, line: lineOf(t, m.index), evidence: full,
        detail: `Anything prefixed ${m[1]} is copied into the JavaScript every visitor downloads.`,
        fix: `Rename it without the ${m[1]} prefix, call the provider from a server route, and rotate the key.`,
      });
    } else if (/(API_KEY|_KEY$|TOKEN)/.test(name)) {
      seenEnv.add(key);
      add('SEC-01', 'medium', `${full} is public: check this key is meant to be`, {
        file: f, line: lineOf(t, m.index), evidence: full, confidence: 'lead',
        fix: 'If the provider says not to use this key in client code, move it server-side and rotate it.',
      });
    }
  }
}

// ---------- SEC-02 hardcoded secrets ----------
for (const f of files) {
  const t = contents.get(f);
  const base = path.basename(f);
  if (/\.(md)$/.test(base)) continue;
  if (/^\.env/.test(base)) continue; // env files are handled by SEC-03
  const s = sides.get(f) || side(f, t);
  const gemini = /generativelanguage|@google\/generative-ai|@google\/genai|gemini/i.test(t);
  for (const hit of findSecrets(t, { geminiContext: gemini })) {
    const clientish = s === 'client';
    let sev = hit.level;
    if (!clientish) sev = sev === 'critical' ? 'high' : sev === 'high' ? 'medium' : sev;
    add('SEC-02', sev, `${hit.name} hardcoded in ${clientish ? 'browser code' : 'source'}`, {
      file: f, line: lineOf(t, hit.index), evidence: redact(hit.match),
      confidence: s === 'unknown' ? 'likely' : 'confirmed',
      fix: 'Move it to a server-side env var and rotate the key: it is already in git history.',
    });
  }
}

// ---------- SEC-03 / SEC-06 env files and gitignore ----------
let tracked = [];
let isGit = false;
try {
  tracked = execFileSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n');
  isGit = true;
} catch {}
for (const t of tracked) {
  const b = path.basename(t);
  if (/^\.env(\.|$)/.test(b) && !/(example|sample|template|defaults?|dist)$/i.test(b)) {
    const text = read(path.join(ROOT, t));
    const secrets = findSecrets(text, { geminiContext: /GEMINI/i.test(text) });
    const secretNames = (text.match(/^\s*([A-Z0-9_]+)\s*=\s*\S+/gm) || []).filter((l) => SECRET_NAME.test(l.split('=')[0]));
    add('SEC-03', 'high', `${t} is committed to git`, {
      file: path.join(ROOT, t),
      evidence: secrets.length ? `${secrets.length} secret value(s), e.g. ${redact(secrets[0].match)}` : secretNames.length ? `${secretNames.length} secret-named variable(s)` : 'env file tracked',
      fix: `git rm --cached ${t}, add .env* (and !.env.example) to .gitignore, rotate every key in it.`,
    });
  }
}
const gi = read(path.join(ROOT, '.gitignore'));
if (isGit && !/^\s*\/?\.env/m.test(gi) && !/^\s*\*\.env|^\s*\.env\*/m.test(gi)) {
  add('SEC-06', 'medium', '.gitignore does not cover .env files', { fix: 'Add `.env*` and `!.env.example` to .gitignore.' });
}

// ---------- SEC-05 secrets in build output ----------
for (const d of BUILD_DIRS) {
  const dir = path.join(ROOT, d);
  if (!fs.existsSync(dir)) continue;
  for (const f of walkAll(dir)) {
    const t = read(f);
    const gemini = /generativelanguage\.googleapis\.com/.test(t);
    for (const hit of findSecrets(t, { geminiContext: gemini })) {
      if (hit.level !== 'critical' && hit.level !== 'high') continue;
      add('SEC-05', 'critical', `${hit.name} inside the built bundle (${d}/)`, {
        file: f, evidence: redact(hit.match),
        fix: 'Remove it from client code/env, rebuild, redeploy and rotate the key.',
      });
    }
  }
}

// ---------- DB: Supabase SQL ----------
const sqlFiles = files.filter((f) => f.endsWith('.sql')).sort(); // migrations apply in filename order
const policies = new Map(); // "name@table" -> pending finding (later drop policy removes it)
const buckets = new Map();
const definers = [];
const revoked = new Set();
const created = new Map(); // table -> {file, line}
const rlsOn = new Set();
const stripSql = (s) => s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const tname = (s) => s.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();
for (const f of sqlFiles) {
  const raw = contents.get(f);
  const t = stripSql(raw);
  for (const m of t.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi)) {
    const full = m[1].replace(/"/g, '');
    if (full.includes('.') && !/^public\./i.test(full)) continue;
    const n = tname(full);
    if (!created.has(n)) {
      const at = raw.search(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:"?public"?\\.)?"?${n}"?(?![\\w])`, 'i'));
      created.set(n, { file: f, line: at >= 0 ? lineOf(raw, at) : undefined });
    }
  }
  for (const m of t.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)\s+enable\s+row\s+level\s+security/gi)) rlsOn.add(tname(m[1]));
  for (const m of t.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi)) created.delete(tname(m[1]));

  // policies
  for (const stmt of t.split(';')) {
    const dp = stmt.match(/drop\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|\w+)\s+on\s+((?:"?[\w]+"?\.)?"?[\w]+"?)/i);
    if (dp) policies.delete(`${dp[1].replace(/"/g, '')}@${tname(dp[2])}`);
    const ub = stmt.match(/update\s+storage\.buckets\s+set\s+public\s*=\s*false\s+where\s+(?:id|name)\s*=\s*'([^']+)'/i);
    if (ub) buckets.delete(ub[1]);
    const pm = stmt.match(/create\s+policy\s+("[^"]+"|\w+)\s+on\s+((?:"?[\w]+"?\.)?"?[\w]+"?)([\s\S]*)/i);
    if (pm) {
      const rest = pm[3];
      const cmd = (rest.match(/\bfor\s+(all|select|insert|update|delete)\b/i) || [, 'all'])[1].toLowerCase();
      const to = (rest.match(/\bto\s+([\w,\s]+?)(?=\s+using|\s+with|\s*$)/i) || [, 'public'])[1].toLowerCase().trim();
      const openUsing = /using\s*\(\s*true\s*\)/i.test(rest);
      const openCheck = /with\s+check\s*\(\s*true\s*\)/i.test(rest);
      const key = `${pm[1].replace(/"/g, '')}@${tname(pm[2])}`;
      policies.delete(key);
      if (!openUsing && !openCheck) continue;
      const table = tname(pm[2]);
      const where = { file: f, line: lineOf(raw, raw.indexOf(pm[1])), evidence: `policy ${pm[1]} on ${table}: for ${cmd} to ${to} ${openUsing ? 'using (true)' : 'with check (true)'}` };
      const anonish = /public|anon/.test(to);
      if (cmd !== 'select') {
        if (anonish) policies.set(key, ['DB-02', 'critical', `Anyone can ${cmd === 'all' ? 'read and change' : cmd} rows in "${table}"`, { ...where, fix: `Replace true with a check like auth.uid() = user_id, in both using and with check.` }]);
        else policies.set(key, ['DB-02', 'high', `Any signed-in user can ${cmd === 'all' ? 'change' : cmd} every row in "${table}"`, { ...where, fix: 'Scope the policy to the row owner: auth.uid() = user_id.' }]);
      } else {
        policies.set(key, ['DB-02', 'medium', `"${table}" is readable by ${anonish ? 'anyone' : 'every signed-in user'}: confirm it is public data`, { ...where, confidence: 'lead', fix: 'If the table holds personal data, scope reads to the owner.' }]);
      }
    }
    // security definer functions: run with owner rights; public-schema ones are callable via rpc() by default
    const fn = stmt.match(/create\s+(?:or\s+replace\s+)?function\s+((?:"?[\w]+"?\.)?"?[\w]+"?)/i);
    if (fn && /security\s+definer/i.test(stmt)) {
      const full = fn[1].replace(/"/g, '');
      definers.push({ name: tname(full), full, isPublic: !full.includes('.') || /^public\./i.test(full), searchPath: /set\s+search_path/i.test(stmt),
        checksCaller: /auth\.uid\(\)|auth\.jwt\(\)|auth\.role\(\)/i.test(stmt), file: f, line: lineOf(raw, raw.indexOf(fn[0].slice(0, 30))) });
    }
    for (const m of stmt.matchAll(/revoke\s+(?:all|execute)[\s\S]*?on\s+function\s+((?:"?[\w]+"?\.)?"?[\w]+"?)[\s\S]*?from\s+([\w,\s]+)/gi)) {
      if (/public|anon/i.test(m[2])) revoked.add(tname(m[1].replace(/"/g, '')));
    }
    if (/insert\s+into\s+storage\.buckets/i.test(stmt) && /\btrue\b/i.test(stmt)) {
      const name = (stmt.match(/values\s*\(\s*'([^']+)'/i) || [, '?'])[1];
      buckets.set(name, ['DB-03', 'medium', `Storage bucket "${name}" may be public`, { file: f, confidence: 'lead', fix: 'Make it private and serve files through signed URLs unless it only holds public assets.' }]);
    }
    const g = stmt.match(/grant\s+([\w,\s]+)\s+on\s+(?:table\s+|all\s+tables\s+in\s+schema\s+)?([\w."]+)\s+to\s+[^;]*\banon\b/i);
    if (g && !/usage/i.test(g[1])) add('DB-07', 'medium', `${g[1].trim()} granted to anon on ${g[2]}`, { file: f, confidence: 'lead', fix: 'Remove the grant unless that object is meant to be public.' });
  }
}
for (const p of [...policies.values(), ...buckets.values()]) add(...p);
for (const d of definers) {
  const fix = "Add `set search_path = ''`, check auth.uid() inside, and `revoke execute on function ... from public, anon` unless it must be public.";
  if (d.isPublic && !revoked.has(d.name) && !d.checksCaller) {
    add('DB-06', 'high', `SECURITY DEFINER function ${d.full} runs with owner rights and anyone can call it through rpc()`, {
      file: d.file, line: d.line, confidence: 'lead', detail: `It never checks the caller${d.searchPath ? '' : ' and has no fixed search_path'}. Confirm what it does: anything that changes roles, credits or other users' rows is critical.`, fix });
  } else if (!d.searchPath) {
    add('DB-06', 'medium', `SECURITY DEFINER function ${d.full} has no fixed search_path`, { file: d.file, line: d.line, fix });
  }
}
for (const [table, loc] of created) {
  if (!rlsOn.has(table)) {
    add('DB-01', 'critical', `Table "${table}" has no Row Level Security`, {
      ...loc, evidence: `create table ${table} without enable row level security`,
      fix: `alter table public.${table} enable row level security; then add owner-scoped policies.`,
    });
  }
}
stack.supabaseTables = [...new Set([...created.keys()])];

// tables referenced from code (.from('x')) — used by the live probe
for (const f of codeFiles) {
  for (const m of contents.get(f).matchAll(/\.from\(\s*['"`]([\w-]+)['"`]\s*\)/g)) stack.supabaseTables.push(m[1]);
  for (const m of contents.get(f).matchAll(/collection\(\s*(?:\w+\s*,\s*)?['"`]([\w-]+)['"`]/g)) stack.firestoreCollections.push(m[1]);
}
stack.supabaseTables = [...new Set(stack.supabaseTables)].filter((t) => !/^(storage|auth)$/.test(t));
stack.firestoreCollections = [...new Set(stack.firestoreCollections)];
stack.supabaseMigrationsInRepo = sqlFiles.length > 0;

// storage buckets created in code
for (const f of codeFiles) {
  const t = contents.get(f);
  for (const m of t.matchAll(/createBucket\(\s*['"`]([\w-]+)['"`]\s*,\s*\{[^}]*public\s*:\s*true/g)) {
    add('DB-03', 'medium', `Storage bucket "${m[1]}" is created public`, { file: f, line: lineOf(t, m.index), confidence: 'lead', fix: 'Use a private bucket with signed URLs for anything user-uploaded.' });
  }
}

// ---------- DB-04 service key in browser code ----------
for (const f of codeFiles) {
  if (sides.get(f) !== 'client') continue;
  const t = contents.get(f);
  const m = t.match(/SERVICE_ROLE|service_role|sb_secret_|SUPABASE_SECRET|SUPABASE_SERVICE/);
  if (m) add('DB-04', 'critical', 'Supabase secret/service key referenced in browser code', {
    file: f, line: lineOf(t, m.index), evidence: m[0],
    fix: 'Use the publishable key in the browser. Move admin operations to a server route that checks the caller.',
  });
}

// ---------- DB-05 Firebase rules ----------
for (const f of files.filter((x) => /\.rules$/.test(x) || /database\.rules\.json$/.test(x))) {
  const t = contents.get(f);
  const checks = [
    [/allow\s+(read\s*,\s*write|write\s*,\s*read|write|create|update|delete)\s*:\s*if\s+true\s*;/i, 'critical', 'Firebase rules let anyone write'],
    [/allow\s+(read\s*,\s*write|write\s*,\s*read|read|write)\s*;/i, 'critical', 'Firebase rule allows access with no condition'],
    [/allow\s+read\s*:\s*if\s+true\s*;/i, 'high', 'Firebase rules let anyone read'],
    [/request\.time\s*<\s*timestamp\.date\(/i, 'critical', 'Firebase is still in test mode (open until a date)'],
    [/"\.(read|write)"\s*:\s*true/i, 'critical', 'Realtime Database rules are open'],
  ];
  let hit = false;
  for (const [re, sev, title] of checks) {
    const m = t.match(re);
    if (m) { hit = true; add('DB-05', sev, title, { file: f, line: lineOf(t, m.index), evidence: m[0], fix: 'Write per-collection rules that compare request.auth.uid to the document owner.' }); }
  }
  if (!hit && /match\s+\/\{document=\*\*\}[\s\S]{0,200}allow\s+[^;]*write[^;]*request\.auth\s*!=\s*null/i.test(t)) {
    add('DB-05', 'high', 'Any signed-in user can write every Firebase document', { file: f, fix: 'Replace the catch-all rule with per-collection owner checks.' });
  }
}

// ---------- AI-01 LLM from the browser ----------
const LLM_CLIENT = /from\s+['"](openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|groq-sdk|replicate|cohere-ai)['"]|dangerouslyAllowBrowser\s*:\s*true|['"`]https:\/\/(api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|openrouter\.ai\/api)/;
for (const f of codeFiles) {
  if (sides.get(f) !== 'client') continue;
  const t = contents.get(f);
  const m = t.match(LLM_CLIENT);
  if (m) add('AI-01', 'critical', 'AI provider called directly from the browser', {
    file: f, line: lineOf(t, m.index), evidence: m[0].slice(0, 80),
    fix: 'Call the model from a server route that checks the user and rate-limits; rotate the key.',
  });
}

// ---------- server routes: AUTH-01, API-03 ----------
const ROUTE_FILE = /(^|\/)(app\/.*\/route\.[jt]s|pages\/api\/.*\.[jt]sx?|api\/.*\.[jt]s|supabase\/functions\/[^/]+\/index\.[jt]s|netlify\/functions\/.*\.[jt]s|functions\/.*\.[jt]s)$/;
const EXPRESS_ROUTE = /\b(app|router|server)\.(get|post|put|patch|delete)\(\s*['"`]/;
const AUTH_SIGNAL = /getUser|getSession|getServerSession|auth\(\)|currentUser|verifyIdToken|jwt\.verify|jwtVerify|clerk|requireAuth|withAuth|isAuthenticated|passport|authorization|Authorization|supabase\.auth|auth\.uid|getToken|validateRequest|lucia|session\b|ensureAuth|authenticate|x-api-key|timingSafeEqual/;
const routes = codeFiles.filter((f) => ROUTE_FILE.test(rel(f)) || (EXPRESS_ROUTE.test(contents.get(f)) && sides.get(f) !== 'client'));
let serverLlm = false;
let authRoutes = false;
for (const f of routes) {
  const t = contents.get(f);
  const r = rel(f);
  const usesSecret = /SERVICE_ROLE|service_role|sb_secret_|SUPABASE_SECRET|SUPABASE_SERVICE/.test(t);
  const isWebhook = /webhook/i.test(r) || /webhook/i.test(t.slice(0, 2000));
  if (/openai|anthropic|generativelanguage|@google\/gen|groq|streamText|generateText|chat\.completions|messages\.create/i.test(t)) serverLlm = true;
  if (/(login|signin|sign-in|signup|sign-up|register|reset-password|forgot|otp|verify)/i.test(r)) authRoutes = true;

  if (/stripe/i.test(t) && isWebhook && !/constructEvent(Async)?\(/.test(t)) {
    add('API-03', 'high', 'Stripe webhook does not verify the signature', { file: f, fix: 'Use stripe.webhooks.constructEvent(rawBody, sig, STRIPE_WEBHOOK_SECRET) before trusting the event.' });
  } else if (isWebhook && !/signature|verify|hmac|svix|constructEvent|timingSafeEqual|x-hub-signature/i.test(t)) {
    add('API-03', 'high', 'Webhook endpoint with no visible signature check', { file: f, confidence: 'lead', fix: "Verify the provider's signature header before acting on the payload." });
  }
  if (!isWebhook && !AUTH_SIGNAL.test(t) && /(insert|update|upsert|delete|\.rpc\(|create|destroy|save\(|POST|PUT|PATCH|DELETE)/.test(t)) {
    if (usesSecret) add('AUTH-01', 'high', 'Route uses the Supabase secret key but never checks who is calling', { file: f, fix: 'Check the session first, then scope every query to that user. The secret key skips RLS.' });
    else add('AUTH-01', 'medium', 'Route changes data with no visible auth check', { file: f, confidence: 'lead', fix: 'Read the session and reject anonymous callers unless the route is public on purpose.' });
  }
  if (/(debug|seed|test-only|backdoor|reset-db|dev-only)/i.test(r)) add('WEB-02', 'low', `Debug/seed route reachable: ${r}`, { file: f, confidence: 'lead', fix: 'Delete it or guard it behind an env check and admin auth.' });
}
if (!serverLlm) serverLlm = codeFiles.some((f) => sides.get(f) !== 'client' && /(chat\.completions\.create|messages\.create|generateContent\(|streamText\(|generateText\()/.test(contents.get(f)));

// ---------- API-01 rate limiting ----------
const rlInCode = codeFiles.some((f) => /ratelimit|rateLimit|rate-limit|RateLimiter|slowapi|limiter\.|throttle/i.test(contents.get(f)));
const rlInConfig = files.some((f) => /(vercel\.json|netlify\.toml|wrangler\.toml|firebase\.json)$/.test(f) && /ratelimit|rate_limit|rateLimit/i.test(contents.get(f)));
if (!stack.rateLimiter.length && !rlInCode && !rlInConfig) {
  if (serverLlm) add('API-01', 'high', 'AI endpoints have no rate limiting: one script can run up your bill', { fix: 'Add per-user and per-IP limits (e.g. @upstash/ratelimit) and a monthly spend cap at the provider.' });
  else if (authRoutes || routes.length) add('API-01', 'medium', 'No rate limiting on any endpoint', { fix: 'Rate-limit auth, signup and write endpoints.' });
}

// ---------- API-02 CORS, API-04 SQL, WEB-01 XSS ----------
for (const f of codeFiles) {
  const t = contents.get(f);
  const s = sides.get(f);
  if (s !== 'client') {
    const c1 = t.match(/Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]/);
    const c2 = t.match(/cors\(\s*\)|origin\s*:\s*(['"]\*['"]|true)\b/);
    const m = c1 || c2;
    if (m) {
      const creds = /credentials\s*:\s*true|Allow-Credentials['"]?\s*[:,]\s*['"]?true/.test(t);
      add('API-02', creds ? 'high' : 'medium', creds ? 'CORS allows any origin with credentials' : 'CORS allows any origin', { file: f, line: lineOf(t, m.index), evidence: m[0], fix: 'List your real origins explicitly.' });
    }
    const sq = t.match(/`[^`]*\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^`]*\$\{(?!\s*(table|schema|columns?)\b)[^`]*`/i) || t.match(/['"]\s*(SELECT|INSERT|UPDATE|DELETE)\b[^'"]*['"]\s*\+\s*\w/i);
    if (sq && /req\.|request\.|params|body|query|searchParams|input/.test(t)) {
      add('API-04', 'high', 'SQL built from a string with interpolated values', { file: f, line: lineOf(t, sq.index), evidence: sq[0].slice(0, 90), confidence: 'lead', fix: 'Use parameters ($1, ?) or the query builder.' });
    }
  }
  const x = t.match(/dangerouslySetInnerHTML|\.innerHTML\s*=|v-html=|\{@html\s/);
  if (x && !/DOMPurify|sanitize|xss\(|isomorphic-dompurify|rehype-sanitize/i.test(t)) {
    add('WEB-01', 'medium', 'HTML rendered without sanitising', { file: f, line: lineOf(t, x.index), evidence: x[0], confidence: 'lead', fix: 'Sanitise with DOMPurify, or render as text.' });
  }
}

// ---------- WEB-03 source maps ----------
for (const f of files.filter((x) => /(next|vite)\.config\.[mc]?[jt]s$/.test(x))) {
  const t = contents.get(f);
  const m = t.match(/productionBrowserSourceMaps\s*:\s*true|sourcemap\s*:\s*true/);
  if (m) add('WEB-03', 'low', 'Production source maps are enabled', { file: f, line: lineOf(t, m.index), evidence: m[0], fix: 'Turn them off, or upload them to your error tracker without serving them.' });
}

// ---------- DEP-02 lockfile ----------
if (Object.keys(deps).length && !stack.lockfile) add('DEP-02', 'low', 'No lockfile committed', { fix: 'Commit package-lock.json / pnpm-lock.yaml so installs are reproducible.' });

// ---------- write ----------
const result = {
  tool: TOOL, kind: 'scan', scannedAt: new Date().toISOString(), root: ROOT,
  stack, stats: { filesScanned: files.length, codeFiles: codeFiles.length, routes: routes.length, sqlFiles: sqlFiles.length, git: isGit },
  findings,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
// keep the results out of git
const ig = path.join(path.dirname(OUT), '.gitignore');
if (!fs.existsSync(ig)) fs.writeFileSync(ig, '*\n');

const count = (sev) => findings.filter((f) => f.severity === sev).length;
const leads = findings.filter((f) => f.confidence === 'lead').length;
console.log(`Ship or Sink scan: ${files.length} files, stack=${stack.framework}${stack.supabase ? '+supabase' : ''}${stack.firebase ? '+firebase' : ''}${stack.llm.length ? '+ai' : ''} (built with: ${stack.builder})`);
console.log(`critical ${count('critical')} · high ${count('high')} · medium ${count('medium')} · low ${count('low')} · ${leads} lead(s) to verify`);
console.log(`Results: ${path.relative(process.cwd(), OUT) || OUT}`);
