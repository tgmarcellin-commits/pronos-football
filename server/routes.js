import { Router } from 'express';
import { pool, query } from './db.js';
import { analyzeMatch } from './analysis.js';
import { bearer, checkPassword, isCron, requireAdmin, signToken, verifyToken } from './auth.js';
import { currentMode, ensureData, getLastSync, runSync } from './sync.js';

const r = Router();

// ---------- Utilitaires ----------
const httpError = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Erreur serveur' });
  });

const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now);
  hits.set(key, arr);
  return false;
}

function cleanPromo(b = {}) {
  const s = (v, max) => String(v ?? '').trim().slice(0, max);
  const name = s(b.bookmaker_name, 80);
  const url = s(b.affiliate_url, 1000);
  if (!name) throw httpError(400, 'Le nom du bookmaker est obligatoire');
  if (url && !/^https?:\/\//i.test(url)) {
    throw httpError(400, "Le lien d'affiliation doit commencer par http:// ou https://");
  }
  return {
    bookmaker_name: name,
    promo_code: s(b.promo_code, 60),
    affiliate_url: url,
    bonus_text: s(b.bonus_text, 300),
    is_active: !!b.is_active,
    is_featured: !!b.is_featured,
    is_default: !!b.is_default,
  };
}

async function ensureDefault() {
  await query(
    `UPDATE affiliate_promos SET is_default = TRUE
     WHERE id = (SELECT id FROM affiliate_promos WHERE is_active ORDER BY is_featured DESC, id LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM affiliate_promos WHERE is_default)`,
  );
}

async function savePromo(id, d) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (d.is_default) {
      d.is_active = true;
      await c.query('UPDATE affiliate_promos SET is_default = FALSE WHERE is_default');
    }
    const vals = [d.bookmaker_name, d.promo_code, d.affiliate_url, d.bonus_text, d.is_active, d.is_featured, d.is_default];
    let res;
    if (id) {
      res = await c.query(
        `UPDATE affiliate_promos SET bookmaker_name=$1, promo_code=$2, affiliate_url=$3, bonus_text=$4,
           is_active=$5, is_featured=$6, is_default=$7, updated_at=now()
         WHERE id=$8 RETURNING *`,
        [...vals, id],
      );
      if (!res.rows[0]) throw httpError(404, 'Bookmaker introuvable');
    } else {
      res = await c.query(
        `INSERT INTO affiliate_promos
           (bookmaker_name, promo_code, affiliate_url, bonus_text, is_active, is_featured, is_default)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        vals,
      );
    }
    await c.query('COMMIT');
    await ensureDefault();
    return res.rows[0];
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// ---------- Public ----------
r.get('/health', (_req, res) => res.json({ ok: true, mode: currentMode() }));

r.get('/matches', wrap(async (req, res) => {
  await ensureData();
  const now = new Date();
  let from = new Date(String(req.query.from || ''));
  let to = new Date(String(req.query.to || ''));
  if (isNaN(from)) from = now;
  if (isNaN(to)) to = new Date(now.getTime() + 7 * 864e5);
  if (to - from > 31 * 864e5) to = new Date(from.getTime() + 31 * 864e5);

  const { rows: ms } = await query(
    `SELECT id, league, home_team, away_team, commence_time FROM matches
     WHERE commence_time >= $1 AND commence_time <= $2
     ORDER BY commence_time ASC LIMIT 300`,
    [from, to],
  );
  const ids = ms.map((m) => m.id);
  const { rows: os } = ids.length
    ? await query('SELECT match_id, bookmaker, market, price FROM odds WHERE match_id = ANY($1::int[])', [ids])
    : { rows: [] };
  const by = new Map();
  for (const o of os) {
    if (!by.has(o.match_id)) by.set(o.match_id, []);
    by.get(o.match_id).push(o);
  }
  const matches = ms
    .map((m) => ({ ...m, markets: analyzeMatch(by.get(m.id) || []) }))
    .filter((m) => m.markets.length);
  res.json({ matches, last_sync: await getLastSync() });
}));

r.get('/promos', wrap(async (_req, res) => {
  const { rows } = await query(
    `SELECT id, bookmaker_name, promo_code, affiliate_url, bonus_text, is_featured, is_default
     FROM affiliate_promos WHERE is_active
     ORDER BY is_default DESC, is_featured DESC, id`,
  );
  res.json({ promos: rows });
}));

r.post('/tickets', wrap(async (req, res) => {
  if (limited(`tk:${req.ip}`, 30, 3600 * 1000)) throw httpError(429, 'Trop de requêtes');
  const b = req.body || {};
  if (!['safe', 'target', 'value'].includes(b.mode)) throw httpError(400, 'Mode invalide');
  if (!Array.isArray(b.legs) || b.legs.length < 1 || b.legs.length > 15) throw httpError(400, 'Ticket invalide');
  const num = (v, max) => Math.min(max, Math.max(0, Number(v) || 0));
  const { rows } = await query(
    `INSERT INTO generated_tickets (mode, period, stake, total_odds, combined_prob, legs)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [b.mode, String(b.period || '').slice(0, 10), num(b.stake, 1e9), num(b.total_odds, 1e7), num(b.combined_prob, 100), JSON.stringify(b.legs)],
  );
  res.json({ id: rows[0].id });
}));

// ---------- Synchronisation (cron ou admin) ----------
r.all('/sync-odds', wrap(async (req, res) => {
  if (!(isCron(req) || verifyToken(bearer(req)))) throw httpError(401, 'Non autorisé');
  res.json(await runSync());
}));

// ---------- Admin ----------
r.post('/admin/login', wrap(async (req, res) => {
  if (!process.env.ADMIN_PASSWORD) throw httpError(503, "ADMIN_PASSWORD n'est pas configuré sur le serveur");
  if (limited(`login:${req.ip}`, 10, 15 * 60 * 1000)) throw httpError(429, 'Trop de tentatives, réessayez plus tard');
  if (!checkPassword(req.body?.password)) throw httpError(401, 'Mot de passe incorrect');
  res.json({ token: signToken() });
}));

const admin = Router();
admin.use(requireAdmin);

admin.get('/me', (_req, res) => res.json({ ok: true }));

admin.get('/status', wrap(async (_req, res) => {
  const { rows } = await query(
    `SELECT (SELECT COUNT(*)::int FROM matches WHERE commence_time > now()) AS matches,
            (SELECT COUNT(*)::int FROM odds) AS odds`,
  );
  res.json({ last_sync: await getLastSync(), mode: currentMode(), ...rows[0] });
}));

admin.post('/sync', wrap(async (_req, res) => res.json(await runSync())));

admin.get('/promos', wrap(async (_req, res) => {
  const { rows } = await query('SELECT * FROM affiliate_promos ORDER BY is_default DESC, id');
  res.json({ promos: rows });
}));

admin.post('/promos', wrap(async (req, res) => {
  res.json({ promo: await savePromo(null, cleanPromo(req.body)) });
}));

admin.put('/promos/:id', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) throw httpError(400, 'Identifiant invalide');
  res.json({ promo: await savePromo(id, cleanPromo(req.body)) });
}));

admin.delete('/promos/:id', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) throw httpError(400, 'Identifiant invalide');
  await query('DELETE FROM affiliate_promos WHERE id = $1', [id]);
  await ensureDefault();
  res.json({ ok: true });
}));

r.use('/admin', admin);

export default r;
