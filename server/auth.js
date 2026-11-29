import crypto from 'node:crypto';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const secret = () => process.env.ADMIN_SECRET || process.env.ADMIN_PASSWORD || 'changez-moi';

export function checkPassword(input) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  return crypto.timingSafeEqual(sha(input || ''), sha(expected));
}

export function signToken(ttlMs = 7 * 24 * 3600 * 1000) {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + ttlMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token) {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now();
  } catch {
    return false;
  }
}

export const bearer = (req) => {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
};

export function requireAdmin(req, res, next) {
  if (verifyToken(bearer(req))) return next();
  res.status(401).json({ error: 'Non autorisé' });
}

export function isCron(req) {
  const s = process.env.CRON_SECRET;
  if (!s) return false;
  const t = String(bearer(req) || req.query.secret || '');
  return t.length === s.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(s));
}
