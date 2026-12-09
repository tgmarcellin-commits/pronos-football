import type { Coupon } from '../types';
import { fmtDate, fmtFcfa, safeUrl, systemShareLines } from './share';
import { computeSystem23, isSystem23 } from './system23';

export const CODE_RE = /^[A-HJKMNP-Z2-9]{5,6}$/;

// Le lien utilise l'adresse courante du navigateur : aucun domaine en dur
export const couponUrl = (code: string) => `${window.location.origin}/c/${code}`;

// Accepte un code seul ("pf4k9m"), un lien ".../c/PF4K9M" ou un lien "?coupon=PF4K9M"
export function extractCode(input: string): string {
  let s = input.trim();
  const path = s.match(/\/c\/([A-Za-z0-9]+)/);
  if (path) {
    s = path[1];
  } else {
    const q = s.match(/[?&]coupon=([A-Za-z0-9]+)/i);
    if (q) s = q[1];
  }
  s = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(s) ? s : '';
}

export function couponShareText(c: Coupon): string {
  const L: string[] = [];
  L.push(`🎟️ *COUPON PRONOSFOOT : ${c.code}*`, '');
  c.legs.forEach((l, i) => {
    L.push(`${i + 1}. ⚽ *${l.home} vs ${l.away}*`);
    L.push(`   ➜ ${l.label} @ *${l.price.toFixed(2)}*`);
  });
  if (isSystem23(c.mode, c.legs)) {
    L.push('', ...systemShareLines(computeSystem23(c.legs, c.stake)));
  } else {
    L.push(
      '',
      `💰 Cote totale : *${c.total_odds.toFixed(2)}*`,
      `🎯 Mise ${fmtFcfa(c.stake)} → Gain potentiel *${fmtFcfa(c.potential_gain)}*`,
    );
  }
  L.push(
    '',
    `🔑 Code coupon : *${c.code}*`,
    `🔗 Charge-le en 1 clic : ${couponUrl(c.code)}`,
  );
  if (c.promo.promo_code) L.push('', `🎁 Code promo ${c.promo.bookmaker_name} : *${c.promo.promo_code}*`);
  const url = safeUrl(c.promo.affiliate_url);
  if (url) L.push(`👉 ${url}`);
  L.push('', `⏳ Valable jusqu'au ${fmtDate(c.expires_at)}`, '⚠️ Cotes indicatives, à vérifier chez le bookmaker. +18 | Jouez responsable.');
  return L.join('\n');
}
