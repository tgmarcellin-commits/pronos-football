import { Router } from 'express';
import { query } from './db.js';
import {
  DEFAULT_PROMO, cleanLegs, cleanStake, computeExpiry, computeTotals,
  generateCode, normalizeCode,
} from './couponLogic.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Erreur serveur' });
  });

const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now);
  hits.set(key, arr);
  return false;
}

const useDb = () => !!process.env.DATABASE_URL;

// ---------- Stockage mémoire (secours sans base : local / démo) ----------
// Les coupons y disparaissent au redémarrage ou sur une autre instance serverless.
const memory = new Map();
const MEMORY_MAX = 500;

const memStore = {
  async create(data) {
    const now = Date.now();
    for (const [k, v] of memory) if (new Date(v.expires_at).getTime() < now) memory.delete(k);
    let code = generateCode();
    for (let i = 0; i < 20 && memory.has(code); i++) code = generateCode();
    if (memory.has(code)) throw httpError(503, 'Impossible de générer un code, réessayez');
    const coupon = { code, ...data, created_at: new Date(now).toISOString() };
    memory.set(code, coupon);
    while (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value);
    return coupon;
  },
  async get(code) {
    return memory.get(code) || null;
  },
};

// ---------- Stockage PostgreSQL ----------
const rowToCoupon = (r) => ({
  code: r.code,
  mode: r.mode,
  legs: r.legs,
  total_odds: Number(r.total_odds),
  combined_prob: Number(r.combined_prob),
  stake: Number(r.stake),
  potential_gain: Number(r.potential_gain),
  promo: { bookmaker_name: r.promo_bookmaker, promo_code: r.promo_code, affiliate_url: r.affiliate_url },
  created_at: new Date(r.created_at).toISOString(),
  expires_at: new Date(r.expires_at).toISOString(),
});

const dbStore = {
  async create(d) {
    query(`DELETE FROM coupons WHERE expires_at < now() - interval '7 days'`).catch(() => {});
    for (let i = 0; i < 8; i++) {
      const { rows } = await query(
        `INSERT INTO coupons
           (code, mode, legs, total_odds, combined_prob, stake, potential_gain,
            promo_bookmaker, promo_code, affiliate_url, expires_at)
         VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (code) DO NOTHING
         RETURNING *`,
        [generateCode(), d.mode, JSON.stringify(d.legs), d.total_odds, d.combined_prob, d.stake,
         d.potential_gain, d.promo.bookmaker_name, d.promo.promo_code, d.promo.affiliate_url, d.expires_at],
      );
      if (rows[0]) return rowToCoupon(rows[0]);
    }
    throw httpError(503, 'Impossible de générer un code, réessayez');
  },
  async get(code) {
    const { rows } = await query('SELECT * FROM coupons WHERE code = $1', [code]);
    if (!rows[0]) return null;
    query('UPDATE coupons SET views = views + 1 WHERE code = $1', [code]).catch(() => {});
    return rowToCoupon(rows[0]);
  },
};

async function activePromo() {
  if (!useDb()) return DEFAULT_PROMO;
  const { rows } = await query(
    `SELECT bookmaker_name, promo_code, affiliate_url FROM affiliate_promos
     WHERE is_active ORDER BY is_default DESC, is_featured DESC, id LIMIT 1`,
  );
  return rows[0] || DEFAULT_PROMO;
}

export function createCouponRouter({ ready }) {
  const r = Router();
  const store = () => (useDb() ? dbStore : memStore);
  const init = async () => { if (useDb()) await ready(); };

  r.post('/', wrap(async (req, res) => {
    if (limited(`cp:${req.ip}`, 20, 3600e3)) throw httpError(429, 'Trop de coupons créés, réessayez plus tard');
    const body = req.body || {};
    const legs = cleanLegs(body.legs);
    const stake = cleanStake(body.stake);
    const mode = ['safe', 'target', 'value'].includes(body.mode) ? body.mode : 'safe';
    const totals = computeTotals(legs, stake);
    await init();
    const promo = await activePromo();
    const coupon = await store().create({
      mode, legs, stake, ...totals,
      promo: {
        bookmaker_name: promo.bookmaker_name,
        promo_code: promo.promo_code,
        affiliate_url: promo.affiliate_url || '',
      },
      expires_at: computeExpiry(legs).toISOString(),
    });
    res.status(201).json({ coupon });
  }));

  r.get('/:code', wrap(async (req, res) => {
    if (limited(`cg:${req.ip}`, 120, 10 * 60e3)) throw httpError(429, 'Trop de tentatives, réessayez dans quelques minutes');
    const code = normalizeCode(req.params.code);
    if (!code) throw httpError(400, 'Code invalide : 5 ou 6 caractères (lettres et chiffres)');
    await init();
    const coupon = await store().get(code);
    if (!coupon) throw httpError(404, 'Code coupon introuvable');
    if (new Date(coupon.expires_at).getTime() < Date.now()) throw httpError(410, 'Ce coupon a expiré');
    res.json({ coupon });
  }));

  return r;
}
