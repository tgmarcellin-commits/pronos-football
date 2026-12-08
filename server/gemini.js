import { query } from './db.js';

// Analyse concrète des matchs avec Gemini — SANS aucune cote.
// Seuls les matchs à venir dont ai_analysis IS NULL sont analysés (économie de quota).

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const hasGemini = () => !!process.env.GEMINI_API_KEY;

export const CONFIDENCES = ['Élevée', 'Modérée', 'Prudente'];
const BATCH_SIZE = 5; // plusieurs matchs par requête = moins de requêtes consommées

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
      },
    });
  } catch (e) {
    if (isQuota(e) || !/schema|response|json|invalid|argument|\b400\b/i.test(String(e?.message))) throw e;
    // Repli : le prompt décrit déjà le JSON attendu, on retire seulement le schéma strict
    return client.models.generateContent({
      ...base,
      config: { systemInstruction: SYSTEM_PROMPT, responseMimeType: 'application/json' },
    });
  }
}

async function analyzeBatch(batch) {
  const res = await generate(batch);
  const items = parseJson(res.text);
  const byId = new Map(batch.map((m) => [m.id, m]));
  let saved = 0;
  for (const it of items) {
    const id = Number(it?.id);
    if (!byId.has(id)) continue;
    const pronostic = text(it.pronostic, 120);
    const analyse = text(it.analyse_courte, 700);
    const risque = text(it.point_vigilance, 300);
    if (!pronostic || !analyse) continue;
    const { rowCount } = await query(
      `UPDATE matches
       SET ai_pronostic = $2, ai_confidence = $3, ai_analysis = $4, ai_risk_note = $5, ai_updated_at = now()
       WHERE id = $1 AND ai_analysis IS NULL`,
      [id, pronostic, normalizeConfidence(it.confiance), analyse, risque],
    );
    saved += rowCount;
  }
  return saved;
}

export async function countPending() {
  const { rows } = await query(
    'SELECT COUNT(*)::int AS n FROM matches WHERE ai_analysis IS NULL AND commence_time > now()',
  );
  return rows[0].n;
}

/**
 * Analyse les matchs à venir sans analyse (ai_analysis IS NULL).
 * @param {{limit?: number, deadline?: number, ids?: number[]}} opts
 *   limit    : nombre max de matchs analysés par passage (défaut AI_MAX_PER_RUN, 20)
 *   deadline : timestamp (ms) au-delà duquel on s'arrête (limite de durée serverless)
 *   ids      : restreint l'analyse à ces matchs (ré-analyse depuis l'admin)
 */
export async function analyzePending({ limit, deadline = Infinity, ids = null } = {}) {
  const result = { analyzed: 0, pending: 0, skipped: null, errors: [] };
  if (!hasGemini()) {
    result.skipped = 'GEMINI_API_KEY manquante';
    result.pending = await countPending();
    return result;
  }

  const max = clamp(Number(limit ?? process.env.AI_MAX_PER_RUN ?? 20), 1, 100);
  const days = clamp(Number(process.env.AI_HORIZON_DAYS ?? 7), 1, 60);
  const params = [days, max];
  let only = '';
  if (ids?.length) {
    params.push(ids);
    only = 'AND id = ANY($3::int[])';
  }
  const { rows } = await query(
    `SELECT id, league, home_team, away_team, commence_time FROM matches
     WHERE ai_analysis IS NULL
       AND commence_time > now()
       AND commence_time < now() + make_interval(days => $1::int)
       ${only}
     ORDER BY commence_time ASC
     LIMIT $2`,
    params,
  );

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    if (Date.now() > deadline) {
      result.errors.push('Temps imparti atteint : le reste sera analysé au prochain passage');
      break;
    }
    try {
      result.analyzed += await analyzeBatch(rows.slice(i, i + BATCH_SIZE));
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 200);
      result.errors.push(isQuota(e) ? `Quota Gemini atteint (${msg})` : `Gemini : ${msg}`);
      if (isQuota(e)) break; // inutile d'insister : on reprendra au prochain passage
    }
  }

  result.pending = await countPending();
  return result;
}
