import { query } from './db.js';

// Analyse concrète d'un match avec Gemini (gemini-2.5-flash-lite, repli gemini-2.5-flash), SANS aucune cote.
// - 1 appel = 1 match, JSON court, 20 s maximum (AbortSignal), aucun réessai sur timeout
// - pause d'au moins 13 s entre deux appels (niveau gratuit : 5 requêtes/minute), partagée via Neon
// - chaque analyse est enregistrée dans Neon dès qu'elle est prête
// - seuls les matchs à venir (commence_time > maintenant) avec ai_analysis IS NULL sont analysés ; un match déjà commencé est ignoré

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
export const geminiFallbackModel = () => process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-2.5-flash';
export const hasGemini = () => !!process.env.GEMINI_API_KEY;

export const CONFIDENCES = ['Élevée', 'Modérée', 'Prudente'];
const MAX_PER_REQUEST = 3; // 3 matchs max par requête HTTP (limite de 60 s de Vercel)
const HARD_TIMEOUT_MS = 20000; // plafond absolu par appel Gemini
// 5 requêtes/min = 1 appel toutes les 12 s : on impose au moins 13 s (jamais moins)
const minGapMs = () => clamp(Number(process.env.GEMINI_MIN_GAP_MS ?? 13000), 13000, 60000);

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));

let ai = null;
async function getClient() {
  if (!ai) {
    const { GoogleGenAI } = await import('@google/genai');
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

const SYSTEM_PROMPT = `Analyste football francophone, concis et prudent. Réponds par UN objet JSON court.
Règles : n'invente aucune cote, probabilité chiffrée, statistique précise, blessure ou composition dont tu n'es pas certain.
pronostic = piste concrète (ex. "Double chance 1X", "Plus de 1,5 but", "Les deux équipes marquent (BTTS)", "Victoire de X").
confiance = "Élevée", "Modérée" ou "Prudente". analyse_courte = 2 à 3 phrases (enjeu, dynamique, scénario probable).
point_vigilance = 1 phrase.`;

// Tout est dans le texte du prompt : aucune option avancée (systemInstruction, schéma, thinking…)
const buildPrompt = (m) =>
  `${SYSTEM_PROMPT}

Match : ${m.league} — ${m.home_team} (domicile) vs ${m.away_team} (extérieur), coup d'envoi ${new Date(m.commence_time)
    .toISOString().slice(0, 16).replace('T', ' ')} UTC. Aujourd'hui : ${new Date().toISOString().slice(0, 10)}.

Réponds uniquement avec ce JSON (sans texte autour) :
{"pronostic":"...","confiance":"Élevée|Modérée|Prudente","analyse_courte":"...","point_vigilance":"..."}`;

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

const tryParse = (t) => {
  for (const candidate of [t, t.replace(/,\s*([}\]])/g, '$1')]) {
    try { return JSON.parse(candidate); } catch { /* on essaie la variante suivante */ }
  }
  return undefined;
};

// Cherche la valeur d'une clé sans tenir compte de la casse (et d'alias courants)
const pick = (obj, names) => {
  if (!obj || typeof obj !== 'object') return undefined;
  const keys = Object.keys(obj);
  for (const n of names) {
    const k = keys.find((x) => x.toLowerCase() === n);
    if (k !== undefined && obj[k] != null) return obj[k];
  }
  return undefined;
};

