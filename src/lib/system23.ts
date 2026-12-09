import type { Leg, Mode } from '../types';

// Système 2/3 : 3 sélections, 3 paires (1+2, 1+3, 2+3), la mise est répartie à parts égales.

export interface PairInfo {
  /** Indices (0, 1 ou 2) des deux sélections de la paire */
  a: number;
  b: number;
  /** Cote de la paire = produit des deux cotes */
  odds: number;
  /** Retour si cette paire seule gagne : (mise / 3) × cote */
  gain: number;
}

export interface System23 {
  stake: number;
  perPair: number;
  pairs: PairInfo[];
  /** Cote combinée de référence : produit des 3 cotes */
  reference: number;
  /** Retour minimum dès 2 gagnants sur 3 : la paire la plus faible */
  minGain: number;
  /** Retour si les 3 matchs gagnent : somme des 3 paires */
  fullGain: number;
  /** Probabilité (%) d'avoir au moins 2 gagnants sur 3 */
  prob2: number;
  /** Probabilité (%) d'avoir les 3 gagnants */
  prob3: number;
}

const PAIRS: [number, number][] = [[0, 1], [0, 2], [1, 2]];

/** Le Ticket Value est un Système 2/3 dès qu'il contient exactement 3 sélections. */
export const isSystem23 = (mode: Mode, legs: Leg[]) => mode === 'value' && legs.length === 3;

/** Probabilités (en %) d'au moins 2 gagnants et de 3 gagnants, à partir des probabilités (en %) des 3 sélections. */
export function systemProbs(probs: [number, number, number]): { atLeast2: number; all3: number } {
  const [p1, p2, p3] = probs.map((p) => Math.min(1, Math.max(0, p / 100)));
  const all3 = p1 * p2 * p3;
  const exactly2 = p1 * p2 * (1 - p3) + p1 * p3 * (1 - p2) + p2 * p3 * (1 - p1);
  return { atLeast2: (all3 + exactly2) * 100, all3: all3 * 100 };
}

/** Calcule le Système 2/3 pour exactement 3 sélections. La mise peut être 0 (les gains valent alors 0). */
export function computeSystem23(legs: Leg[], stake: number): System23 {
  if (legs.length !== 3) throw new Error('Le Système 2/3 demande exactement 3 sélections');
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 0;
  const perPair = safeStake / 3;
  const pairs: PairInfo[] = PAIRS.map(([a, b]) => {
    const odds = legs[a].price * legs[b].price;
    return { a, b, odds, gain: perPair * odds };
  });
  const probs = systemProbs([legs[0].prob, legs[1].prob, legs[2].prob]);
  return {
    stake: safeStake,
    perPair,
    pairs,
    reference: legs[0].price * legs[1].price * legs[2].price,
    minGain: Math.min(...pairs.map((p) => p.gain)),
    fullGain: pairs.reduce((s, p) => s + p.gain, 0),
    prob2: probs.atLeast2,
    prob3: probs.all3,
  };
}

/** Rôle de chaque sélection : le « booster » est celle qui a la cote la plus haute, les deux autres sont la sécurité. */
export function legRoles(legs: Leg[]): ('boost' | 'safe')[] {
  if (legs.length !== 3) return legs.map(() => 'safe');
  let top = 0;
  legs.forEach((l, i) => { if (l.price > legs[top].price) top = i; });
  return legs.map((_, i) => (i === top ? 'boost' : 'safe'));
}
