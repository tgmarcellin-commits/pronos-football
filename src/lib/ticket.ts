import type { Leg, Market, Match, Mode } from '../types';
import { pickLabel } from './labels';
import { legRoles, systemProbs } from './system23';

const MIN_PRICE = 1.12;

function toLeg(m: Match, mk: Market): Leg {
  return {
    matchId: m.id,
    home: m.home_team,
    away: m.away_team,
    league: m.league,
    commence_time: m.commence_time,
    market: mk.market,
    label: pickLabel(m, mk.market),
    price: mk.price,
    bookmaker: mk.bookmaker,
    prob: mk.prob,
    edge: mk.edge,
  };
}

// Meilleur choix d'un match selon le mode
export function pickForMatch(m: Match, mode: Mode, relaxed = false): Leg | null {
  const ms = m.markets;
  let pool: Market[];
  if (mode === 'safe') {
    pool = ms.filter((x) => x.prob >= 75 && x.price >= MIN_PRICE)
      .sort((a, b) => b.prob - a.prob || b.price - a.price);
  } else if (mode === 'target') {
    pool = ms.filter((x) => x.prob >= 50 && x.price >= 1.2).sort((a, b) => b.prob - a.prob);
  } else {
    pool = relaxed
      ? ms.filter((x) => x.prob >= 45 && x.price >= 1.3).sort((a, b) => b.edge - a.edge)
      : ms.filter((x) => x.edge >= 0.015 && x.prob >= 45 && x.price >= 1.3)
          .sort((a, b) => b.edge - a.edge || b.prob - a.prob);
  }
  return pool.length ? toLeg(m, pool[0]) : null;
}

export function totals(legs: Leg[]) {
  return {
    total: Math.round(legs.reduce((a, l) => a * l.price, 1) * 100) / 100,
    prob: legs.reduce((a, l) => a * (l.prob / 100), 1) * 100,
  };
}

const upcoming = (matches: Match[]) =>
  matches.filter((m) => new Date(m.commence_time).getTime() > Date.now());
const byTime = (a: Leg, b: Leg) =>
  new Date(a.commence_time).getTime() - new Date(b.commence_time).getTime();
const notNull = (x: Leg | null): x is Leg => x !== null;

// ---------- Ticket Value : 3 matchs, Système 2/3 booster ----------
// 2 sélections « sécurité » (double chance ou marché de buts) + 1 « booster » (cote > 2.00).
// Garde-fou « pas 3 cotes minuscules » : le booster dépasse toujours 1.35 et les sélections sécurité
// ont un plancher de cote (1.35 en priorité), pour que les paires gardent un rendement intéressant.

const SAFETY_MARKETS = new Set(['1X', 'X2', 'O15', 'O25', 'BTTS']);

interface ValueLevel {
  safeProb: number;
  safePrice: number;
  boostProb: number;
  /** Le booster doit avoir une cote strictement supérieure à cette valeur */
  boostMin: number;
  note?: string;
}

// Du plus strict au plus souple : on n'assouplit que si le niveau précédent ne donne pas 3 matchs
const LEVELS: ValueLevel[] = [
  { safeProb: 60, safePrice: 1.35, boostProb: 30, boostMin: 2.0 },
  {
    safeProb: 50, safePrice: 1.25, boostProb: 25, boostMin: 2.0,
    note: 'Peu de matchs éligibles sur cette période : critères assouplis.',
  },
  {
    safeProb: 45, safePrice: 1.2, boostProb: 20, boostMin: 1.69,
    note: 'Aucune cote booster supérieure à 2.00 disponible : booster à cote plus basse.',
  },
];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// L'analyse IA (texte libre) va-t-elle dans le sens de ce marché ? Sert de bonus, jamais de condition.
function aiSupports(m: Match, market: string): boolean {
  const t = norm(m.ai_pronostic || '');
  if (!t) return false;
  const doubleChance = /ou nul|double chance|\b1x\b|\bx2\b|match nul/.test(t);
  switch (market) {
    case '1': return !doubleChance && t.includes(norm(m.home_team));
    case '2': return !doubleChance && t.includes(norm(m.away_team));
    case 'O15': return /1[,.]5/.test(t);
    case 'O25': return /2[,.]5/.test(t);
    case 'BTTS': return /btts|deux equipes/.test(t);
    default: return false;
  }
}

