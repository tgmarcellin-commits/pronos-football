import { query } from './db.js';
import { adoptManualMatches, cleanupDuplicates } from './dedupe.js';
import { analyzePending, hasGemini } from './gemini.js';

// Calendrier léger : football-data.org (offre gratuite, SANS cotes).
// Sans clé FOOTBALL_DATA_API_KEY, on travaille avec les matchs déjà en base (ajout manuel depuis /admin).

const FD_BASE = 'https://api.football-data.org/v4';

// Code compétition football-data.org → libellé affiché
export const COMPETITIONS = {
  PL: 'Premier League (EPL)',
  PD: 'La Liga',
  SA: 'Serie A',
  BL1: 'Bundesliga',
  FL1: 'Ligue 1',
  CL: 'UEFA Champions League',
};
export const LEAGUE_OPTIONS = [...Object.values(COMPETITIONS), 'Autre'];

export const hasFootballData = () => !!process.env.FOOTBALL_DATA_API_KEY;
export const currentMode = () => (hasFootballData() ? 'football-data' : 'manual');

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
const dayStr = (d) => d.toISOString().slice(0, 10);
const cleanTeam = (n) => String(n || '').replace(/\s+(FC|AFC|CF)$/i, '').trim();

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'X-Auth-Token': process.env.FOOTBALL_DATA_API_KEY } });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    throw new Error(`football-data.org HTTP ${r.status} ${txt}`.slice(0, 200));
  }
  return r.json();
}

// ---------- Calendrier ----------
async function fetchCalendar() {
  const codes = (process.env.FOOTBALL_DATA_COMPETITIONS || Object.keys(COMPETITIONS).join(','))
    .split(',').map((s) => s.trim()).filter(Boolean);
  const days = clamp(Number(process.env.CALENDAR_DAYS ?? 30), 1, 60);
  const start = Date.now();
  const found = new Map();
  const errors = [];
  let okCalls = 0;

  // L'API limite chaque requête à 10 jours : on découpe la période
  for (let offset = 0; offset < days; offset += 10) {
    const from = new Date(start + offset * 864e5);
    const to = new Date(start + Math.min(offset + 9, days) * 864e5);
    try {
      const data = await fetchJson(
        `${FD_BASE}/matches?dateFrom=${dayStr(from)}&dateTo=${dayStr(to)}&competitions=${codes.join(',')}`,
      );
      okCalls++;
      for (const m of data.matches || []) {
        if (!['SCHEDULED', 'TIMED'].includes(m.status)) continue;
        const home = cleanTeam(m.homeTeam?.name);
        const away = cleanTeam(m.awayTeam?.name);
        if (!home || !away || !m.utcDate) continue; // équipes pas encore connues (phases finales)
        found.set(`fd-${m.id}`, {
          external_id: `fd-${m.id}`,
          league: COMPETITIONS[m.competition?.code] || m.competition?.name || 'Autre',
          home,
          away,
          commence: new Date(m.utcDate).toISOString(),
          source: 'football-data',
        });
      }
    } catch (e) {
      errors.push(e.message);
      if (/HTTP 429/.test(e.message)) break; // limite de 10 requêtes/minute atteinte
    }
  }
  if (!okCalls && errors.length) throw new Error(errors.join(' | ').slice(0, 300));
  return [...found.values()];
}

// Upsert sans doublon sur external_id. Les analyses existantes sont conservées,
// sauf si les équipes ont changé (elles seront alors régénérées).
async function saveMany(list) {
  if (!list.length) return 0;
  const reset = (col) =>
    `${col} = CASE WHEN matches.home_team IS DISTINCT FROM EXCLUDED.home_team
                     OR matches.away_team IS DISTINCT FROM EXCLUDED.away_team
                   THEN NULL ELSE matches.${col} END`;
  await query(
    `INSERT INTO matches (external_id, league, home_team, away_team, commence_time, source)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::text[])
     ON CONFLICT (external_id) DO UPDATE SET
       league = EXCLUDED.league,
       home_team = EXCLUDED.home_team,
       away_team = EXCLUDED.away_team,
       commence_time = EXCLUDED.commence_time,
       ${reset('ai_pronostic')}, ${reset('ai_confidence')}, ${reset('ai_analysis')},
       ${reset('ai_risk_note')}, ${reset('ai_updated_at')}`,
    [list.map((m) => m.external_id), list.map((m) => m.league), list.map((m) => m.home),
     list.map((m) => m.away), list.map((m) => m.commence), list.map((m) => m.source)],
  );
  return list.length;
}

// Supprime les matchs terminés depuis plus de 24 h (commence_time < maintenant - 24 h).
// Les matchs à venir (et ceux commencés depuis moins de 24 h) gardent leurs analyses IA ;
// les cotes liées sont supprimées en cascade (odds.match_id ON DELETE CASCADE).
export async function cleanupExpiredMatches() {
  const { rowCount } = await query(`DELETE FROM matches WHERE commence_time < now() - interval '24 hours'`);
  return rowCount || 0;
}