// Dernier recours (JSON tronqué ou mal formé) : extraction directe de "clé": "valeur"
const grab = (t, name) => {
  const m = t.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`, 'i'));
  return m ? m[1].replace(/\\n/g, ' ').replace(/\\"/g, '"') : undefined;
};

/** Lit la réponse de façon tolérante : JSON pur, bloc ```json, texte autour, tableau, virgule finale, JSON tronqué. */
export function parseAnalysis(raw) {
  const t = String(raw ?? '').replace(/```(?:json)?/gi, '').trim();
  let data = tryParse(t);
  if (data === undefined) {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) data = tryParse(t.slice(a, b + 1));
  }
  if (Array.isArray(data)) data = data[0];
  if (data && typeof data === 'object' && !pick(data, ['pronostic', 'prediction'])) {
    const inner = pick(data, ['analyses', 'analysis', 'result', 'resultat', 'data']);
    const first = Array.isArray(inner) ? inner[0] : inner;
    if (first && typeof first === 'object') data = first;
  }
  const out = {
    pronostic: pick(data, ['pronostic', 'prediction', 'pari', 'pick']) ?? grab(t, 'pronostic'),
    confiance: pick(data, ['confiance', 'confidence']) ?? grab(t, 'confiance'),
    analyse: pick(data, ['analyse_courte', 'analyse', 'analysis', 'resume']) ?? grab(t, 'analyse_courte'),
    vigilance: pick(data, ['point_vigilance', 'vigilance', 'risque', 'risk', 'point_de_vigilance']) ?? grab(t, 'point_vigilance'),
  };
  return out;
}

// Texte de la réponse, sans jamais lever d'exception (réponse bloquée, vide…)
function responseText(res) {
  try {
    if (typeof res?.text === 'string' && res.text) return res.text;
  } catch { /* getter .text indisponible : on lit les parties */ }
  const parts = res?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? parts.map((p) => p?.text ?? '').join('') : '';
}

// ---------- Erreurs : statut et message exacts ----------
const isQuota = (e) => e?.status === 429 || /RESOURCE_EXHAUSTED|\b429\b|quota/i.test(String(e?.message));

/** @returns {{status: number|string|null, message: string, timeout: boolean, model: string|null}} */
export function describeError(e) {
  const key = process.env.GEMINI_API_KEY;
  let message = String(e?.message ?? e ?? 'Erreur inconnue');
  if (key) message = message.split(key).join('***');
  const timeout = !!e?.timeout || e?.name === 'AbortError';
  return {
    status: timeout ? 408 : (e?.status ?? e?.code ?? null),
    message: message.replace(/\s+/g, ' ').slice(0, 300),
    timeout,
    model: e?.model ?? null,
  };
}

// ---------- Pause entre deux appels (partagée entre instances serverless via Neon) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Réserve le prochain créneau d'appel (au moins 13 s après le précédent) puis attend jusqu'à ce créneau.
 * Renvoie { ok:false, retryIn } si l'attente dépasserait le temps disponible (rien n'est réservé).
 */
async function reserveSlot(maxWaitMs) {
  const gap = minGapMs();
  const { rows: prev } = await query(`SELECT (value->>'t')::bigint AS t FROM app_meta WHERE key = 'gemini_last_call'`);
  const wait = Math.max(0, Number(prev[0]?.t || 0) + gap - Date.now());
  if (wait > maxWaitMs) return { ok: false, retryIn: wait };

  const { rows } = await query(
    `INSERT INTO app_meta (key, value) VALUES ('gemini_last_call', jsonb_build_object('t', $1::bigint))
     ON CONFLICT (key) DO UPDATE SET
       value = jsonb_build_object('t', GREATEST($1::bigint, COALESCE((app_meta.value->>'t')::bigint, 0) + $2::bigint)),
       updated_at = now()
     RETURNING (value->>'t')::bigint AS t`,
    [Date.now(), gap],
  );
  const toWait = Number(rows[0].t) - Date.now();
  if (toWait > maxWaitMs + 2000) return { ok: false, retryIn: toWait }; // course avec une autre instance
  if (toWait > 0) await sleep(toWait);
  return { ok: true };
}

// ---------- Appel Gemini : 20 s max, annulation réelle, pas de réessai sur timeout ----------
async function callGemini(m, model, timeoutMs) {
  const client = await getClient();
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(
        new Error(`Gemini n'a pas répondu en ${Math.round(timeoutMs / 1000)} s (modèle ${model})`),
        { timeout: true },
      ));
    }, timeoutMs);
  });

  // Requête minimale, compatible avec tous les modèles Flash / Flash-Lite :
  // uniquement le texte du prompt + responseMimeType (désactivable avec GEMINI_JSON_MODE=0).
  // Aucun schéma, systemInstruction, thinkingConfig, temperature ni maxOutputTokens.
  const config = { abortSignal: controller.signal }; // côté client uniquement, non envoyé à l'API
  if (process.env.GEMINI_JSON_MODE !== '0') config.responseMimeType = 'application/json';
  const request = client.models.generateContent({ model, contents: buildPrompt(m), config });
  request.catch(() => {}); // pas d'"unhandled rejection" si l'appel échoue après le délai

  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Repli sur l'autre modèle uniquement pour un refus immédiat propre au modèle, jamais sur un timeout
