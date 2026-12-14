#!/usr/bin/env node
// Self-test: builds two deliberately broken sample apps and one clean app in a temp folder,
// scans them, and checks the expected findings appear (and none appear in the clean app).
// Fake keys are generated at run time so no key-shaped strings live in the repo.
// Usage: node tests/run.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCAN = path.join(HERE, '..', 'scripts', 'scan.mjs');
const SCORE = path.join(HERE, '..', 'scripts', 'scorecard.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-or-sink-test-'));

const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
let seed = 42;
const rnd = (n) => Array.from({ length: n }, () => chars[(seed = (seed * 1103515245 + 12345) % 2 ** 31) % chars.length]).join('');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role, iat: 1700000000 })}.${rnd(43)}`;
const ANON = jwt('anon');
const SVC = jwt('service_role');
const OPENAI = ['sk', 'proj', rnd(48)].join('-');
const STRIPE = ['sk', 'live', rnd(30)].join('_');

const apps = {
  'vite-supabase': {
    'package.json': JSON.stringify({ dependencies: { react: '18', vite: '5', '@supabase/supabase-js': '2', openai: '4' }, devDependencies: { 'lovable-tagger': '1' } }),
    '.gitignore': 'node_modules\n',
    '.env': `VITE_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co\nVITE_SUPABASE_ANON_KEY=${ANON}\nVITE_OPENAI_API_KEY=${OPENAI}\n`,
    'src/lib/ai.ts': "import OpenAI from 'openai'\nexport const ai = new OpenAI({ apiKey: import.meta.env.VITE_OPENAI_API_KEY, dangerouslyAllowBrowser: true })\n",
    'src/pages/Admin.tsx': `import { createClient } from '@supabase/supabase-js'\nexport const admin = createClient('https://abcdefghijklmnopqrst.supabase.co', '${SVC}')\n`,
    'src/lib/adminClient.ts': "export const admin = createClient(url, import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY)\n",
    'src/components/Note.tsx': 'export const Note = ({ html }) => <div dangerouslySetInnerHTML={{ __html: html }} />\n',
    'dist/assets/index.js': `const k="${OPENAI}";`,
    'supabase/migrations/1_init.sql': [
      'create table public.profiles (id uuid primary key, email text, role text);',
      'alter table public.profiles enable row level security;',
      'create policy "anyone can update" on public.profiles for update using (true);',
      'create table public.tasks (id serial primary key, user_id uuid);',
      "create or replace function public.make_admin(uid uuid) returns void language sql security definer as $$ update profiles set role='admin' where id = uid $$;",
      "insert into storage.buckets (id, name, public) values ('invoices', 'invoices', true);",
    ].join('\n'),
  },
  'next-stripe-ai': {
    'package.json': JSON.stringify({ dependencies: { next: '15', stripe: '16', ai: '4', '@supabase/supabase-js': '2' } }),
    'package-lock.json': '{}',
    '.gitignore': '.env*\n',
    'next.config.js': 'module.exports = { productionBrowserSourceMaps: true }\n',
    'app/api/chat/route.ts': "import { streamText } from 'ai'\nexport async function POST(req: Request) { const { messages } = await req.json(); return streamText({ messages }).toDataStreamResponse() }\n",
    'app/api/stripe/webhook/route.ts': "import Stripe from 'stripe'\nexport async function POST(req: Request) { const event = await req.json(); return new Response('ok') }\n",
    'app/api/invoices/[id]/route.ts': "const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)\nexport async function DELETE(req: Request, { params }) { await db.from('invoices').delete().eq('id', params.id) }\n",
    'app/api/search/route.ts': "export async function GET(req: Request) { const q = new URL(req.url).searchParams.get('q'); return sql.unsafe(`SELECT * FROM t WHERE x LIKE '%${q}%'`) }\n",
    'lib/stripe.ts': `export const KEY = '${STRIPE}'\n`,
    'firestore.rules': "rules_version = '2';\nservice cloud.firestore { match /databases/{db}/documents { match /{document=**} { allow read, write: if request.time < timestamp.date(2027, 1, 1); } } }\n",
  },
  clean: {
    'package.json': JSON.stringify({ dependencies: { next: '15', '@supabase/ssr': '1', '@upstash/ratelimit': '2' } }),
    'pnpm-lock.yaml': 'lockfileVersion: 9',
    '.gitignore': '.env*\n',
    '.env.example': 'NEXT_PUBLIC_SUPABASE_URL=\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\nOPENAI_API_KEY=\n',
    'supabase/migrations/1.sql': 'create table public.notes (id serial primary key, user_id uuid not null);\nalter table public.notes enable row level security;\ncreate policy "own" on public.notes for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);\n',
    'app/api/notes/route.ts': "export async function POST(req: Request) { const { data: { user } } = await supabase.auth.getUser(); if (!user) return new Response('no', { status: 401 }); await ratelimit.limit(user.id); await supabase.from('notes').insert({ user_id: user.id }) }\n",
    'app/page.tsx': "export default function P() { return <main className='sk-loading-spinner-container-wrapper-large' /> }\n",
  },
};

const expected = {
  'vite-supabase': ['SEC-01', 'SEC-02', 'SEC-03', 'SEC-05', 'SEC-06', 'DB-01', 'DB-02', 'DB-03', 'DB-04', 'DB-06', 'AI-01', 'WEB-01', 'DEP-02'],
  'next-stripe-ai': ['SEC-02', 'AUTH-01', 'API-01', 'API-03', 'API-04', 'DB-05', 'WEB-03'],
  clean: [],
};

let failed = 0;
for (const [name, files] of Object.entries(apps)) {
  const dir = path.join(tmp, name);
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir });
  } catch { console.log(`  (git not available: SEC-03/SEC-06 checks will be skipped for ${name})`); }
  execFileSync(process.execPath, [SCAN, dir], { stdio: 'ignore' });
  const res = JSON.parse(fs.readFileSync(path.join(dir, '.ship-or-sink', 'scan.json'), 'utf8'));
  const got = new Set(res.findings.map((f) => f.check));
  const missing = expected[name].filter((c) => !got.has(c));
  const extra = name === 'clean' ? [...got] : [];
  const ok = !missing.length && !extra.length;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${res.findings.length} finding(s)${missing.length ? ` · missing ${missing.join(', ')}` : ''}${extra.length ? ` · unexpected ${extra.join(', ')}` : ''}`);
  // no secret should ever be written in full
  const raw = fs.readFileSync(path.join(dir, '.ship-or-sink', 'scan.json'), 'utf8');
  if ([OPENAI, STRIPE, SVC].some((s) => raw.includes(s))) { failed++; console.log(`FAIL ${name}: a full secret appears in scan.json`); }
  execFileSync(process.execPath, [SCORE, '--dir', path.join(dir, '.ship-or-sink')], { stdio: 'ignore' });
  const html = fs.readFileSync(path.join(dir, '.ship-or-sink', 'scorecard.html'), 'utf8');
  if (/supabase\/migrations|profiles|invoices/.test(html)) { failed++; console.log(`FAIL ${name}: the shareable card leaks finding details`); }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} problem(s)` : '\nAll good.');
process.exit(failed ? 1 : 0);
