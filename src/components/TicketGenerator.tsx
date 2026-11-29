import { useRef, useState } from 'react';
import {
  Copy, Loader2, MessageCircle, RefreshCw, ShieldCheck, Target, Zap,
} from 'lucide-react';
import { api } from '../api';
import type { Leg, Match, Mode, Period, Promo } from '../types';
import { PERIODS, fetchMatches } from '../lib/periods';
import { MODES } from '../lib/labels';
import { generateTicket, replaceLeg, totals } from '../lib/ticket';
import { buildShareText, copyText, fmtDate, fmtFcfa } from '../lib/share';
import PromoBlock, { pickPromo } from './PromoBlock';
import { toast } from './Toast';

const MODE_ICON = { safe: ShieldCheck, target: Target, value: Zap } as const;
const num = (s: string) => parseFloat(s.replace(',', '.')) || 0;

export default function TicketGenerator({ promos, initialPeriod }: { promos: Promo[]; initialPeriod: Period }) {
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [mode, setMode] = useState<Mode>('safe');
  const [stake, setStake] = useState('1000');
  const [target, setTarget] = useState('5.00');
  const [pool, setPool] = useState<Match[]>([]);
  const [legs, setLegs] = useState<Leg[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const swapped = useRef<Set<number>>(new Set());

  async function generate() {
    setBusy(true);
    try {
      const { matches } = await fetchMatches(period);
      setPool(matches);
      swapped.current = new Set();
      const r = generateTicket(matches, mode, { target: num(target) });
      setLegs(r.legs);
      setNote(r.note || '');
      if (r.legs.length) {
        const t = totals(r.legs);
        api('/api/tickets', {
          method: 'POST',
          body: { mode, period, stake: num(stake), total_odds: t.total, combined_prob: t.prob, legs: r.legs },
        }).catch(() => { /* statistiques facultatives */ });
      }
    } catch {
      toast('Chargement des matchs impossible');
    } finally {
      setBusy(false);
    }
  }

  function replace(i: number) {
    if (!legs) return;
    const next = replaceLeg(pool, legs, i, mode, swapped.current);
    if (!next) { toast('Aucun autre match disponible'); return; }
    swapped.current.add(legs[i].matchId);
    const copy = [...legs];
    copy[i] = next;
    setLegs(copy);
  }

  const t = legs && legs.length ? totals(legs) : null;
  const promo = pickPromo(promos);
  const modeLabel = MODES.find((m) => m.id === mode)?.label || 'Ticket';
  const shareText = () =>
    buildShareText({
      legs: legs || [], total: t?.total || 0, prob: t?.prob || 0, stake: num(stake),
      modeLabel, promo, origin: window.location.origin,
    });

  async function copyTicket() {
    toast((await copyText(shareText())) ? 'Ticket copié !' : 'Copie impossible');
  }
  function whatsapp() {
    window.open(`https://wa.me/?text=${encodeURIComponent(shareText())}`, '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-4">
        <div>
          <span className="label">Période</span>
          <div className="grid grid-cols-4 gap-1.5">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`rounded-lg border px-1 py-2 text-[11px] font-semibold leading-tight ${
                  period === p.id
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-white/5 text-gray-300'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="label">Mode de génération</span>
          <div className="space-y-1.5">
            {MODES.map((m) => {
              const Icon = MODE_ICON[m.id];
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left ${
                    mode === m.id ? 'border-gold-500/60 bg-gold-500/10' : 'border-white/10 bg-white/5'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${mode === m.id ? 'text-gold-400' : 'text-gray-400'}`} />
                  <span>
                    <span className="block text-sm font-semibold text-white">{m.label}</span>
                    <span className="block text-xs text-gray-400">{m.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="stake">Mise (FCFA)</label>
            <input id="stake" className="input" inputMode="numeric" value={stake}
              onChange={(e) => setStake(e.target.value.replace(/[^\d]/g, ''))} />
          </div>
          {mode === 'target' && (
            <div>
              <label className="label" htmlFor="target">Cote totale souhaitée</label>
              <input id="target" className="input" inputMode="decimal" value={target}
                onChange={(e) => setTarget(e.target.value)} />
              <div className="mt-1.5 flex gap-1.5">
                {['3.00', '5.00', '10.00'].map((v) => (
                  <button key={v} type="button" onClick={() => setTarget(v)}
                    className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-xs text-gray-300">
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <button type="button" className="btn-primary w-full" onClick={generate} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
          Générer mon ticket
        </button>
      </section>

      {legs && !legs.length && (
        <p className="card text-sm text-gray-300">{note || 'Aucun match éligible.'}</p>
      )}

      {legs && t && (
        <section className="space-y-3">
          {note && <p className="rounded-xl border border-gold-500/30 bg-gold-500/10 p-3 text-xs text-gold-300">{note}</p>}

          {legs.map((l, i) => (
            <div key={l.matchId} className="card flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] text-gray-400">{l.league} · {fmtDate(l.commence_time)}</p>
                <p className="text-sm font-bold text-white">{l.home} vs {l.away}</p>
                <p className="mt-0.5 text-sm text-emerald-300">{l.label}</p>
                <p className="text-xs text-gray-400">
                  Cote <b className="text-white">{l.price.toFixed(2)}</b> ({l.bookmaker}) · {l.prob}%
                </p>
              </div>
              <button type="button" onClick={() => replace(i)} aria-label="Remplacer ce match"
                title="Remplacer ce match"
                className="rounded-lg border border-white/15 bg-white/5 p-2 text-gray-200 active:scale-95">
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          ))}

          <div className="card grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-[11px] text-gray-400">Cote totale</p>
              <p className="text-lg font-extrabold text-gold-300">{t.total.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[11px] text-gray-400">Probabilité</p>
              <p className="text-lg font-extrabold text-emerald-300">{t.prob.toFixed(0)}%</p>
            </div>
            <div>
              <p className="text-[11px] text-gray-400">Gain potentiel</p>
              <p className="text-sm font-extrabold text-white">{fmtFcfa(num(stake) * t.total)}</p>
            </div>
          </div>

          {promo && <PromoBlock promo={promo} />}

          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost" onClick={copyTicket}>
              <Copy className="h-4 w-4" /> Copier
            </button>
            <button type="button" className="btn-gold" onClick={whatsapp}>
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
