import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, ShieldCheck, Ticket, Trophy, ListChecks } from 'lucide-react';
import { api } from '../api';
import type { Coupon, LastSync, Match, Period, Promo } from '../types';
import { PERIODS, fetchMatches } from '../lib/periods';
import { extractCode } from '../lib/coupon';
import MatchCard from '../components/MatchCard';
import TicketGenerator from '../components/TicketGenerator';
import CouponLoader from '../components/CouponLoader';
import CouponView from '../components/CouponView';

type View = 'matches' | 'strong' | 'ticket';

export default function Home() {
  const [view, setView] = useState<View>('matches');
  const [period, setPeriod] = useState<Period>('today');
  const [matches, setMatches] = useState<Match[]>([]);
  const [lastSync, setLastSync] = useState<LastSync | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [promos, setPromos] = useState<Promo[]>([]);
  const [coupon, setCoupon] = useState<Coupon | null>(null);
  const [couponError, setCouponError] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);

  useEffect(() => {
    api<{ promos: Promo[] }>('/api/promos').then((r) => setPromos(r.promos)).catch(() => { /* ignore */ });
  }, []);

  const loadCoupon = useCallback(async (raw: string) => {
    const code = extractCode(raw);
    if (!code) {
      setCouponError('Code invalide : saisis 5 ou 6 caractères (lettres et chiffres).');
      return;
    }
    setCouponBusy(true);
    setCouponError('');
    try {
      const r = await api<{ coupon: Coupon }>(`/api/coupons/${code}`);
      setCoupon(r.coupon);
      setView('ticket');
      window.history.replaceState(null, '', `/c/${r.coupon.code}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setCouponError(e instanceof Error ? e.message : 'Chargement du coupon impossible');
    } finally {
      setCouponBusy(false);
    }
  }, []);

  function closeCoupon() {
    setCoupon(null);
    setCouponError('');
    window.history.replaceState(null, '', '/');
  }

  // Ouverture directe : /c/CODE ou ?coupon=CODE
  useEffect(() => {
    const m = window.location.pathname.match(/^\/c\/([^/]+)\/?$/i);
    const q = new URLSearchParams(window.location.search).get('coupon');
    const raw = m?.[1] || q;
    if (raw) loadCoupon(raw);
  }, [loadCoupon]);

  const needData = view !== 'ticket';
  useEffect(() => {
    if (!needData) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchMatches(period)
      .then((r) => { if (!cancelled) { setMatches(r.matches); setLastSync(r.last_sync); } })
      .catch((e: Error) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });

    // Rafraîchissement silencieux : les matchs synchronisés et les analyses IA qui arrivent
    // apparaissent sans recharger la page (toutes les 60 s et au retour sur l'onglet).
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      fetchMatches(period)
        .then((r) => { if (!cancelled) { setMatches(r.matches); setLastSync(r.last_sync); setError(''); } })
        .catch(() => { /* on garde l'affichage actuel */ });
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [period, needData]);

  const strong = useMemo(() => matches.filter((m) => m.ai_confidence === 'Élevée'), [matches]);
  const list = view === 'strong' ? strong : matches;

  const views: { id: View; label: string; icon: typeof Trophy }[] = [
    { id: 'matches', label: 'Matchs', icon: ListChecks },
    { id: 'strong', label: 'Confiance Élevée (IA)', icon: ShieldCheck },
    { id: 'ticket', label: 'Générateur', icon: Ticket },
  ];

  return (
    <div className="mx-auto min-h-screen max-w-xl">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink-950/90 px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur">
        <div className="mb-3 flex items-center gap-2">
          <Trophy className="h-6 w-6 text-gold-400" />
          <h1 className="text-xl font-extrabold tracking-tight text-white">
            Pronos<span className="text-emerald-400">Foot</span>
          </h1>
          <span className="ml-auto text-[11px] text-gray-400">Analyses IA & pronostics</span>
        </div>

        <div className="mb-2 grid grid-cols-[1fr_1.6fr_1fr] gap-1.5">
          {views.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              className={`flex items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-[11px] font-semibold leading-tight ${
                view === v.id
                  ? 'border-gold-500 bg-gold-500/15 text-gold-300'
                  : 'border-white/10 bg-white/5 text-gray-300'
              }`}
            >
              <v.icon className="h-3.5 w-3.5 shrink-0" />
              {v.label}
            </button>
          ))}
        </div>

        {needData && (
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
        )}
      </header>

      <main className="space-y-3 px-3 py-4">
        <CouponLoader onLoad={loadCoupon} error={couponError} busy={couponBusy} />

        {view === 'ticket' ? (
          <>
            {coupon && <CouponView coupon={coupon} onClose={closeCoupon} />}
            <TicketGenerator promos={promos} initialPeriod={period} />
          </>
        ) : loading ? (
          <div className="flex justify-center py-16 text-emerald-400">
            <Loader2 className="h-8 w-8 animate-spin" />
          </div>
        ) : error ? (
          <p className="card text-sm text-red-300">{error}</p>
        ) : list.length === 0 ? (
          <p className="card text-center text-sm text-gray-300">
            {view === 'strong'
              ? 'Aucune analyse à confiance élevée sur cette période. Essayez une période plus large.'
              : 'Aucun match sur cette période.'}
          </p>
        ) : (
          <>
            <p className="px-1 text-xs text-gray-400">
              {list.length} match{list.length > 1 ? 's' : ''}
              {view === 'matches' ? ` · ${list.filter((m) => m.ai_analysis).length} analysé${list.filter((m) => m.ai_analysis).length > 1 ? 's' : ''}` : ''}
              {view === 'strong' ? ' avec une analyse à confiance élevée' : ''}
            </p>
            {list.map((m) => (
              <MatchCard key={m.id} m={m} promos={promos} />
            ))}
          </>
        )}
      </main>

      <footer className="space-y-1 px-4 pb-10 pt-2 text-center text-[11px] leading-relaxed text-gray-500">
        {lastSync && (
          <p>
            Calendrier et analyses mis à jour le {new Date(lastSync.at).toLocaleString('fr-FR')}
          </p>
        )}
        <p>
          Les analyses sont générées par intelligence artificielle à titre indicatif : aucun résultat n'est garanti.
          Pariez de façon responsable. Interdit aux moins de 18 ans.
        </p>
      </footer>
    </div>
  );
}