// Rencontre équilibrée (probabilités 1 / 2 proches) et ouverte (buts probables) : note entre 0 et 1
function matchQuality(m: Match): number {
  const prob = (k: string) => m.markets.find((x) => x.market === k)?.prob;
  const p1 = prob('1');
  const p2 = prob('2');
  const balance = p1 != null && p2 != null ? 1 - Math.min(1, Math.abs(p1 - p2) / 100) : 0.6;
  const open = Math.max(prob('O25') ?? 0, prob('BTTS') ?? 0, (prob('O15') ?? 0) * 0.8) / 100;
  return 0.6 * balance + 0.4 * (open || 0.5);
}

interface Cand { m: Match; leg: Leg; score: number; ai: boolean }

function safetyCand(m: Match, lvl: ValueLevel): Cand | null {
  const pool = m.markets
    .filter((x) => SAFETY_MARKETS.has(x.market) && x.prob >= lvl.safeProb && x.price >= lvl.safePrice)
    .sort((a, b) => b.prob - a.prob || b.price - a.price);
  if (!pool.length) return null;
  return { m, leg: toLeg(m, pool[0]), score: pool[0].prob, ai: aiSupports(m, pool[0].market) };
}

// Booster : victoire sèche (1 / 2), ou marché de buts à cote > 2.00 uniquement si l'analyse IA le soutient
function boostCand(m: Match, lvl: ValueLevel): Cand | null {
  const scored = m.markets
    .filter((x) => x.prob >= lvl.boostProb && x.price > lvl.boostMin
      && (x.market === '1' || x.market === '2'
        || (['O15', 'O25', 'BTTS'].includes(x.market) && aiSupports(m, x.market))))
    .map((x) => {
      const ai = aiSupports(m, x.market);
      return { x, ai, score: x.edge * 100 + (ai ? 6 : 0) + x.prob * 0.15 };
    })
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const top = scored[0];
  return { m, leg: toLeg(m, top.x), score: top.score, ai: top.ai };
}

// Score d'un trio : protège le coupon (≥ 2 gagnants), garde la paire la plus faible rentable,
// favorise la valeur, les rencontres équilibrées/ouvertes et l'accord avec l'analyse IA
function scoreTrio(items: Cand[]): number {
  const [a, b, c] = items.map((i) => i.leg);
  const prob2 = systemProbs([a.prob, b.prob, c.prob]).atLeast2;
  const minPair = Math.min(a.price * b.price, a.price * c.price, b.price * c.price);
  const edges = items.reduce((s, i) => s + Math.max(-0.2, Math.min(0.3, i.leg.edge)), 0);
  const quality = items.reduce((s, i) => s + matchQuality(i.m), 0) / 3;
  const ai = items.filter((i) => i.ai).length;
  return prob2 + Math.min(minPair, 3) * 4 + edges * 40 + quality * 15 + ai * 3;
}

function bestSystem(up: Match[], lvl: ValueLevel): Leg[] | null {
  const safes = up.map((m) => safetyCand(m, lvl)).filter((c): c is Cand => c !== null)
    .sort((a, b) => b.score - a.score).slice(0, 14);
  const boosts = up.map((m) => boostCand(m, lvl)).filter((c): c is Cand => c !== null)
    .sort((a, b) => b.score - a.score).slice(0, 10);
  if (!boosts.length || safes.length < 2) return null;

  let best: Cand[] | null = null;
  let bestScore = -Infinity;
  for (const b of boosts) {
    for (let i = 0; i < safes.length; i++) {
      for (let j = i + 1; j < safes.length; j++) {
        if (safes[i].m.id === b.m.id || safes[j].m.id === b.m.id) continue; // 3 matchs différents
        const trio = [safes[i], safes[j], b];
        const sc = scoreTrio(trio);
        if (sc > bestScore) { bestScore = sc; best = trio; }
      }
    }
  }
  return best ? best.map((c) => c.leg).sort(byTime) : null;
}

function generateValueSystem(up: Match[]): { legs: Leg[]; note?: string } {
  const withOdds = up.filter((m) => m.markets.length > 0);
  if (!withOdds.length) return { legs: [], note: 'Aucun match éligible sur cette période.' };

  for (const lvl of LEVELS) {
    const legs = bestSystem(withOdds, lvl);
    if (legs) return { legs, note: lvl.note };
  }

  // Repli : pas de mix sécurité + booster possible. On propose les meilleures sélections disponibles
  // (3 si possible), sans jamais boucler ni lever d'erreur.
  const last = LEVELS[LEVELS.length - 1];
  const picks = withOdds
    .map((m) => safetyCand(m, last) ?? boostCand(m, last))
    .filter((c): c is Cand => c !== null)
    .sort((a, b) => b.leg.prob - a.leg.prob)
    .slice(0, 3);
  if (!picks.length) return { legs: [], note: 'Aucun match éligible sur cette période.' };
  const legs = picks.map((c) => c.leg).sort(byTime);
  return {
    legs,
    note: legs.length === 3
      ? 'Mix sécurité + booster impossible sur cette période : voici les 3 meilleures sélections disponibles.'
      : `Seulement ${legs.length} match(s) éligible(s) : il en faut 3 pour un Système 2/3 booster.`,
  };
}