export async function seedPromosIfEmpty() {
  // Remplace le code d'exemple d'anciennes installations (n'affecte pas un code déjà personnalisé)
  await query(`UPDATE affiliate_promos SET promo_code = '1x_6326461' WHERE bookmaker_name = '1xBet' AND promo_code = 'MONCODE'`);
  const { rows } = await query('SELECT COUNT(*)::int AS n FROM affiliate_promos');
  if (rows[0].n > 0) return;
  const seed = [
    ['1xBet', '1x_6326461', 'https://example.com/affiliation-1xbet', 'Bonus de bienvenue sur votre 1er dépôt avec ce code', true, true, true],
    ['Betwinner', 'MONCODE', 'https://example.com/affiliation-betwinner', 'Bonus de bienvenue sur votre 1er dépôt', false, false, false],
    ['Melbet', 'MONCODE', 'https://example.com/affiliation-melbet', 'Bonus de bienvenue sur votre 1er dépôt', false, false, false],
    ['Premier Bet', 'MONCODE', 'https://example.com/affiliation-premierbet', 'Bonus de bienvenue sur votre 1er dépôt', false, false, false],
  ];
  for (const s of seed) {
    await query(
      `INSERT INTO affiliate_promos
       (bookmaker_name, promo_code, affiliate_url, bonus_text, is_active, is_featured, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      s,
    );
  }
}

// ---------- Orchestration ----------
let running = false;

/**
 * Étape 1 (rapide) : synchronise le calendrier si football-data est configuré.
 * Étape 2 (limitée) : analyse au plus `limit` matchs sans analyse.
 * Les deux étapes sont indépendantes. Une analyse seule (sync = false) ne touche pas
 * à la date de dernière synchronisation du calendrier.
 */
export async function runSyncAndAnalyze({ sync = true, analyze = true, limit, exclude = [] } = {}) {
  if (running) {
    return { at: new Date().toISOString(), source: currentMode(), matches: 0, error: 'Traitement déjà en cours', analysis: null };
  }
  running = true;
  const started = Date.now();
  const budget = clamp(Number(process.env.SYNC_BUDGET_MS ?? 45000), 8000, 280000); // Vercel : maxDuration 60 s
  const source = currentMode();
  let count = 0;
  let merged = 0;
  let cleaned = 0;
  let error = null;
  let analysis = null;

  try {
    if (sync) {
      try {
        if (hasFootballData()) {
          const list = await fetchCalendar();
          await adoptManualMatches(list); // un match saisi à la main devient la fiche du calendrier, pas un doublon
          count = await saveMany(list);
        }
        merged = (await cleanupDuplicates()).removed; // fusionne les doublons déjà présents
      } catch (e) {
        error = e.message;
        console.error('Erreur de synchronisation du calendrier :', e);
      }
      // Maintenance : exécutée même si la synchro du calendrier a échoué ou si football-data n'est pas configuré
      try {
        cleaned = await cleanupExpiredMatches();
      } catch (e) {
        error = [error, `Nettoyage : ${e.message}`].filter(Boolean).join(' | ');
        console.error('Erreur de nettoyage des matchs dépassés :', e);
      }
    }
    if (analyze) {
      try {
        analysis = await analyzePending({ limit, exclude, deadline: started + budget });
      } catch (e) {
        error = [error, `Analyse : ${e.message}`].filter(Boolean).join(' | ');
        console.error("Erreur d'analyse :", e);
      }
    }
  } finally {
    running = false;
  }

  const meta = { at: new Date().toISOString(), source, matches: count, merged, cleaned, error, ms: Date.now() - started, analysis };
  if (sync) {
    await query(
      `INSERT INTO app_meta (key, value) VALUES ('last_sync', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(meta)],
    );
  }
  return meta;
}

export const runSync = () => runSyncAndAnalyze();

export async function getLastSync() {
  const { rows } = await query(`SELECT value FROM app_meta WHERE key = 'last_sync'`);
  return rows[0]?.value || null;
}

let lastEnsure = 0;
// Garantit un calendrier à jour sans cron : resynchronise (sans IA, donc sans quota Gemini)
// si la dernière synchronisation date de plus de 6 h (30 min après une erreur).
export async function ensureData() {
  if (Date.now() - lastEnsure < 10 * 60 * 1000) return;
  lastEnsure = Date.now();
  await cleanupExpiredMatches().catch((e) => console.error('Nettoyage des matchs dépassés :', e.message));
  if (!hasFootballData()) return;
  const last = await getLastSync();
  const age = last ? Date.now() - new Date(last.at).getTime() : Infinity;
  if (age > (last?.error ? 30 * 60e3 : 6 * 3600e3)) await runSyncAndAnalyze({ analyze: false });
}

export { hasGemini };
