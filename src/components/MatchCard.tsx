import { useState } from 'react';
import { Clock, Flame } from 'lucide-react';
import type { Market, Match, Promo } from '../types';
import { BADGES, pickLabel } from '../lib/labels';
import { fmtDate } from '../lib/share';
import AiAnalysis from './AiAnalysis';
import PromoBlock, { pickPromo } from './PromoBlock';

const chipTone = (m: Market) =>
  m.badge === 'safe' ? 'border-emerald-500/40 bg-emerald-500/10'
  : m.badge === 'value' ? 'border-gold-500/40 bg-gold-500/10'
  : m.badge === 'risky' ? 'border-red-500/25 bg-red-500/5'
  : 'border-white/10 bg-white/5';

export default function MatchCard({ m, promos }: { m: Match; promos: Promo[] }) {
  const [sel, setSel] = useState<string | null>(null);
  // Les cotes sont facultatives : la carte s'affiche même sans aucun marché
  const markets = m.markets ?? [];
  const active = markets.length
    ? markets.find((x) => x.market === sel) || [...markets].sort((a, b) => b.prob - a.prob)[0]
    : null;
  const promo = pickPromo(promos, active?.bookmaker);
  const badge = active ? BADGES[active.badge] : null;

  return (
    <article className="card space-y-3">
      <div className="flex items-center justify-between text-xs text-gray-400">
        <span className="truncate font-medium text-gold-300">{m.league}</span>
        <span className="flex shrink-0 items-center gap-1">
          <Clock className="h-3.5 w-3.5" /> {fmtDate(m.commence_time)}
        </span>
      </div>

      <h3 className="text-base font-bold leading-tight text-white">
        {m.home_team} <span className="font-normal text-gray-500">vs</span> {m.away_team}
      </h3>

      <AiAnalysis m={m} />

      {active && badge && (
        <>
          <div className="grid grid-cols-4 gap-1.5">
            {markets.map((x) => (
              <button
                key={x.market}
                type="button"
                onClick={() => setSel(x.market)}
                className={`rounded-lg border px-1 py-1.5 text-center transition ${chipTone(x)} ${
                  active.market === x.market ? 'ring-2 ring-emerald-400' : ''
                }`}
              >
                <div className="text-[10px] font-medium text-gray-400">{x.label}</div>
                <div className="text-sm font-bold text-white">{x.price.toFixed(2)}</div>
                <div className="mx-1 mt-0.5 h-1 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-emerald-400" style={{ width: `${x.prob}%` }} />
                </div>
                <div className="mt-0.5 text-[10px] font-semibold text-emerald-300">{x.prob}%</div>
              </button>
            ))}
          </div>
          <div className="rounded-xl bg-ink-900/70 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`pill ${badge.cls}`}>{badge.text}</span>
              {active.value && active.badge !== 'value' && (
                <span className={`pill ${BADGES.value.cls}`}>
                  <Flame className="mr-1 h-3 w-3" /> Value Bet
                </span>
              )}
            </div>
            <p className="mt-2 text-sm font-semibold text-white">{pickLabel(m, active.market)}</p>
            <p className="mt-0.5 text-xs text-gray-400">
              Meilleure cote <b className="text-white">{active.price.toFixed(2)}</b> chez{' '}
              <b className="text-gold-300">{active.bookmaker}</b> · probabilité{' '}
              <b className="text-emerald-300">{active.prob}%</b> · confiance {active.confidence}%
            </p>
          </div>
        </>
      )}

      {promo && <PromoBlock promo={promo} />}
    </article>
  );
}
