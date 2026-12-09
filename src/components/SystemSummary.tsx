import type { Leg } from '../types';
import { computeSystem23 } from '../lib/system23';
import { fmtFcfa } from '../lib/share';

// Résumé d'un Système 2/3 : mise répartie sur 3 paires, gains minimum et maximum, probabilité
export default function SystemSummary({ legs, stake }: { legs: Leg[]; stake: number }) {
  if (legs.length !== 3) return null;
  const s = computeSystem23(legs, stake);
  const hasStake = s.stake > 0;

  return (
    <div className="card space-y-3">
      <div>
        <p className="text-sm font-bold text-white">Système 2/3 booster</p>
        <p className="text-[11px] text-gray-400">
          {hasStake
            ? `Mise ${fmtFcfa(s.stake)} = 3 paires de ${fmtFcfa(s.perPair)}`
            : 'Saisis une mise pour voir les gains estimés.'}
        </p>
      </div>

      <ul className="space-y-1.5">
        {s.pairs.map((p) => (
          <li key={`${p.a}-${p.b}`}
            className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-xs">
            <span className="text-gray-300">Match {p.a + 1} + Match {p.b + 1}</span>
            <span>
              <b className="text-white">{p.odds.toFixed(2)}</b>
              {hasStake && <span className="text-gray-400"> → {fmtFcfa(p.gain)}</span>}
            </span>
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg border border-white/10 p-2">
          <p className="text-[11px] text-gray-400">Cote combinée (3 matchs)</p>
          <p className="text-lg font-extrabold text-gold-300">{s.reference.toFixed(2)}</p>
        </div>
        <div className="rounded-lg border border-white/10 p-2">
          <p className="text-[11px] text-gray-400">Probabilité estimée</p>
          <p className="text-lg font-extrabold text-emerald-300">{Math.round(s.prob2)}%</p>
          <p className="text-[10px] text-gray-500">2 sur 3 min. · 3 sur 3 : {Math.round(s.prob3)}%</p>
        </div>
        <div className="rounded-lg border border-white/10 p-2">
          <p className="text-[11px] text-gray-400">Gain min. dès 2 gagnants</p>
          <p className="text-sm font-extrabold text-white">{hasStake ? fmtFcfa(s.minGain) : '—'}</p>
          <p className="text-[10px] text-gray-500">paire la plus faible</p>
        </div>
        <div className="rounded-lg border border-white/10 p-2">
          <p className="text-[11px] text-gray-400">Gain si 3 gagnants</p>
          <p className="text-sm font-extrabold text-white">{hasStake ? fmtFcfa(s.fullGain) : '—'}</p>
          <p className="text-[10px] text-gray-500">somme des 3 paires</p>
        </div>
      </div>

      {hasStake && s.minGain < s.stake && (
        <p className="text-[11px] text-gray-400">
          Gains = retour total (mise incluse). Avec seulement 2 gagnants, le retour peut être inférieur à la mise.
        </p>
      )}
    </div>
  );
}
