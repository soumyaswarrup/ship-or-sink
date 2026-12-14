#!/usr/bin/env node
// Ship or Sink: merge scan + live + agent review into a report and a shareable scorecard.
// Usage: node scorecard.mjs [--dir .ship-or-sink] [--name "My App"] [--previous old-results.json]
// Reads   <dir>/scan.json, <dir>/live.json (optional), <dir>/review.json (optional)
// Writes  <dir>/report.md, <dir>/scorecard.html, <dir>/results.json

import fs from 'node:fs';
import path from 'node:path';
import { TOOL, CATEGORIES, SEV_ORDER, score, verdictFor, grade, category, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const DIR = path.resolve(args.dir || '.ship-or-sink');
const load = (f) => { const p = path.join(DIR, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; };
const scan = load('scan.json');
const live = load('live.json');
const review = load('review.json') || {};
const prevPath = typeof args.previous === 'string' ? path.resolve(args.previous) : path.join(DIR, 'previous-results.json');
const previous = fs.existsSync(prevPath) ? JSON.parse(fs.readFileSync(prevPath, 'utf8')) : null;
const liveStale = live && scan && live.checkedAt < scan.scannedAt && !args['keep-live'];
if (liveStale) console.warn('Warning: live.json is older than scan.json. Re-run live-check after deploying fixes, or pass --keep-live to use it anyway. Ignoring it for now.');
if (!scan && !live) { console.error(`Nothing to score: no scan.json or live.json in ${DIR}`); process.exit(2); }

const confirmed = new Set(review.confirmed || []);
const dismissed = new Map((review.dismissed || []).map((d) => [typeof d === 'string' ? d : d.uid, typeof d === 'string' ? '' : d.reason || '']));
const all = [...(scan?.findings || []), ...(liveStale ? [] : live?.findings || [])];
(review.added || []).forEach((f, i) => all.push({ uid: f.uid || `${f.check}#r${i + 1}`, confidence: 'confirmed', source: 'review', ...f }));
for (const f of all) if (review.severity?.[f.uid]) f.severity = review.severity[f.uid];

const counted = all.filter((f) => !dismissed.has(f.uid) && (f.confidence !== 'lead' || confirmed.has(f.uid)));
const unverified = all.filter((f) => f.confidence === 'lead' && !confirmed.has(f.uid) && !dismissed.has(f.uid));
const sorted = (arr) => [...arr].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.check.localeCompare(b.check));

const s = score(counted);
const verdict = verdictFor(s.overall, counted);
const g = grade(s.overall);
const n = (sev, arr = counted) => arr.filter((f) => f.severity === sev).length;
const project = args.name || review.project || (scan?.root ? path.basename(scan.root) : live?.target) || 'this app';

const results = {
  tool: TOOL, generatedAt: new Date().toISOString(), project, verdict, score: s.overall, grade: g, categories: s.categories,
  counts: Object.fromEntries(SEV_ORDER.map((x) => [x, n(x)])),
  checks: [...new Set(counted.map((f) => f.check))],
  fingerprints: counted.map((f) => `${f.check}|${f.file || ''}|${f.title}`),
};

// before/after
let delta = null;
if (previous && typeof previous.score === 'number') {
  const nowFp = new Set(results.fingerprints);
  const fixed = (previous.fingerprints || []).filter((fp) => !nowFp.has(fp)).length;
  delta = { from: previous.score, fromVerdict: previous.verdict, to: s.overall, fixed,
    fixedCritical: Math.max(0, (previous.counts?.critical || 0) - results.counts.critical),
    fixedHigh: Math.max(0, (previous.counts?.high || 0) - results.counts.high) };
  results.delta = delta;
}

// ---------- report.md ----------
const sevLabel = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW', info: 'INFO' };
const loc = (f) => (f.file ? `\`${f.file}${f.line ? ':' + f.line : ''}\`` : f.source === 'live' ? 'live site' : 'project-wide');
const item = (f) => {
  const lines = [`- **[${sevLabel[f.severity]}] ${f.title}** · ${f.check} · ${loc(f)}`];
  if (f.evidence) lines.push(`  - Evidence: \`${String(f.evidence).replace(/`/g, "'")}\``);
  if (f.detail) lines.push(`  - ${f.detail}`);
  if (f.fix) lines.push(`  - Fix: ${f.fix}`);
  return lines.join('\n');
};
const verdictLine = {
  SINK: 'Do not launch yet. At least one problem lets a stranger read or change data, or spend your money.',
  'PATCH FIRST': 'Close to ready. Fix the high-severity items before you announce.',
  SHIP: 'No launch-blocking problems found. Ship it, and keep re-running this before big releases.',
};
const stackBits = scan ? [scan.stack.framework, scan.stack.supabase && 'Supabase', scan.stack.firebase && 'Firebase', scan.stack.stripe && 'Stripe',
  scan.stack.llm.length && `AI (${scan.stack.llm.join(', ')})`].filter(Boolean).join(' · ') : '';
