import { query } from './db.js';

// Analyse concrète d'un match avec Gemini (modèle Flash), SANS aucune cote.
// - 1 appel = 1 match, JSON court, 20 s maximum (AbortSignal), aucun réessai sur timeout
// - chaque analyse est enregistrée dans Neon dès qu'elle est prête
// - seuls les matchs à venir avec ai_analysis IS NULL sont analysés

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const hasGemini = () => !!process.env.GEMINI_API_KEY;

export const CONFIDENCES = ['Élevée', 'Modérée', 'Prudente'];
const MAX_PER_REQUEST = 3; // 3 matchs max par requête HTTP (limite de 60 s de Vercel)
const HARD_TIMEOUT_MS = 20000; // plafond absolu par appel Gemini

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));

let ai = null;
async function getClient() {
  if (!ai) {
    const { GoogleGenAI } = await import('@google/genai');
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

// Un seul objet JSON court par match
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    pronostic: { type: 'string', description: 'Piste concrète et courte : double chance, +1,5 buts, BTTS, victoire…' },
    confiance: { type: 'string', enum: CONFIDENCES },
    analyse_courte: { type: 'string', description: '2 à 3 phrases factuelles : enjeu, dynamique, scénario probable' },
    point_vigilance: { type: 'string', description: '1 phrase sur le facteur de risque' },
  },
  required: ['pronostic', 'confiance', 'analyse_courte', 'point_vigilance'],
};

const SYSTEM_PROMPT = `Analyste football francophone, concis et prudent. Réponds par UN objet JSON court.
Règles : n'invente aucune cote, probabilité chiffrée, statistique précise, blessure ou composition dont tu n'es pas certain.
pronostic = piste concrète (ex. "Double chance 1X", "Plus de 1,5 but", "Les deux équipes marquent (BTTS)", "Victoire de X").
confiance = "Élevée", "Modérée" ou "Prudente". analyse_courte = 2 à 3 phrases (enjeu, dynamique, scénario probable).
point_vigilance = 1 phrase.`;

const buildPrompt = (m) =>
  `${m.league} : ${m.home_team} (domicile) vs ${m.away_team} (extérieur), coup d'envoi ${new Date(m.commence_time)
    .toISOString().slice(0, 16).replace('T', ' ')} UTC. Aujourd'hui : ${new Date().toISOString().slice(0, 10)}.`;

// ---------- Nettoyage de la sortie ----------
const NUMERIC_ODDS = /(?:@\s*|\bcotes?\b[^.\n]{0,20}?)\d+[.,]\d{1,2}/gi;

const text = (v, max) =>
  String(v ?? '')
    .replace(NUMERIC_ODDS, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, max);

export function normalizeConfidence(v) {
  const s = String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/(elev|haut|high|fort)/.test(s)) return 'Élevée';
  if (/(moder|moyen|medium|mod)/.test(s)) return 'Modérée';
  return 'Prudente';
}

function parseJson(raw) {
  const t = String(raw ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const data = JSON.parse(t);
  return Array.isArray(data) ? data[0] : data;
}

// ---------- Erreurs : statut et message exacts ----------
const isQuota = (e) => e?.status === 429 || /RESOURCE_EXHAUSTED|\b429\b|quota/i.test(String(e?.message));

/** @returns {{status: number|string|null, message: string, timeout: boolean}} */
export function describeError(e) {
  const key = process.env.GEMINI_API_KEY;
  let message = String(e?.message ?? e ?? 'Erreur inconnue');
  if (key) message = message.split(key).join('***');
  const timeout = !!e?.timeout || e?.name === 'AbortError';
  return {
    status: timeout ? 408 : (e?.status ?? e?.code ?? null),
    message: message.replace(/\s+/g, ' ').slice(0, 300),
    timeout,
  };
}

// ---------- Appel Gemini : 20 s max, annulation réelle, pas de réessai sur timeout ----------
async function callGemini(m, timeoutMs) {
  const client = await getClient();
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(
        new Error(`Gemini n'a pas répondu en ${Math.round(timeoutMs / 1000)} s (modèle ${geminiModel()})`),
        { timeout: true },
      ));
    }, timeoutMs);
  });

  const base = { model: geminiModel(), contents: buildPrompt(m) };
  const request = (config) =>
    client.models.generateContent({
      ...base,
      config: { systemInstruction: SYSTEM_PROMPT, responseMimeType: 'application/json', abortSignal: controller.signal, ...config },
    });

  const run = async () => {
    try {
      return await request({
        responseJsonSchema: RESPONSE_SCHEMA,
        maxOutputTokens: 700, // JSON court
        thinkingConfig: { thinkingLevel: 'low' }, // réponse rapide
      });
    } catch (e) {
      // Un seul repli, et seulement sur un refus immédiat de la configuration (HTTP 400) ;
      // jamais sur un timeout, un quota ou une annulation.
      if (controller.signal.aborted || isQuota(e) || e?.status !== 400) throw e;
      return request({});
    }
  };

  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Analyse UN match et l'enregistre immédiatement dans Neon
