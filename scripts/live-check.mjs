#!/usr/bin/env node
// Ship or Sink: checks on the deployed app. Only run against a site the user owns.
// Read-only: GET/HEAD requests only. Never writes, never prints row values.
// Usage: node live-check.mjs https://myapp.com [--scan .ship-or-sink/scan.json] [--probe-data] [--out .ship-or-sink/live.json]

import fs from 'node:fs';
import path from 'node:path';
import { TOOL, findSecrets, redact, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const target = args._[0];
if (!target || !/^https?:\/\//.test(target)) {
  console.error('Usage: node live-check.mjs https://your-app.com [--scan path] [--probe-data] [--out path]');
  process.exit(2);
}
const base = new URL(target);
const OUT = path.resolve(args.out || '.ship-or-sink/live.json');
const scan = args.scan && fs.existsSync(args.scan) ? JSON.parse(fs.readFileSync(args.scan, 'utf8')) : null;
const UA = `${TOOL.name}/${TOOL.version} (pre-launch self-check)`;

const findings = [];
const uid = {};
function add(check, severity, title, extra = {}) {
  uid[check] = (uid[check] || 0) + 1;
  findings.push({ uid: `${check}#${uid[check]}`, check, severity, title, confidence: 'confirmed', source: 'live', ...extra });
}

async function get(url, opts = {}) {
  try {
    const res = await fetch(url, { redirect: 'follow', ...opts, headers: { 'user-agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(15000) });
    const body = opts.method === 'HEAD' ? '' : await res.text();
    return { status: res.status, headers: res.headers, body, url: res.url };
  } catch (e) {
    return { status: 0, error: String(e.message || e), headers: new Headers(), body: '' };
  }
}

const notes = [];

// 1. page + headers
const page = await get(base.href);
if (!page.status) {
  console.error(`Could not reach ${base.href}: ${page.error}`);
  process.exit(1);
}
const h = page.headers;
const missing = [];
const csp = h.get('content-security-policy') || '';
if (!csp) missing.push('Content-Security-Policy');
if (base.protocol === 'https:' && !h.get('strict-transport-security')) missing.push('Strict-Transport-Security');
if (!h.get('x-content-type-options')) missing.push('X-Content-Type-Options');
if (!h.get('x-frame-options') && !/frame-ancestors/i.test(csp)) missing.push('X-Frame-Options / frame-ancestors');
if (missing.length) add('LIVE-03', missing.length >= 3 ? 'medium' : 'low', `Missing security headers: ${missing.join(', ')}`, {
  fix: 'Set them in your host config (vercel.json headers, netlify _headers, next.config headers()).',
});

// 2. collect same-origin scripts (and one level of imports/chunks referenced in them)
const scriptUrls = new Set();
for (const m of page.body.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) scriptUrls.add(new URL(m[1], page.url).href);
for (const m of page.body.matchAll(/<link[^>]+rel=["'](?:modulepreload|preload)["'][^>]+href=["']([^"']+\.m?js[^"']*)["']/gi)) scriptUrls.add(new URL(m[1], page.url).href);
const sameSite = (u) => { try { const x = new URL(u); return x.hostname === base.hostname || x.hostname.endsWith('.' + base.hostname); } catch { return false; } };
const bundles = [];
const queue = [...scriptUrls].filter(sameSite);
const seen = new Set();
while (queue.length && bundles.length < 60) {
  const u = queue.shift();
  if (seen.has(u)) continue;
  seen.add(u);
  const r = await get(u);
  if (r.status !== 200) continue;
  bundles.push({ url: u, body: r.body });
  for (const m of r.body.matchAll(/["'`]((?:\.{0,2}\/)?[\w./-]*?(?:assets|_next\/static|static\/js|chunks)\/[\w./-]+\.m?js)["'`]/g)) {
    try { const nu = new URL(m[1], u).href; if (sameSite(nu) && !seen.has(nu)) queue.push(nu); } catch {}
  }
}
const allText = page.body + '\n' + bundles.map((b) => b.body).join('\n');

// 3. secrets in served JS
const geminiCtx = /generativelanguage\.googleapis\.com/.test(allText);
const reported = new Set();
for (const src of [{ url: page.url, body: page.body }, ...bundles]) {
  for (const hit of findSecrets(src.body, { geminiContext: geminiCtx })) {
    if (!['critical', 'high'].includes(hit.level)) continue;
    if (reported.has(hit.match)) continue;
    reported.add(hit.match);
    add('LIVE-01', 'critical', `${hit.name} is served to every visitor`, { evidence: redact(hit.match), detail: `in ${new URL(src.url).pathname}`,
      fix: 'Move the call server-side, redeploy, and rotate the key now: assume it has been copied.' });
  }
}

// 4. source maps
for (const b of bundles.slice(0, 10)) {
  const m = b.body.match(/\/\/[#@]\s*sourceMappingURL=([^\s]+\.map)/);
  if (!m) continue;
  const r = await get(new URL(m[1], b.url).href, { method: 'HEAD' });
  if (r.status === 200) { add('LIVE-05', 'low', 'Source maps are publicly served', { detail: new URL(m[1], b.url).pathname, fix: 'Stop serving .map files in production.' }); break; }
}

// 5. exposed files
for (const p of ['/.env', '/.env.local', '/.env.production', '/.git/config']) {
  const r = await get(new URL(p, base).href);
  if (r.status !== 200) continue;
  const looksEnv = p.startsWith('/.env') && /^[A-Z][A-Z0-9_]*\s*=/m.test(r.body) && !/<html|<!doctype/i.test(r.body);
  const looksGit = p === '/.git/config' && /\[core\]/.test(r.body);
  if (looksEnv || looksGit) add('LIVE-02', 'critical', `${p} is downloadable`, { detail: looksEnv ? `${(r.body.match(/^[A-Z][A-Z0-9_]*\s*=/gm) || []).length} variables` : 'git config exposed (the whole repo may be downloadable)',
    fix: 'Block dotfiles at the host, remove the file from the deploy, rotate everything in it.' });
}

// 6. data probe (opt-in): can the public key read tables?
const SENSITIVE_COL = /(email|phone|mobile|address|password|pass_hash|token|secret|ssn|aadhaar|pan|dob|birth|salary|card|iban|account|ip_address|location|lat|lng|full_name|first_name|last_name|stripe|customer|payment|invoice|message|note)/i;
// --supabase-url covers self-hosted Supabase and custom domains.
const sbUrl = (typeof args['supabase-url'] === 'string' && args['supabase-url'].replace(/\/$/, '')) || (allText.match(/https:\/\/([a-z0-9]{20})\.supabase\.co/) || [])[0];
const sbKey = (allText.match(/\bsb_publishable_[A-Za-z0-9_-]{16,}/) || allText.match(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/) || [])[0];
const fbProject = (allText.match(/projectId["']?\s*[:=]\s*["']([a-z0-9-]{4,})["']/) || [])[1];
const fbKey = (allText.match(/\bAIza[0-9A-Za-z_-]{35}\b/) || [])[0];

if (args['probe-data']) {
  if (sbUrl && sbKey) {
    const tables = new Set(scan?.stack?.supabaseTables || []);
    for (const m of allText.matchAll(/\.from\(\s*["'`]([\w-]+)["'`]\s*\)/g)) tables.add(m[1]);
    for (const m of allText.matchAll(/\/rest\/v1\/([\w-]+)/g)) tables.add(m[1]);
    const probed = [];
    for (const t of [...tables].slice(0, 40)) {
      const r = await get(`${sbUrl}/rest/v1/${encodeURIComponent(t)}?select=*&limit=1`, { headers: { apikey: sbKey, authorization: `Bearer ${sbKey}`, accept: 'application/json' } });
      let rows = null;
      try { rows = JSON.parse(r.body); } catch {}
      probed.push({ table: t, status: r.status, readable: r.status === 200 && Array.isArray(rows) && rows.length > 0 });
      if (r.status === 200 && Array.isArray(rows) && rows.length > 0) {
        const cols = Object.keys(rows[0]);
        const sensitive = cols.filter((c) => SENSITIVE_COL.test(c));
        add('LIVE-04', sensitive.length ? 'critical' : 'high', `Anyone can read the "${t}" table with your public key`, {
          detail: `columns returned: ${cols.slice(0, 15).join(', ')}${cols.length > 15 ? '…' : ''}`, evidence: sensitive.length ? `personal-looking columns: ${sensitive.join(', ')}` : undefined,
          fix: `Enable RLS on ${t} and add a select policy scoped to auth.uid(). Values were not recorded.`,
        });
      }
    }
    notes.push(`Supabase probe: ${probed.length} table(s) tried, ${probed.filter((p) => p.readable).length} readable without login.`);
    if (!probed.length) notes.push('Supabase found but no table names were discovered; run the scan first and pass --scan.');
  } else notes.push('No Supabase URL + public key found in the served JavaScript.');

  if (fbProject && fbKey) {
    const cols = [...new Set(scan?.stack?.firestoreCollections || [])];
    for (const m of allText.matchAll(/collection\(\s*(?:\w+\s*,\s*)?["'`]([\w-]+)["'`]/g)) cols.push(m[1]);
    let n = 0;
    for (const c of [...new Set(cols)].slice(0, 30)) {
      n++;
      const r = await get(`https://firestore.googleapis.com/v1/projects/${fbProject}/databases/(default)/documents/${encodeURIComponent(c)}?pageSize=1&key=${fbKey}`);
      let j = null;
      try { j = JSON.parse(r.body); } catch {}
      if (r.status === 200 && j?.documents?.length) {
        const fields = Object.keys(j.documents[0].fields || {});
        const sensitive = fields.filter((f) => SENSITIVE_COL.test(f));
        add('LIVE-04', sensitive.length ? 'critical' : 'high', `Anyone can read the "${c}" Firestore collection`, {
          detail: `fields returned: ${fields.slice(0, 15).join(', ')}`, evidence: sensitive.length ? `personal-looking fields: ${sensitive.join(', ')}` : undefined,
          fix: 'Restrict reads in firestore.rules to the document owner. Values were not recorded.',
        });
      }
    }
    notes.push(`Firestore probe: ${n} collection(s) tried.`);
  }
} else if (sbUrl || fbProject) {
  notes.push('A Supabase/Firebase backend was found. Re-run with --probe-data (user permission required) to test whether tables are readable without login.');
}

const result = {
  tool: TOOL, kind: 'live', checkedAt: new Date().toISOString(), target: base.origin,
  stats: { bundles: bundles.length, status: page.status, supabase: !!sbUrl, firebase: !!fbProject, probed: !!args['probe-data'] },
  notes, findings,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
const c = (s) => findings.filter((f) => f.severity === s).length;
console.log(`Live check of ${base.origin}: ${bundles.length} script(s) read`);
console.log(`critical ${c('critical')} · high ${c('high')} · medium ${c('medium')} · low ${c('low')}`);
for (const n of notes) console.log('- ' + n);
console.log(`Results: ${path.relative(process.cwd(), OUT) || OUT}`);
