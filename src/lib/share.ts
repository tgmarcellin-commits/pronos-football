import type { Leg, PromoLike } from '../types';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export const fmtFcfa = (n: number) =>
  `${Math.round(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', {
    weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });

export const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : '');

export function buildShareText(a: {
  legs: Leg[];
  total: number;
  prob: number;
  stake: number;
  modeLabel: string;
  promo?: PromoLike | null;
  origin: string;
}): string {
  const L: string[] = [];
  L.push(`🔥 *${a.modeLabel.toUpperCase()}* — ${a.legs.length} match${a.legs.length > 1 ? 's' : ''}`, '');
  a.legs.forEach((l, i) => {
    L.push(`${i + 1}. ⚽ *${l.home} vs ${l.away}*`);
    L.push(`   ${fmtDate(l.commence_time)}`);
    L.push(`   ➜ ${l.label} @ *${l.price.toFixed(2)}* (${l.bookmaker})`);
  });
  L.push(
    '',
    `💰 Cote totale : *${a.total.toFixed(2)}*`,
    `📊 Probabilité estimée : ${Math.round(a.prob)}%`,
    `🎯 Mise ${fmtFcfa(a.stake)} → Gain potentiel *${fmtFcfa(a.stake * a.total)}*`,
  );
  if (a.promo) {
    if (a.promo.promo_code) L.push('', `🎁 Code promo ${a.promo.bookmaker_name} : *${a.promo.promo_code}*`);
    if (a.promo.bonus_text) L.push(a.promo.bonus_text);
    const url = safeUrl(a.promo.affiliate_url);
    if (url) L.push(`👉 ${url}`);
  }
  L.push('', `📲 Plus de pronostics : ${a.origin}`, '⚠️ Cotes indicatives, à vérifier chez le bookmaker. +18 | Jouez responsable.');
  return L.join('\n');
}