async function analyzeOne(m, timeoutMs) {
  const res = await callGemini(m, timeoutMs);
  const it = parseJson(res.text);
  const pronostic = text(it?.pronostic, 80);
  const analyse = text(it?.analyse_courte, 450);
  if (!pronostic || !analyse) throw new Error('Réponse Gemini incomplète (pronostic ou analyse vide)');
  const { rowCount } = await query(
    `UPDATE matches
     SET ai_pronostic = $2, ai_confidence = $3, ai_analysis = $4, ai_risk_note = $5, ai_updated_at = now()
     WHERE id = $1 AND ai_analysis IS NULL`,
    [m.id, pronostic, normalizeConfidence(it.confiance), analyse, text(it.point_vigilance, 200)],
  );
  return rowCount;
}

export async function countPending() {
  const { rows } = await query(
    'SELECT COUNT(*)::int AS n FROM matches WHERE ai_analysis IS NULL AND commence_time > now()',
  );
  return rows[0].n;
}

/**
 * Analyse au plus 3 matchs à venir sans analyse (ai_analysis IS NULL), un par un.
 * Chaque résultat est sauvegardé dès qu'il est prêt. Au premier échec (timeout, quota,
 * erreur Gemini), la série s'arrête immédiatement et l'erreur exacte est renvoyée.
 * @param {{limit?: number, deadline?: number, ids?: number[], exclude?: number[]}} opts
 * @returns {{analyzed:number, pending:number, skipped:string|null, errors:string[],
 *            failures:{match_id:number, match:string, status:number|string|null, message:string, timeout:boolean}[],
 *            tried:number[]}}
 */
export async function analyzePending({ limit, deadline = Infinity, ids = null, exclude = [] } = {}) {
  const result = { analyzed: 0, pending: 0, skipped: null, errors: [], failures: [], tried: [] };
  if (!hasGemini()) {
    result.skipped = 'GEMINI_API_KEY manquante';
    result.pending = await countPending();
    return result;
  }

  const max = clamp(Number(limit || process.env.AI_BATCH_SIZE || MAX_PER_REQUEST), 1, MAX_PER_REQUEST);
  const days = clamp(Number(process.env.AI_HORIZON_DAYS ?? 7), 1, 60);
  const callTimeout = clamp(Number(process.env.GEMINI_TIMEOUT_MS ?? HARD_TIMEOUT_MS), 3000, HARD_TIMEOUT_MS);
  const params = [days, max];
  const extra = [];
  if (ids?.length) { params.push(ids); extra.push(`AND id = ANY($${params.length}::int[])`); }
  if (exclude?.length) { params.push(exclude); extra.push(`AND id <> ALL($${params.length}::int[])`); }

  const { rows } = await query(
    `SELECT id, league, home_team, away_team, commence_time FROM matches
     WHERE ai_analysis IS NULL
       AND commence_time > now()
       AND commence_time < now() + make_interval(days => $1::int)
       ${extra.join(' ')}
     ORDER BY commence_time ASC
     LIMIT $2`,
    params,
  );

  for (const m of rows) {
    const remaining = deadline - Date.now();
    if (remaining < 6000) {
      result.errors.push('Temps imparti presque écoulé : le reste sera analysé au prochain lot');
      break;
    }
    result.tried.push(m.id);
    try {
      result.analyzed += await analyzeOne(m, Math.min(callTimeout, remaining - 3000));
    } catch (e) {
      const d = describeError(e);
      const match = `${m.home_team} - ${m.away_team}`;
      result.failures.push({ match_id: m.id, match, ...d });
      result.errors.push(`${match} : ${d.status ? `[${d.status}] ` : ''}${d.message}`);
      break; // on rend l'erreur tout de suite ; ce qui est déjà enregistré reste acquis
    }
  }

  result.pending = await countPending();
  return result;
}
