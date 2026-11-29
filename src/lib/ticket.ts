import type { Leg, Market, Match, Mode } from '../types';
import { pickLabel } from './labels';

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

export function generateTicket(
  matches: Match[],
  mode: Mode,
  opts: { target?: number },
): { legs: Leg[]; note?: string } {
  const up = upcoming(matches);
  let cands = up.map((m) => pickForMatch(m, mode)).filter(notNull);
  if (mode === 'value' && cands.length < 3) {
    cands = up.map((m) => pickForMatch(m, mode, true)).filter(notNull);
  }
  if (!cands.length) return { legs: [], note: 'Aucun match éligible sur cette période.' };

  if (mode === 'safe') {
    cands.sort((a, b) => b.prob - a.prob);
    const legs = cands.slice(0, 5).sort(byTime);
    return {
      legs,
      note: legs.length < 3 ? `Seulement ${legs.length} match(s) à +75% sur cette période.` : undefined,
    };
  }

  if (mode === 'value') {
    cands.sort((a, b) => b.edge - a.edge);
    return { legs: cands.slice(0, 4).sort(byTime) };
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