const secretFindings = counted.filter((f) => /^(SEC-0[1235]|LIVE-0[12]|AI-01|DB-04)$/.test(f.check));

let md = `# Ship or Sink: ${project}\n\n`;
md += `## ${verdict === 'SHIP' ? '🚢' : verdict === 'SINK' ? '🕳️' : '🛠️'} ${verdict} · ${s.overall}/100 (grade ${g})\n\n${verdictLine[verdict]}\n\n`;
if (delta) md += `Last run: ${delta.from}/100 (${delta.fromVerdict}). Now: ${delta.to}/100. ${delta.fixed} issue(s) fixed since then.\n\n`;
md += `| Critical | High | Medium | Low | Not verified |\n|---|---|---|---|---|\n| ${n('critical')} | ${n('high')} | ${n('medium')} | ${n('low')} | ${unverified.length} |\n\n`;
if (stackBits) md += `Stack: ${stackBits}${scan.stack.builder !== 'unknown' ? ` · built with ${scan.stack.builder}` : ''}\n\n`;
if (secretFindings.length) {
  md += `## Rotate these keys today\nFixing the code does not un-leak a key. Anything below has been in your repo or your bundle, so create a new key at the provider and delete the old one:\n\n`;
  md += [...new Set(secretFindings.map((f) => `- ${f.title}${f.evidence ? ` (\`${f.evidence}\`)` : ''}`))].join('\n') + '\n\n';
}
const blockers = sorted(counted.filter((f) => ['critical', 'high'].includes(f.severity)));
const soon = sorted(counted.filter((f) => f.severity === 'medium'));
const hygiene = sorted(counted.filter((f) => ['low', 'info'].includes(f.severity)));
md += `## Fix before launch\n${blockers.length ? blockers.map(item).join('\n') : '_Nothing critical or high._'}\n\n`;
if (soon.length) md += `## Fix soon\n${soon.map(item).join('\n')}\n\n`;
if (hygiene.length) md += `## Hygiene\n${hygiene.map(item).join('\n')}\n\n`;
if (unverified.length) md += `## Not verified (not scored)\nThe scanner flagged these but nobody confirmed them yet. Check each one.\n\n${sorted(unverified).map(item).join('\n')}\n\n`;
if (dismissed.size) md += `## Dismissed after review\n${[...dismissed].map(([u, r]) => `- ${u}${r ? `: ${r}` : ''}`).join('\n')}\n\n`;

md += `## What was checked\n`;
const cov = [];
if (scan) cov.push(`Code: ${scan.stats.filesScanned} files, ${scan.stats.routes} server route(s), ${scan.stats.sqlFiles} SQL file(s).`);
if (scan?.stack?.supabase && !scan.stack.supabaseMigrationsInRepo) cov.push('Supabase is used but no migrations are in the repo, so Row Level Security could only be checked on the live app (or in Supabase Security Advisor).');
if (liveStale) cov.push('Live site: the last live check predates this scan, so it was left out. Re-run it after deploying.');
else if (live) cov.push(`Live site: ${live.target}, ${live.stats.bundles} script(s) read${live.stats.probed ? ', public-key data probe run (read-only, no values stored)' : ', no data probe'}.`);
else cov.push('Live site: not checked. Run the live check against your deployed URL for the strongest signal.');
for (const note of [...(liveStale ? [] : live?.notes || []), ...(review.notes || [])]) cov.push(note);
md += cov.map((c) => `- ${c}`).join('\n') + '\n\n';
md += `Not covered: business-logic flaws, payment flows end to end, infrastructure outside the repo, and anything that needs an attacker to actually try. A clean score means none of the common launch mistakes were found, not that the app can't be broken.\n\n`;
md += `---\nChecked with [Ship or Sink](${TOOL.repo}) v${TOOL.version}, a free skill by ${TOOL.by}. Want proof of what an attacker can actually reach? [${TOOL.pentest.name}](${TOOL.pentest.url}) runs AI pentests on your live app.\n`;

// ---------- scorecard.html (shareable: no finding details) ----------
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const theme = { SHIP: ['#22c55e', '#052e1a'], 'PATCH FIRST': ['#f59e0b', '#2e1f05'], SINK: ['#ef4444', '#2e0909'] }[verdict];
const shownCats = ['SEC', 'DB', 'AUTH', 'API', 'AI', 'WEB'].filter((c) => c !== 'AI' || scan?.stack?.llm?.length || counted.some((f) => category(f.check) === 'AI'));
const bars = shownCats.map((c, i) => {
  const v = c === 'SEC' ? Math.min(s.categories.SEC, s.categories.LIVE ?? 100) : s.categories[c];
  const y = 250 + i * 52;
  const col = v >= 80 ? '#22c55e' : v >= 50 ? '#f59e0b' : '#ef4444';
  return `<text x="700" y="${y}" class="lbl">${CATEGORIES[c]}</text>
  <rect x="860" y="${y - 16}" width="220" height="18" rx="9" fill="#ffffff14"/>
  <rect x="860" y="${y - 16}" width="${Math.max(6, 2.2 * v)}" height="18" rx="9" fill="${col}"/>
  <text x="1140" y="${y}" class="num" text-anchor="end">${v}</text>`;
}).join('\n');
const boatY = verdict === 'SINK' ? 45 : verdict === 'PATCH FIRST' ? 12 : 0;
const boatRot = verdict === 'SINK' ? 28 : verdict === 'PATCH FIRST' ? 8 : 0;
const subline = delta
  ? `${delta.from} → ${delta.to} · fixed ${delta.fixed} issue${delta.fixed === 1 ? '' : 's'}${delta.fixedCritical ? ` incl. ${delta.fixedCritical} critical` : ''} before launch`
  : verdict === 'SHIP' ? 'No launch-blocking issues found' : verdict === 'SINK' ? 'Found the leaks before launch. Patching now.' : s.overall >= 60 ? 'Almost there. A few fixes before launch.' : 'Some fixes needed before launch.';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" id="card">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1020"/><stop offset="1" stop-color="${theme[1]}"/></linearGradient>
  <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a" stop-opacity=".9"/><stop offset="1" stop-color="#0b1020"/></linearGradient>
  <style>
    text{font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;fill:#e5e7eb}
    .big{font-size:132px;font-weight:900;letter-spacing:-4px}
    .lbl{font-size:22px;fill:#cbd5e1}
    .num{font-size:22px;font-weight:700}
    .small{font-size:20px;fill:#94a3b8}
  </style>
</defs>
<rect width="1200" height="630" fill="url(#bg)"/>
<text x="60" y="86" font-size="26" font-weight="700" fill="#94a3b8" letter-spacing="6">SHIP OR SINK</text>
<text x="60" y="128" font-size="30" font-weight="600">${esc(project.length > 34 ? project.slice(0, 33) + '…' : project)}</text>
<text x="60" y="300" class="big" fill="${theme[0]}" style="fill:${theme[0]}">${verdict === 'PATCH FIRST' ? 'PATCH' : verdict}</text>
<text x="64" y="356" font-size="34" font-weight="700">${s.overall}<tspan font-size="22" fill="#94a3b8">/100</tspan>  <tspan fill="${theme[0]}" style="fill:${theme[0]}">grade ${g}</tspan></text>
<text x="64" y="400" class="small">${esc(subline)}</text>
<g transform="translate(70 ${478 + boatY}) rotate(${boatRot} 130 40)">
  <path d="M10 40 L250 40 L215 85 L45 85 Z" fill="${theme[0]}" opacity=".95"/>
  <rect x="122" y="-38" width="6" height="78" fill="#e5e7eb"/>
  <path d="M128 -36 L196 18 L128 18 Z" fill="#e5e7eb"/>
</g>
<path d="M0 548 Q 75 530 150 548 T 300 548 T 450 548 T 600 548 L600 630 L0 630 Z" fill="url(#sea)"/>
<text x="700" y="186" font-size="22" font-weight="700" fill="#94a3b8" letter-spacing="3">LAUNCH CHECK</text>
${bars}
<text x="700" y="${250 + shownCats.length * 52 + 8}" class="small">${n('critical')} critical · ${n('high')} high · ${n('medium')} medium open</text>
<text x="1140" y="596" class="small" text-anchor="end">Free pre-launch check · github.com/soumyaswarrup/ship-or-sink</text>
</svg>`;

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ship or Sink · ${esc(project)} · ${verdict}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;background:#05070d;font-family:system-ui,sans-serif;color:#cbd5e1;padding:24px;box-sizing:border-box}
  .wrap{width:min(1200px,100%)} svg{width:100%;height:auto;border-radius:18px;box-shadow:0 20px 60px #0008}
  .row{display:flex;gap:12px;flex-wrap:wrap;justify-content:center}
  button{background:#e5e7eb;color:#0b1020;border:0;border-radius:10px;padding:12px 18px;font-weight:700;font-size:15px;cursor:pointer}
  button.alt{background:#1f2937;color:#e5e7eb}
  p{font-size:14px;color:#64748b;max-width:720px;text-align:center;margin:0}
</style></head>
<body>
<div class="wrap">${svg}</div>
<div class="row"><button id="png">Download PNG</button><button class="alt" id="copy">Copy share text</button></div>
<p>This card shows only the score and verdict, never what was found, so it is safe to post. Keep report.md private.</p>
<script>
const shareText = ${JSON.stringify(
  delta
    ? `Ran a security check on ${project} before launch: ${delta.from} → ${delta.to}/100 (${verdict}). Checked with Ship or Sink, a free skill by Soumya Swarup Sahoo: github.com/soumyaswarrup/ship-or-sink`
    : `Ran a pre-launch security check on ${project}: ${s.overall}/100 (${verdict}). Checked with Ship or Sink, a free skill by Soumya Swarup Sahoo: github.com/soumyaswarrup/ship-or-sink`)};
document.getElementById('copy').onclick = async () => { try { await navigator.clipboard.writeText(shareText); document.getElementById('copy').textContent = 'Copied'; } catch { prompt('Copy this:', shareText); } };
document.getElementById('png').onclick = () => {
  const svg = document.getElementById('card');
  const data = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = 2400; c.height = 1260;
    const ctx = c.getContext('2d'); ctx.scale(2, 2); ctx.drawImage(img, 0, 0);
    const a = document.createElement('a'); a.download = 'ship-or-sink.png'; a.href = c.toDataURL('image/png'); a.click();
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data);
};
</script>
</body></html>`;

fs.writeFileSync(path.join(DIR, 'report.md'), md);
fs.writeFileSync(path.join(DIR, 'scorecard.html'), html);
fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify(results, null, 2));
console.log(`${verdict} · ${s.overall}/100 (grade ${g}) · critical ${n('critical')} · high ${n('high')} · medium ${n('medium')} · low ${n('low')} · ${unverified.length} not verified`);
if (delta) console.log(`Before → after: ${delta.from} → ${delta.to}, ${delta.fixed} fixed`);
console.log(`Report: ${path.join(DIR, 'report.md')}\nScorecard: ${path.join(DIR, 'scorecard.html')}`);