// Remplacement dans un Système 2/3 : on garde le rôle de la sélection (sécurité ou booster)
function replaceValueLeg(free: Match[], legs: Leg[], index: number, swapped: Set<number>): Leg | null {
  const role = legRoles(legs)[index];
  for (const lvl of LEVELS) { // du plus strict au plus souple
    const build = (list: Match[]) =>
      list.map((m) => (role === 'boost' ? boostCand(m, lvl) : safetyCand(m, lvl)))
        .filter((c): c is Cand => c !== null);
    let cands = build(free.filter((m) => !swapped.has(m.id)));
    if (!cands.length) cands = build(free);
    if (cands.length) return cands.sort((a, b) => b.score - a.score)[0].leg;
  }
  return null;
}

export function generateTicket(
  matches: Match[],
  mode: Mode,
  opts: { target?: number },
): { legs: Leg[]; note?: string } {
  const up = upcoming(matches);
  if (mode === 'value') return generateValueSystem(up); // 3 matchs, Système 2/3 booster
  const cands = up.map((m) => pickForMatch(m, mode)).filter(notNull);
  if (!cands.length) return { legs: [], note: 'Aucun match éligible sur cette période.' };

  if (mode === 'safe') {
    cands.sort((a, b) => b.prob - a.prob);
    const legs = cands.slice(0, 5).sort(byTime);
    return {
      legs,
      note: legs.length < 3 ? `Seulement ${legs.length} match(s) à +75% sur cette période.` : undefined,
    };
  }

  // Mode cote cible : on cherche la combinaison la plus probable dont la cote atteint la cible
  const T = Math.max(1.2, opts.target || 3);
  cands.sort((a, b) => b.prob - a.prob);
  const pool = cands.slice(0, 14);
  let bestMask = 1;
  let bestScore = -Infinity;
  for (let mask = 1; mask < 1 << pool.length; mask++) {
    let prod = 1;
    let prob = 1;
    let n = 0;
    for (let i = 0; i < pool.length; i++) {
      if (mask & (1 << i)) { prod *= pool[i].price; prob *= pool[i].prob / 100; n++; }
    }
    if (n > 10) continue;
    const inWindow = prod >= T && prod <= T * 1.2;
    const score = inWindow ? 1000 + prob * 100 - n * 0.01 : -Math.abs(Math.log(prod / T)) * 100 + prob;
    if (score > bestScore) { bestScore = score; bestMask = mask; }
  }
  const legs = pool.filter((_, i) => bestMask & (1 << i)).sort(byTime);
  const t = totals(legs);
  const note = t.total < T || t.total > T * 1.2
    ? `Cote cible approchée : ${t.total.toFixed(2)} (pas assez de matchs éligibles pour faire mieux).`
    : undefined;
  return { legs, note };
}

// Remplace un match du ticket par une autre proposition équivalente
export function replaceLeg(
  matches: Match[],
  legs: Leg[],
  index: number,
  mode: Mode,
  swapped: Set<number>,
): Leg | null {
  const old = legs[index];
  const used = new Set(legs.map((l) => l.matchId));
  const free = upcoming(matches).filter((m) => !used.has(m.id));
  if (mode === 'value' && legs.length === 3) return replaceValueLeg(free, legs, index, swapped);
  const build = (list: Match[]) =>
    list.map((m) => pickForMatch(m, mode, mode === 'value')).filter(notNull);
  let cands = build(free.filter((m) => !swapped.has(m.id)));
  if (!cands.length) cands = build(free);
  if (!cands.length) return null;
  if (mode === 'safe') {
    cands.sort((a, b) => b.prob - a.prob);
  } else {
    cands.sort(
      (a, b) =>
        Math.abs(Math.log(a.price / old.price)) - Math.abs(Math.log(b.price / old.price)) ||
        b.prob - a.prob,
    );
  }
  return cands[0];
}
