import { query } from './db.js';

// Analyse concrète des matchs avec Gemini — SANS aucune cote.
// Seuls les matchs à venir dont ai_analysis IS NULL sont analysés (économie de quota).

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const hasGemini = () => !!process.env.GEMINI_API_KEY;

export const CONFIDENCES = ['Élevée', 'Modérée', 'Prudente'];
const MAX_PER_REQUEST = 3; // au plus 3 matchs analysés par requête HTTP (limite de 60 s de Vercel)

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));

let ai = null;
async function getClient() {
  if (!ai) {
    const { GoogleGenAI } = await import('@google/genai');
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

// Schéma JSON de la réponse : un tableau d'analyses, une par match
const RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'integer', description: "Identifiant du match, recopié tel quel" },
      pronostic: { type: 'string', description: 'Piste concrète : double chance, +1,5 buts, BTTS, victoire…' },
      confiance: { type: 'string', enum: CONFIDENCES },
      analyse_courte: { type: 'string', description: '2 à 3 phrases factuelles : enjeu, dynamique, scénario probable' },
      point_vigilance: { type: 'string', description: '1 phrase sur le principal facteur de risque' },
    },
    required: ['id', 'pronostic', 'confiance', 'analyse_courte', 'point_vigilance'],
  },
};

const SYSTEM_PROMPT = `Tu es un analyste football francophone, rigoureux et prudent.
Règles impératives :
- N'invente JAMAIS de cote, de probabilité chiffrée ni de statistique précise dont tu n'es pas certain (classement exact, nombre de buts, bilan chiffré).
- N'affirme pas de blessure, suspension ou composition si tu n'en es pas certain : reste général.
- "pronostic" : une piste concrète et courte, par exemple "Double chance 1X", "Plus de 1,5 but", "Les deux équipes marquent (BTTS)", "Victoire de <équipe>", "Moins de 3,5 buts".
- "confiance" : exactement "Élevée", "Modérée" ou "Prudente".
- "analyse_courte" : 2 à 3 phrases factuelles (enjeu du match, dynamique des équipes, scénario probable).
- "point_vigilance" : 1 seule phrase sur le facteur de risque principal.
- Réponds uniquement avec le JSON demandé, en français.`;

function buildPrompt(batch) {
  const lines = batch.map((m) => {
    const when = new Date(m.commence_time).toISOString().replace(':00.000Z', 'Z');
    return `- id=${m.id} | compétition : ${m.league} | ${m.home_team} (domicile) vs ${m.away_team} (extérieur) | coup d'envoi : ${when}`;
  });
  return `Date du jour : ${new Date().toISOString().slice(0, 10)}.
Analyse chacun de ces matchs à venir et renvoie un tableau JSON contenant exactement un objet par match
(champs : id, pronostic, confiance, analyse_courte, point_vigilance). Recopie l'id tel quel.

${lines.join('\n')}`;
}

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
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.analyses)) return data.analyses;
  return data && typeof data === 'object' ? [data] : [];
}

const isQuota = (e) => e?.status === 429 || /RESOURCE_EXHAUSTED|\b429\b|quota/i.test(String(e?.message));

function withTimeout(promise, ms) {
  promise.catch(() => {}); // évite une "unhandled rejection" si Gemini répond après le délai
  let t;
  const timer = new Promise((_, reject) => {
    t = setTimeout(
      () => reject(Object.assign(new Error(`délai dépassé (${Math.round(ms / 1000)} s)`), { timeout: true })),
      ms,
    );
  });
  return Promise.race([promise, timer]).finally(() => clearTimeout(t));
}

async function generate(batch) {
  const client = await getClient();
  const base = { model: geminiModel(), contents: buildPrompt(batch) };
  try {
    return await client.models.generateContent({
      ...base,
      config: {
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseJsonSchema: RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: 'low' }, // réponse plus rapide
      },
    });
  } catch (e) {
    if (isQuota(e) || !/schema|response|json|invalid|argument|thinking|\b400\b/i.test(String(e?.message))) throw e;
    // Repli : le prompt décrit déjà le JSON attendu, on retire schéma strict et options avancées
    return client.models.generateContent({
      ...base,
      config: { systemInstruction: SYSTEM_PROMPT, responseMimeType: 'application/json' },
    });
  }
}

// Analyse UN match et l'enregistre immédiatement dans Neon
async function analyzeOne(m) {
  const res = await generate([m]);
  const items = parseJson(res.text);
  const it = items.find((x) => Number(x?.id) === m.id) || items[0];
  const pronostic = text(it?.pronostic, 120);
  const analyse = text(it?.analyse_courte, 700);
  if (!pronostic || !analyse) throw new Error('réponse Gemini incomplète');
  const { rowCount } = await query(
    `UPDATE matches
     SET ai_pronostic = $2, ai_confidence = $3, ai_analysis = $4, ai_risk_note = $5, ai_updated_at = now()
     WHERE id = $1 AND ai_analysis IS NULL`,
    [m.id, pronostic, normalizeConfidence(it.confiance), analyse, text(it.point_vigilance, 300)],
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
 * Chaque résultat est sauvegardé dès qu'il arrive ; une erreur ou un timeout Gemini
 * n'empêche pas les autres matchs ni ne perd ce qui est déjà enregistré.
 * @param {{limit?: number, deadline?: number, ids?: number[], exclude?: number[]}} opts
 *   limit    : 1 à 3 matchs (défaut AI_BATCH_SIZE, 3)
 *   deadline : timestamp (ms) à ne pas dépasser (limite de durée serverless)
 *   ids      : restreint à ces matchs (ré-analyse depuis l'admin)
 *   exclude  : matchs déjà tentés par le client, à ne pas retenter dans la même série
 * @returns {{analyzed:number, pending:number, skipped:string|null, errors:string[], tried:number[]}}
 */
export async function analyzePending({ limit, deadline = Infinity, ids = null, exclude = [] } = {}) {
  const result = { analyzed: 0, pending: 0, skipped: null, errors: [], tried: [] };
  if (!hasGemini()) {
    result.skipped = 'GEMINI_API_KEY manquante';
    result.pending = await countPending();
    return result;
  }

  const max = clamp(Number(limit || process.env.AI_BATCH_SIZE || MAX_PER_REQUEST), 1, MAX_PER_REQUEST);
  const days = clamp(Number(process.env.AI_HORIZON_DAYS ?? 7), 1, 60);
  const callTimeout = clamp(Number(process.env.GEMINI_TIMEOUT_MS ?? 20000), 5000, 40000);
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
      result.analyzed += await withTimeout(analyzeOne(m), Math.min(callTimeout, remaining - 3000));
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 160);
      const label = `${m.home_team} - ${m.away_team}`;
      if (isQuota(e)) {
        result.errors.push(`Quota Gemini atteint (${msg})`);
        break; // inutile d'insister : on reprendra plus tard
      }
      result.errors.push(`${label} : ${msg}`);
    }
  }

  result.pending = await countPending();
  return result;
}