const canFallback = (e) =>
  !e?.timeout && e?.name !== 'AbortError' &&
  ([404, 429, 500, 503].includes(e?.status) || /not found|overloaded|unavailable|RESOURCE_EXHAUSTED|quota/i.test(String(e?.message)));

// Analyse UN match et l'enregistre immédiatement dans Neon
async function analyzeOne(m, deadline, callTimeout) {
  const models = [...new Set([geminiModel(), geminiFallbackModel()].filter(Boolean))];
  let res = null;
  let used = models[0];

  for (let i = 0; i < models.length; i++) {
    used = models[i];
    const slot = await reserveSlot(deadline - Date.now() - 8000);
    if (!slot.ok) throw Object.assign(new Error('pause quota'), { paused: true, retryIn: slot.retryIn });
    const timeoutMs = Math.min(callTimeout, deadline - Date.now() - 2000);
    if (timeoutMs < 4000) throw Object.assign(new Error('pause quota'), { paused: true, retryIn: 0 });
    try {
      res = await callGemini(m, used, timeoutMs);
      break;
    } catch (e) {
      e.model = used;
      if (i === models.length - 1 || !canFallback(e)) throw e;
    }
  }

  const raw = responseText(res);
  if (!raw.trim()) {
    const why = res?.candidates?.[0]?.finishReason || res?.promptFeedback?.blockReason || 'inconnue';
    throw Object.assign(new Error(`Réponse Gemini vide (raison : ${why})`), { model: used });
  }
  const it = parseAnalysis(raw);
  const pronostic = text(it.pronostic, 80);
  const analyse = text(it.analyse, 450);
  if (!pronostic || !analyse) {
    throw Object.assign(
      new Error(`Réponse Gemini inexploitable : ${raw.replace(/\s+/g, ' ').slice(0, 120)}`),
      { model: used },
    );
  }
  const { rowCount } = await query(
    `UPDATE matches
     SET ai_pronostic = $2, ai_confidence = $3, ai_analysis = $4, ai_risk_note = $5, ai_updated_at = now()
     WHERE id = $1 AND ai_analysis IS NULL`,
    [m.id, pronostic, normalizeConfidence(it.confiance), analyse, text(it.vigilance, 200)],
  );
  return { saved: rowCount, model: used };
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
 *            failures:{match_id:number, match:string, status:number|string|null, message:string, timeout:boolean, model:string|null}[],
 *            tried:number[], retry_after_ms:number, model:string|null}}
 */
export async function analyzePending({ limit, deadline = Infinity, ids = null, exclude = [] } = {}) {
  const result = { analyzed: 0, pending: 0, skipped: null, errors: [], failures: [], tried: [], retry_after_ms: 0, model: null };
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
    // Un match peut commencer pendant les pauses entre deux appels : on ignore tout match déjà commencé
    if (new Date(m.commence_time).getTime() <= Date.now()) continue;
    if (deadline - Date.now() < 8000) {
      result.errors.push('Temps imparti presque écoulé : le reste sera analysé au prochain lot');
      break;
    }
    try {
      const r = await analyzeOne(m, deadline, callTimeout);
      result.tried.push(m.id);
      result.analyzed += r.saved;
      result.model = r.model;
    } catch (e) {
      if (e?.paused) {
        // Pas une erreur : on respecte simplement la pause de 13 s entre deux appels
        result.retry_after_ms = e.retryIn || 0;
        result.errors.push(`Pause entre deux appels (limite 5 requêtes/min) : reprise dans ${Math.ceil((e.retryIn || 0) / 1000)} s`);
        break;
      }
      result.tried.push(m.id);
      const d = describeError(e);
      const match = `${m.home_team} - ${m.away_team}`;
      result.failures.push({ match_id: m.id, match, ...d });
      result.errors.push(`${match} : ${d.status ? `[${d.status}] ` : ''}${d.message}${d.model ? ` (modèle ${d.model})` : ''}`);
      break; // on rend l'erreur tout de suite ; ce qui est déjà enregistré reste acquis
    }
  }

  result.pending = await countPending();
  return result;
}
