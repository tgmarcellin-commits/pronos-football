// Normalisation des noms d'équipes et détection de doublons de matchs (fonctions pures, sans base de données).

export const WINDOW_MS = 3 * 3600e3; // deux fiches du même match ont un coup d'envoi à moins de 3 h d'écart

// Mots ignorés : préfixes/suffixes de clubs qui varient d'une source à l'autre
const STOP = new Set([
  'fc', 'afc', 'cf', 'sc', 'ac', 'as', 'ssc', 'cd', 'ud', 'sv', 'fk', 'bk', 'if', 'ik', 'sk',
  'club', 'calcio', 'de', 'la', 'le', 'the', 'of', 'and',
]);

// Alias fréquents (appliqués après passage en minuscules, sans accents ni ponctuation)
const ALIASES = [
  [/\bpsg\b/g, 'paris saint germain'],
  [/\bred bull\b/g, 'rb'],
  [/\bspurs\b/g, 'tottenham hotspur'],
  [/\binternazionale\b/g, 'inter'],
  [/\bgladbach\b/g, 'monchengladbach'],
  [/\bmunich\b/g, 'munchen'],
  [/\butd\b/g, 'united'],
];

export function teamTokens(name) {
  let s = String(name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  for (const [re, to] of ALIASES) s = s.replace(re, to);
  const all = s.split(' ').filter(Boolean);
  const kept = all.filter((t) => !STOP.has(t) && !/^\d+$/.test(t));
  return kept.length ? kept : all;
}

/** Nom normalisé (pour affichage de debug ou clé exacte). */
export const normTeam = (name) => teamTokens(name).join(' ');

const tokMatch = (x, y) => x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)));

/**
 * Même équipe malgré les variantes : "Feyenoord" = "Feyenoord Rotterdam", "Viking FK" = "Viking",
 * "Man United" = "Manchester United". "Manchester City" ≠ "Manchester United".
 */
export function sameTeam(a, b) {
  const A = teamTokens(a);
  const B = teamTokens(b);
  if (!A.length || !B.length) return false;
  const covers = (S, L) => S.every((x) => L.some((y) => tokMatch(x, y)));
  if (A.length === B.length) return covers(A, B) && covers(B, A);
  return A.length < B.length ? covers(A, B) : covers(B, A);
}

const time = (r) => new Date(r.commence_time).getTime();

/** Même rencontre : coup d'envoi à ±3 h et mêmes équipes (domicile/extérieur éventuellement inversés). */
export function sameMatch(x, y) {
  if (Math.abs(time(x) - time(y)) > WINDOW_MS) return false;
  return (
    (sameTeam(x.home_team, y.home_team) && sameTeam(x.away_team, y.away_team)) ||
    (sameTeam(x.home_team, y.away_team) && sameTeam(x.away_team, y.home_team))
  );
}

/** Regroupe les doublons. Renvoie uniquement les groupes de 2 fiches ou plus. */
export function groupDuplicates(rows) {
  const sorted = [...rows].sort((a, b) => time(a) - time(b) || a.id - b.id);
  const parent = sorted.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (time(sorted[i]) - time(sorted[j]) > WINDOW_MS) break;
      if (sameMatch(sorted[i], sorted[j])) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  sorted.forEach((r, i) => {
    const k = find(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}

/**
 * Choisit la fiche à conserver : celle du calendrier (football-data) d'abord, puis celle qui a
 * déjà une analyse IA, puis la plus ancienne. `donor` = fiche dont on récupère l'analyse IA
 * si la fiche conservée n'en a pas.
 */
export function pickKeeper(group) {
  const score = (r) => (r.source === 'football-data' ? 2 : 0) + (r.ai_analysis ? 1 : 0);
  const ranked = [...group].sort((a, b) => score(b) - score(a) || a.id - b.id);
  const keeper = ranked[0];
  const dups = ranked.slice(1);
  const donor = keeper.ai_analysis
    ? null
    : dups
        .filter((d) => d.ai_analysis)
        .sort((a, b) => new Date(b.ai_updated_at || 0) - new Date(a.ai_updated_at || 0))[0] || null;
  return { keeper, dups, donor };
}

const AI_FIELDS = ['ai_pronostic', 'ai_confidence', 'ai_analysis', 'ai_risk_note', 'ai_updated_at'];

/** Supprime les doublons d'une liste (affichage public) en gardant l'analyse IA si présente. */
export function dedupeList(rows) {
  const drop = new Set();
  const patch = new Map();
  for (const g of groupDuplicates(rows)) {
    const { keeper, dups, donor } = pickKeeper(g);
    dups.forEach((d) => drop.add(d.id));
    if (donor) patch.set(keeper.id, Object.fromEntries(AI_FIELDS.map((f) => [f, donor[f]])));
  }
  return rows.filter((r) => !drop.has(r.id)).map((r) => (patch.has(r.id) ? { ...r, ...patch.get(r.id) } : r));
}
