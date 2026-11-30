import { query } from './db.js';
import { generateDemoMatches } from './demo.js';

const ODDS_BASE = 'https://api.the-odds-api.com/v4';
const AF_BASE = 'https://v3.football.api-sports.io';
const DEFAULT_SPORTS =
  'soccer_epl,soccer_spain_la_liga,soccer_italy_serie_a,soccer_germany_bundesliga,soccer_france_ligue_one,soccer_uefa_champs_league';

export const hasOddsApi = () => !!process.env.ODDS_API_KEY;
export const hasApiFootball = () => !!process.env.API_FOOTBALL_KEY;
export const currentMode = () =>
  hasOddsApi() ? 'the-odds-api' : hasApiFootball() ? 'api-football' : 'demo';

async function fetchJson(url, headers = {}) {
  const r = await fetch(url, { headers });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    throw new Error(`HTTP ${r.status} ${txt}`.slice(0, 200));
  }
  return r.json();
}

// ---------- Sauvegarde ----------
async function saveMatch(m) {
  const { rows } = await query(
    `INSERT INTO matches (external_id, league, home_team, away_team, commence_time, source)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (external_id) DO UPDATE SET
       league = EXCLUDED.league, home_team = EXCLUDED.home_team,
       away_team = EXCLUDED.away_team, commence_time = EXCLUDED.commence_time
     RETURNING id`,
    [m.external_id, m.league, m.home, m.away, m.commence, m.source],
  );
  const id = rows[0].id;
  const uniq = new Map();
  for (const o of m.odds) if (o.price > 1) uniq.set(`${o.bookmaker}|${o.market}`, o);
  if (!uniq.size) return;
  const list = [...uniq.values()];
  await query(
    `INSERT INTO odds (match_id, bookmaker, market, price)
     SELECT $1::int, t.bk, t.mk, t.pr
     FROM unnest($2::text[], $3::text[], $4::numeric[]) AS t(bk, mk, pr)
     ON CONFLICT (match_id, bookmaker, market)
     DO UPDATE SET price = EXCLUDED.price, updated_at = now()`,
    [id, list.map((o) => o.bookmaker), list.map((o) => o.market), list.map((o) => o.price)],
  );
}

const cleanupOld = () => query(`DELETE FROM matches WHERE commence_time < now() - interval '1 day'`);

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

async function saveMany(list) {
  if (!list.length) return;
  await query(
    `INSERT INTO matches (external_id, league, home_team, away_team, commence_time, source)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[], $6::text[])
     ON CONFLICT (external_id) DO UPDATE SET
       league = EXCLUDED.league, home_team = EXCLUDED.home_team,
       away_team = EXCLUDED.away_team, commence_time = EXCLUDED.commence_time`,
    [list.map((m) => m.external_id), list.map((m) => m.league), list.map((m) => m.home),
     list.map((m) => m.away), list.map((m) => m.commence), list.map((m) => m.source)],
  );
  const { rows } = await query(
    'SELECT id, external_id FROM matches WHERE external_id = ANY($1::text[])',
    [list.map((m) => m.external_id)],
  );
  const idOf = new Map(rows.map((r) => [r.external_id, r.id]));
  const ids = [], bks = [], mks = [], prs = [];
  for (const m of list) {
    for (const o of m.odds) { ids.push(idOf.get(m.external_id)); bks.push(o.bookmaker); mks.push(o.market); prs.push(o.price); }
  }
  await query(
    `INSERT INTO odds (match_id, bookmaker, market, price)
     SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::numeric[])
     ON CONFLICT (match_id, bookmaker, market)
     DO UPDATE SET price = EXCLUDED.price, updated_at = now()`,
    [ids, bks, mks, prs],
  );
}

// ---------- Mode démo ----------
async function syncDemo() {
  await query(`DELETE FROM matches WHERE source = 'demo'`);
  const list = generateDemoMatches(new Date());
  await saveMany(list);
  return list.length;
}

// ---------- The Odds API ----------
function parseOddsEvent(ev) {
  const out = [];
  const add = (bookmaker, market, price) => {
    const p = Number(price);
    if (p > 1) out.push({ bookmaker, market, price: Math.round(p * 100) / 100 });
  };
  for (const b of ev.bookmakers || []) {
    for (const mk of b.markets || []) {
      const oc = mk.outcomes || [];
      if (mk.key === 'h2h') {
        const o1 = oc.find((o) => o.name === ev.home_team)?.price;
        const o2 = oc.find((o) => o.name === ev.away_team)?.price;
        const oN = oc.find((o) => o.name === 'Draw')?.price;
        add(b.title, '1', o1); add(b.title, 'N', oN); add(b.title, '2', o2);
        // Double chance dérivée de la 1X2 du même bookmaker
        if (o1 && oN) add(b.title, '1X', 1 / (1 / o1 + 1 / oN));
        if (o2 && oN) add(b.title, 'X2', 1 / (1 / o2 + 1 / oN));
      } else if (mk.key === 'totals' || mk.key === 'alternate_totals') {
        for (const o of oc) {
          if (o.name !== 'Over') continue;
          if (o.point === 1.5) add(b.title, 'O15', o.price);
          if (o.point === 2.5) add(b.title, 'O25', o.price);
        }
      } else if (mk.key === 'btts') {
        add(b.title, 'BTTS', oc.find((o) => o.name === 'Yes')?.price);
      }
    }
  }
  return out;
}

