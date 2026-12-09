import type { Leg, PromoLike } from '../types';
import type { System23 } from './system23';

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

// Lignes de partage d'un Système 2/3 (cotes des paires, gains, probabilité)
export function systemShareLines(s: System23): string[] {
  return [
    `🧩 Système 2/3 : 3 paires de ${fmtFcfa(s.perPair)} (mise ${fmtFcfa(s.stake)})`,
    ...s.pairs.map((p) => `   • Match ${p.a + 1} + ${p.b + 1} : cote *${p.odds.toFixed(2)}*`),
    `💰 Cote combinée des 3 matchs : *${s.reference.toFixed(2)}*`,
    `✅ Dès 2 gagnants : gain min. *${fmtFcfa(s.minGain)}*`,
    `🏆 3 gagnants : gain *${fmtFcfa(s.fullGain)}*`,
    `📊 Probabilité estimée : ${Math.round(s.prob2)}% (2 sur 3 min.) · ${Math.round(s.prob3)}% (3 sur 3)`,
  ];
}

export function buildShareText(a: {
  legs: Leg[];
  total: number;
  prob: number;
  stake: number;
  modeLabel: string;
  promo?: PromoLike | null;
  origin: string;
  /** Ticket Value : détail du Système 2/3 à la place du total classique */
  system?: System23 | null;
}): string {
  const L: string[] = [];
  L.push(`🔥 *${a.modeLabel.toUpperCase()}* — ${a.legs.length} match${a.legs.length > 1 ? 's' : ''}`, '');
  a.legs.forEach((l, i) => {
    L.push(`${i + 1}. ⚽ *${l.home} vs ${l.away}*`);
    L.push(`   ${fmtDate(l.commence_time)}`);
    L.push(`   ➜ ${l.label} @ *${l.price.toFixed(2)}* (${l.bookmaker})`);
  });
  if (a.system) {
    L.push('', ...systemShareLines(a.system));
  } else {
    L.push(
      '',
      `💰 Cote totale : *${a.total.toFixed(2)}*`,
      `📊 Probabilité estimée : ${Math.round(a.prob)}%`,
      `🎯 Mise ${fmtFcfa(a.stake)} → Gain potentiel *${fmtFcfa(a.stake * a.total)}*`,
    );
  }
  if (a.promo) {
    if (a.promo.promo_code) L.push('', `🎁 Code promo ${a.promo.bookmaker_name} : *${a.promo.promo_code}*`);
    if (a.promo.bonus_text) L.push(a.promo.bonus_text);
    const url = safeUrl(a.promo.affiliate_url);
    if (url) L.push(`👉 ${url}`);
  }
  L.push('', `📲 Plus de pronostics : ${a.origin}`, '⚠️ Cotes indicatives, à vérifier chez le bookmaker. +18 | Jouez responsable.');
  return L.join('\n');
}
