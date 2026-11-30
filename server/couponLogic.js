import crypto from 'node:crypto';

// 23 lettres (sans I, L, O) + 8 chiffres (sans 0 et 1) = 31 caractères non ambigus
export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[A-HJKMNP-Z2-9]{5,6}$/;

// Promo utilisée si aucune promo active n'est disponible (base absente ou vide)
export const DEFAULT_PROMO = { bookmaker_name: '1xBet', promo_code: '1x_6326461', affiliate_url: '' };

const MARKETS = new Set(['1', 'N', '2', '1X', 'X2', 'O15', 'O25', 'BTTS']);
const bad = (message) => Object.assign(new Error(message), { status: 400 });

export function generateCode(len = 6) {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}

// Retourne le code normalisé (majuscules) ou '' s'il est invalide
export function normalizeCode(input) {
  const s = String(input ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(s) ? s : '';
}

export function cleanLegs(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 15) {
    throw bad('Ticket invalide : 1 à 15 sélections');
  }
  const s = (v, max) => String(v ?? '').trim().slice(0, max);
  return raw.map((l) => {
    const price = Number(l?.price);
    const prob = Number(l?.prob);
    const t = new Date(l?.commence_time);
    if (
      !(price > 1 && price < 1000) || !(prob >= 0 && prob <= 100) || isNaN(t) ||
      !MARKETS.has(l?.market) || !s(l?.home, 80) || !s(l?.away, 80)
    ) {
      throw bad('Sélection invalide dans le ticket');
    }
    return {
      matchId: Number.isInteger(l.matchId) ? l.matchId : 0,
      home: s(l.home, 80),
      away: s(l.away, 80),
      league: s(l.league, 80),
      commence_time: t.toISOString(),
      market: l.market,
      label: s(l.label, 120),
      price: Math.round(price * 100) / 100,
      bookmaker: s(l.bookmaker, 60),
      prob: Math.round(prob),
      edge: Math.max(-1, Math.min(1, Number(l.edge) || 0)),
    };
  });
}

// Les totaux sont recalculés côté serveur : on ne fait pas confiance au client
export function computeTotals(legs, stake) {
  const total = Math.round(legs.reduce((a, l) => a * l.price, 1) * 100) / 100;
  if (total > 100000) throw bad('Cote totale trop élevée');
  const prob = Math.round(legs.reduce((a, l) => a * (l.prob / 100), 1) * 10000) / 100;
  return { total_odds: total, combined_prob: prob, potential_gain: Math.round(stake * total) };
}

export function cleanStake(v) {
  return Math.round(Math.min(1e8, Math.max(0, Number(v) || 0)));
}

// Expire 3 h après le dernier match (minimum 24 h, maximum 31 jours)
export function computeExpiry(legs, now = Date.now()) {
  const times = legs.map((l) => new Date(l.commence_time).getTime()).filter(Number.isFinite);
  const last = Math.max(now, ...times);
  return new Date(Math.min(Math.max(last + 3 * 3600e3, now + 24 * 3600e3), now + 31 * 864e5));
}
