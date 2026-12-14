// Shared helpers for Ship or Sink. Zero dependencies, Node 18+.

// Branding lives here only. Change `repo` once the skill has a public home.
export const TOOL = { name: 'ship-or-sink', version: '1.0.0', by: 'Soumya Swarup Sahoo', repo: 'https://github.com/soumyaswarrup/ship-or-sink',
  pentest: { name: 'CodeAnt AI', url: 'https://www.codeant.ai' } };

export const WEIGHTS = { critical: 30, high: 12, medium: 5, low: 1, info: 0 };
export const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info'];

export const CATEGORIES = {
  SEC: 'Secrets',
  DB: 'Database',
  AUTH: 'Auth',
  API: 'API',
  AI: 'AI features',
  WEB: 'Front end',
  DEP: 'Dependencies',
  LIVE: 'Live app',
};

// Secret patterns. `level` is the severity when found in client code / a served bundle.
export const SECRET_PATTERNS = [
  { name: 'Stripe live secret key', re: /\bsk_live_[0-9a-zA-Z]{20,}/g, level: 'critical' },
  { name: 'Stripe restricted live key', re: /\brk_live_[0-9a-zA-Z]{20,}/g, level: 'high' },
  { name: 'Stripe test secret key', re: /\bsk_test_[0-9a-zA-Z]{20,}/g, level: 'medium' },
  { name: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{16,}/g, level: 'critical' },
  { name: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, level: 'critical' },
  { name: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-|admin-)?(?!ant-)[A-Za-z0-9_-]{32,}/g, level: 'critical' },
  { name: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{40,}/g, level: 'critical' },
  { name: 'Replicate API token', re: /\br8_[A-Za-z0-9]{30,}/g, level: 'critical' },
  { name: 'AWS access key ID', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, level: 'critical' },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g, level: 'critical' },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{20,}/g, level: 'high' },
  { name: 'SendGrid API key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, level: 'high' },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g, level: 'critical' },
  { name: 'Database URL with password', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^:\s"'`/]+:[^@\s"'`]{4,}@[^\s"'`]+/g, level: 'critical' },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, level: 'jwt' },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, level: 'google' },
];

const PLACEHOLDER = /(your|xxxx|example|placeholder|changeme|dummy|<|\.\.\.|\*\*\*|test123|password@localhost|user:pass@|user:password@)/i;
const LOCAL_DB = /@(localhost|127\.0\.0\.1|0\.0\.0\.0|db:|postgres:|host\.docker)/i;

export function decodeJwtPayload(jwt) {
  try {
    const part = jwt.split('.')[1];
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

/** Find secrets in text. Returns [{name, level, match, index}] with placeholders/public values removed. */
export function findSecrets(text, { geminiContext = false } = {}) {
  const out = [];
  for (const p of SECRET_PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(text))) {
      const val = m[0];
      if (PLACEHOLDER.test(val)) continue;
      let level = p.level;
      let name = p.name;
      if (level === 'jwt') {
        const payload = decodeJwtPayload(val);
        if (!payload || payload.role !== 'service_role') continue; // anon JWTs are public by design
        name = 'Supabase service_role key (legacy)';
        level = 'critical';
      }
      if (level === 'google') {
        // Firebase web keys are public by design. Only flag when used for Gemini/paid Google APIs.
        if (!geminiContext) continue;
        name = 'Google API key used for Gemini';
        level = 'critical';
      }
      if (p.name === 'Database URL with password' && LOCAL_DB.test(val)) continue;
      // Real keys are random: mixed case and digits. Skips CSS classes like sk-loading-spinner-….
      if (/OpenAI|Groq|Replicate|GitHub|Supabase secret|Stripe/.test(p.name)) {
        const body = val.replace(/^[a-z]+[-_](?:proj-|svcacct-|admin-|live_|test_|secret_)?/i, '');
        if (!(/\d/.test(body) && /[A-Z]/.test(body) && /[a-z]/.test(body))) continue;
      }
      out.push({ name, level, match: val, index: m.index });
    }
  }
  return out;
}

export function redact(s) {
  if (!s) return s;
  if (s.startsWith('-----BEGIN')) return '-----BEGIN … PRIVATE KEY----- (redacted)';
  if (/:\/\//.test(s)) return s.replace(/(:\/\/[^:]+:)[^@]+@/, '$1••••@');
  if (s.length <= 12) return s.slice(0, 3) + '••••';
  return s.slice(0, 8) + '••••' + s.slice(-3);
}

export function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

export function sevMax(a, b) {
  return SEV_ORDER.indexOf(a) <= SEV_ORDER.indexOf(b) ? a : b;
}

export function category(checkId) {
  return checkId.split('-')[0];
}

/** Score a list of counted findings. Repeats of one check cost 1/4 weight, capped at 2x weight. */
export function score(findings) {
  const byCheck = new Map();
  for (const f of findings) {
    const key = f.check;
    const cur = byCheck.get(key) || { sev: f.severity, n: 0 };
    cur.sev = sevMax(cur.sev, f.severity);
    cur.n += 1;
    byCheck.set(key, cur);
  }
  let total = 0;
  const perCat = {};
  for (const [check, { sev, n }] of byCheck) {
    const w = WEIGHTS[sev] ?? 0;
    const cost = Math.min(w * (1 + 0.25 * (n - 1)), w * 2);
    total += cost;
    const c = category(check);
    perCat[c] = (perCat[c] || 0) + cost;
  }
  const overall = Math.max(0, Math.round(100 - total));
  const cats = {};
  for (const c of Object.keys(CATEGORIES)) cats[c] = Math.max(0, Math.round(100 - (perCat[c] || 0) * 2));
  return { overall, categories: cats };
}

export function verdictFor(overall, findings) {
  if (findings.some((f) => f.severity === 'critical')) return 'SINK';
  if (findings.some((f) => f.severity === 'high') || overall < 80) return 'PATCH FIRST';
  return 'SHIP';
}

export function grade(overall) {
  if (overall >= 90) return 'A';
  if (overall >= 80) return 'B';
  if (overall >= 65) return 'C';
  if (overall >= 50) return 'D';
  return 'F';
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[k] = true;
      else {
        args[k] = next;
        i++;
      }
    } else args._.push(a);
  }
  return args;
}
