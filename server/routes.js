import crypto from 'node:crypto';
import { Router } from 'express';
import { pool, query } from './db.js';
import { analyzeMatch } from './analysis.js';
import { cleanupDuplicates, findDuplicate } from './dedupe.js';
import { dedupeList } from './teams.js';
import { bearer, checkPassword, isCron, requireAdmin, signToken, verifyToken } from './auth.js';
import { analyzePending, countPending, hasGemini } from './gemini.js';
import {
  LEAGUE_OPTIONS, currentMode, ensureData, getLastSync, hasFootballData, runSyncAndAnalyze,
} from './sync.js';

const r = Router();

// ---------- Utilitaires ----------
const httpError = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Erreur serveur' });
  });

const flag = (v, def = true) => (v === undefined ? def : !['0', 'false', 'no'].includes(String(v).toLowerCase()));

const AI_COLS = 'ai_pronostic, ai_confidence, ai_analysis, ai_risk_note, ai_updated_at';

// Ajout manuel : aucune cote requise
function cleanMatch(b = {}) {
  const s = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const home = s(b.home_team, 80);
  const away = s(b.away_team, 80);
  const league = s(b.league, 80) || 'Autre';
  const t = new Date(b.commence_time);
  if (!home || !away) throw httpError(400, 'Les deux équipes sont obligatoires');
  if (home.toLowerCase() === away.toLowerCase()) throw httpError(400, 'Les deux équipes doivent être différentes');
  if (isNaN(t)) throw httpError(400, 'Date et heure du match invalides');
  if (t.getTime() < Date.now() - 864e5 || t.getTime() > Date.now() + 366 * 864e5) {
    throw httpError(400, 'La date doit être comprise entre hier et dans un an');
  }
  return { home, away, league, commence: t.toISOString() };
}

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
  res.set('Cache-Control', 'no-store'); // le calendrier doit toujours être frais
  await ensureData();
  const now = new Date();
  let from = new Date(String(req.query.from || ''));
  let to = new Date(String(req.query.to || ''));
  if (isNaN(from)) from = now;
  if (isNaN(to)) to = new Date(now.getTime() + 7 * 864e5);
  if (to - from > 31 * 864e5) to = new Date(from.getTime() + 31 * 864e5);

  // Aucun filtre sur les cotes : tous les matchs de la période sont renvoyés
  const { rows: msRaw } = await query(
    `SELECT id, league, home_team, away_team, commence_time, source, ${AI_COLS} FROM matches
     WHERE commence_time >= $1 AND commence_time <= $2
     ORDER BY commence_time ASC LIMIT 500`,
    [from, to],
  );
  // Filet de sécurité : aucun doublon affiché, même avant le prochain nettoyage en base
  const ms = dedupeList(msRaw);
  const ids = ms.map((m) => m.id);
  const { rows: os } = ids.length
    ? await query('SELECT match_id, bookmaker, market, price FROM odds WHERE match_id = ANY($1::int[])', [ids])
    : { rows: [] };
  const by = new Map();
  for (const o of os) {
    if (!by.has(o.match_id)) by.set(o.match_id, []);
    by.get(o.match_id).push(o);
  }
  // Les cotes restent facultatives : un match sans cote a simplement markets = []
  const matches = ms.map(({ source: _source, ...m }) => ({ ...m, markets: analyzeMatch(by.get(m.id) || []) }));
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
// Toutes protégées par CRON_SECRET (Bearer ou ?secret=) ou par le jeton admin.
const allow = (req) => {
  if (!(isCron(req) || verifyToken(bearer(req)))) throw httpError(401, 'Non autorisé');
};
const intList = (v) =>
  String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter(Number.isInteger).slice(0, 500);

// 1) Calendrier seul : rapide (quelques secondes), aucun appel Gemini
r.all('/sync-calendar', wrap(async (req, res) => {
  allow(req);
  res.json(await runSyncAndAnalyze({ sync: true, analyze: false }));
}));

// 2) Analyse seule : 1 à 3 matchs par requête (?limit=), ?exclude=1,2 pour ne pas retenter des matchs déjà essayés
r.all('/analyze-matches', wrap(async (req, res) => {
  allow(req);
  res.json(await runSyncAndAnalyze({
    sync: false,
    analyze: true,
    limit: Number(req.query.limit) || 3,
    exclude: intList(req.query.exclude),
  }));
}));

// 3) Cron : calendrier + 2 analyses maximum, pour rester sous la limite de durée
const cronHandler = wrap(async (req, res) => {
  allow(req);
  res.json(await runSyncAndAnalyze({
    sync: flag(req.query.sync),
    analyze: flag(req.query.analyze),
    limit: Number(req.query.limit) || 2,
    exclude: intList(req.query.exclude),
  }));
});
r.all('/sync-and-analyze', cronHandler);
r.all('/sync-odds', cronHandler); // ancien nom conservé (anciens crons)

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
    `SELECT COUNT(*)::int AS matches,
            COUNT(*) FILTER (WHERE ai_analysis IS NOT NULL)::int AS analyzed
     FROM matches WHERE commence_time > now()`,
  );
  res.json({
    last_sync: await getLastSync(),
    mode: currentMode(),
    football_data: hasFootballData(),
    gemini: hasGemini(),
    pending: await countPending(),
    leagues: LEAGUE_OPTIONS,
    ...rows[0],
  });
}));

admin.post('/sync', wrap(async (_req, res) => res.json(await runSyncAndAnalyze())));

admin.get('/matches', wrap(async (_req, res) => {
  const { rows } = await query(
    `SELECT id, league, home_team, away_team, commence_time, source, ${AI_COLS} FROM matches
     WHERE commence_time > now() - interval '3 hours'
     ORDER BY commence_time ASC LIMIT 300`,
  );
  res.json({ matches: rows });
}));

admin.post('/matches', wrap(async (req, res) => {
  const m = cleanMatch(req.body);
  const dup = await findDuplicate(m); // équipes normalisées + coup d'envoi à ±3 h
  if (dup) {
    throw httpError(409, `Ce match existe déjà : ${dup.home_team} - ${dup.away_team} (${dup.league}, ${new Date(dup.commence_time).toISOString().slice(0, 16).replace('T', ' ')} UTC)`);
  }
  const { rows } = await query(
    `INSERT INTO matches (external_id, league, home_team, away_team, commence_time, source)
     VALUES ($1,$2,$3,$4,$5,'manual') RETURNING id, league, home_team, away_team, commence_time, source`,
    [`manual-${crypto.randomUUID()}`, m.league, m.home, m.away, m.commence],
  );
  res.status(201).json({ match: rows[0] });
}));

// Fusionne les doublons existants (garde l'analyse IA)
admin.post('/matches/dedupe', wrap(async (_req, res) => res.json(await cleanupDuplicates())));

admin.delete('/matches/:id', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) throw httpError(400, 'Identifiant invalide');
  await query('DELETE FROM matches WHERE id = $1', [id]);
  res.json({ ok: true });
}));

// Efface l'analyse d'un match et la régénère
admin.post('/matches/:id/reanalyze', wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) throw httpError(400, 'Identifiant invalide');
  const upd = await query(
    `UPDATE matches SET ai_pronostic = NULL, ai_confidence = NULL, ai_analysis = NULL,
       ai_risk_note = NULL, ai_updated_at = NULL WHERE id = $1`,
    [id],
  );
  if (!upd.rowCount) throw httpError(404, 'Match introuvable');
  const analysis = await analyzePending({ ids: [id], limit: 1 });
  res.json({ analysis });
}));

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
