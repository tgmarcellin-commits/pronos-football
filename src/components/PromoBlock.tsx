import { Copy, ExternalLink, Gift } from 'lucide-react';
import type { Promo, PromoLike } from '../types';
import { copyText, safeUrl } from '../lib/share';
import { toast } from './Toast';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Choisit la promo du bookmaker proposant la meilleure cote, sinon la promo principale
export function pickPromo(promos: Promo[], bookmaker?: string): Promo | null {
  if (!promos.length) return null;
  if (bookmaker) {
    const found = promos.find((p) => norm(p.bookmaker_name) === norm(bookmaker));
    if (found) return found;
  }
  return promos.find((p) => p.is_default) || promos.find((p) => p.is_featured) || promos[0];
}

export default function PromoBlock({ promo }: { promo: PromoLike }) {
  const url = safeUrl(promo.affiliate_url);

  async function copy() {
    const ok = await copyText(promo.promo_code);
    toast(ok ? 'Code copié !' : 'Copie impossible');
  }

  return (
    <div className="rounded-xl border border-gold-500/30 bg-gradient-to-r from-gold-500/10 to-emerald-500/10 p-3">
      {promo.bonus_text && (
        <div className="flex items-start gap-2">
          <Gift className="mt-0.5 h-4 w-4 shrink-0 text-gold-400" />
          <p className="text-xs leading-snug text-gray-300">{promo.bonus_text}</p>
        </div>
      )}
      {promo.promo_code && (
        <button
          type="button"
          onClick={copy}
          className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-gold-500/50 bg-ink-900/70 px-3 py-2 text-left"
        >
          <span className="flex items-center gap-2">
            <span className="pill border-gold-500/40 bg-gold-500/15 text-gold-300">Code promo</span>
            <span className="font-mono text-sm font-bold tracking-wide text-white">{promo.promo_code}</span>
          </span>
          <span className="flex items-center gap-1 text-xs font-semibold text-gold-300">
            <Copy className="h-3.5 w-3.5" /> Copier le code
          </span>
        </button>
      )}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="btn-primary mt-2 w-full"
        >
          Parier sur {promo.bookmaker_name}
          <ExternalLink className="h-4 w-4" />
        </a>
      )}
    </div>
  );
}
