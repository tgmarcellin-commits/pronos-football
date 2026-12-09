import { X } from 'lucide-react';
import type { Coupon } from '../types';
import { MODES } from '../lib/labels';
import { fmtDate, fmtFcfa } from '../lib/share';
import CouponShare from './CouponShare';
import SystemSummary from './SystemSummary';
import { isSystem23 } from '../lib/system23';
import PromoBlock from './PromoBlock';

export default function CouponView({ coupon, onClose }: { coupon: Coupon; onClose: () => void }) {
  const modeLabel = MODES.find((m) => m.id === coupon.mode)?.label || 'Ticket';
  const now = Date.now();

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-white">
          Coupon <span className="font-mono tracking-widest text-gold-300">{coupon.code}</span>
        </h2>
        <button type="button" className="btn-ghost !px-3 !py-2" onClick={onClose} aria-label="Fermer le coupon">
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="text-xs text-gray-400">
        {modeLabel} · enregistré le {fmtDate(coupon.created_at)}. Les cotes sont celles de l'enregistrement :
        vérifie-les chez le bookmaker.
      </p>

      {coupon.legs.map((l, i) => (
        <div key={`${l.matchId}-${i}`} className="card">
          <p className="truncate text-[11px] text-gray-400">{l.league} · {fmtDate(l.commence_time)}</p>
          <p className="text-sm font-bold text-white">{l.home} vs {l.away}</p>
          <p className="mt-0.5 text-sm text-emerald-300">{l.label}</p>
          <p className="text-xs text-gray-400">
            Cote <b className="text-white">{l.price.toFixed(2)}</b> ({l.bookmaker}) · {l.prob}%
            {new Date(l.commence_time).getTime() < now && (
              <span className="pill ml-2 border-red-500/40 bg-red-500/10 text-red-300">Commencé</span>
            )}
          </p>
        </div>
      ))}

      {isSystem23(coupon.mode, coupon.legs) ? (
        <SystemSummary legs={coupon.legs} stake={coupon.stake} />
      ) : (
        <div className="card grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="text-[11px] text-gray-400">Cote totale</p>
            <p className="text-lg font-extrabold text-gold-300">{coupon.total_odds.toFixed(2)}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400">Probabilité</p>
            <p className="text-lg font-extrabold text-emerald-300">{Math.round(coupon.combined_prob)}%</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400">Gain potentiel</p>
            <p className="text-sm font-extrabold text-white">{fmtFcfa(coupon.potential_gain)}</p>
            <p className="text-[10px] text-gray-500">Mise {fmtFcfa(coupon.stake)}</p>
          </div>
        </div>
      )}

      <PromoBlock promo={{ ...coupon.promo, bonus_text: '' }} />
      <CouponShare coupon={coupon} />
    </section>
  );
}