async function syncOddsApi() {
  const key = process.env.ODDS_API_KEY;
  const sports = (process.env.ODDS_SPORTS || DEFAULT_SPORTS).split(',').map((s) => s.trim()).filter(Boolean);
  const regions = process.env.ODDS_REGIONS || 'eu,uk';
  const extended = process.env.ODDS_EXTENDED_MARKETS === 'true';
  let extraBudget = Number(process.env.ODDS_EXTENDED_MAX || 30);
  const horizon = Date.now() + 30 * 864e5;
  let saved = 0;
  const errors = [];

  for (const sport of sports) {
    try {
      const events = await fetchJson(
        `${ODDS_BASE}/sports/${sport}/odds/?apiKey=${key}&regions=${regions}&markets=h2h,totals&oddsFormat=decimal&dateFormat=iso`,
      );
      for (const ev of events) {
        if (new Date(ev.commence_time).getTime() > horizon) continue;
        let odds = parseOddsEvent(ev);
        if (extended && extraBudget > 0) {
          extraBudget--;
          try {
            const d = await fetchJson(
              `${ODDS_BASE}/sports/${sport}/events/${ev.id}/odds?apiKey=${key}&regions=${regions}&markets=btts,alternate_totals&oddsFormat=decimal&dateFormat=iso`,
            );
            odds = odds.concat(parseOddsEvent(d));
          } catch (e) {
            console.warn('Marchés étendus indisponibles :', e.message);
          }
        }
        if (!odds.length) continue;
        await saveMatch({
          external_id: `oddsapi-${ev.id}`,
          league: ev.sport_title || sport,
          home: ev.home_team,
          away: ev.away_team,
          commence: ev.commence_time,
          source: 'oddsapi',
          odds,
        });
        saved++;
      }
    } catch (e) {
      errors.push(`${sport}: ${e.message}`);
    }
  }
  if (!saved && errors.length) throw new Error(errors.join(' | ').slice(0, 400));
  if (saved) await query(`DELETE FROM matches WHERE source = 'demo'`);
  return saved;
}

// ---------- API-Football ----------
const af = (p) => fetchJson(`${AF_BASE}${p}`, { 'x-apisports-key': process.env.API_FOOTBALL_KEY });

function parseAfBookmakers(bookmakers) {
  const out = [];
  const add = (bookmaker, market, price) => {
    const p = Number(price);
    if (p > 1) out.push({ bookmaker, market, price: Math.round(p * 100) / 100 });
  };
  for (const b of bookmakers || []) {
    for (const bet of b.bets || []) {
      const v = (name) => bet.values?.find((x) => x.value === name)?.odd;
      if (bet.id === 1) { add(b.name, '1', v('Home')); add(b.name, 'N', v('Draw')); add(b.name, '2', v('Away')); }
      else if (bet.id === 12) { add(b.name, '1X', v('Home/Draw')); add(b.name, 'X2', v('Draw/Away')); }
      else if (bet.id === 5) { add(b.name, 'O15', v('Over 1.5')); add(b.name, 'O25', v('Over 2.5')); }
      else if (bet.id === 8) { add(b.name, 'BTTS', v('Yes')); }
    }
  }
  return out;
}

async function syncApiFootball() {
  const days = Math.min(7, Math.max(1, Number(process.env.API_FOOTBALL_DAYS || 3)));
  let saved = 0;
  for (let d = 0; d < days; d++) {
    const date = new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    const fx = await af(`/fixtures?date=${date}`);
    const fixtures = new Map((fx.response || []).map((f) => [f.fixture.id, f]));
    let page = 1;
    let total = 1;
    do {
      const od = await af(`/odds?date=${date}&page=${page}`);
      total = od.paging?.total || 1;
      for (const o of od.response || []) {
        const f = fixtures.get(o.fixture.id);
        if (!f || new Date(f.fixture.date) < new Date()) continue;
        const odds = parseAfBookmakers(o.bookmakers);
        if (!odds.length) continue;
        await saveMatch({
          external_id: `apif-${f.fixture.id}`,
          league: f.league.name,
          home: f.teams.home.name,
          away: f.teams.away.name,
          commence: f.fixture.date,
          source: 'apifootball',
          odds,
        });
        saved++;
      }
      page++;
    } while (page <= total && page <= 10);
  }
  if (!saved) throw new Error('Aucun match avec cotes reçu (vérifiez le quota / le plan API-Football)');
  await query(`DELETE FROM matches WHERE source = 'demo'`);
  return saved;
}

// ---------- Orchestration ----------
let running = false;

export async function runSync() {
  if (running) return { at: new Date().toISOString(), source: currentMode(), matches: 0, error: 'Synchronisation déjà en cours' };
  running = true;
  const started = Date.now();
  const source = currentMode();
  let count = 0;
  let error = null;
  try {
    if (source === 'the-odds-api') count = await syncOddsApi();
    else if (source === 'api-football') count = await syncApiFootball();
    else count = await syncDemo();
    await cleanupOld();
  } catch (e) {
    error = e.message;
    console.error('Erreur de synchronisation :', e);
  } finally {
    running = false;
  }
  const meta = { at: new Date().toISOString(), source, matches: count, error, ms: Date.now() - started };
  await query(
    `INSERT INTO app_meta (key, value) VALUES ('last_sync', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(meta)],
  );
  return meta;
}

export async function getLastSync() {
  const { rows } = await query(`SELECT value FROM app_meta WHERE key = 'last_sync'`);
  return rows[0]?.value || null;
}

let lastEnsure = 0;
// Garantit qu'il y a des données : démo automatique tant qu'aucune clé API n'est renseignée.
export async function ensureData() {
  if (Date.now() - lastEnsure < 10 * 60 * 1000) return;
  lastEnsure = Date.now();
  if (currentMode() === 'demo') {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS n FROM matches
       WHERE commence_time > now() AND commence_time < now() + interval '7 days'`,
    );
    if (rows[0].n < 5) await runSync();
  } else if (!(await getLastSync())) {
    await runSync();
  }
}
