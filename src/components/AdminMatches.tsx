import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Plus, RefreshCw, Sparkles, Square, Trash2 } from 'lucide-react';
import { ApiError, api } from '../api';
import type { Confidence, LastSync } from '../types';
import { CONFIDENCE } from '../lib/labels';
import { fmtDate } from '../lib/share';
import { toast } from './Toast';

interface Status {
  last_sync: LastSync | null;
  mode: string;
  football_data: boolean;
  gemini: boolean;
  matches: number;
  analyzed: number;
  pending: number;
  leagues: string[];
}
interface Failure { match_id: number; match: string; status: number | string | null; message: string; timeout: boolean }
interface Analysis { analyzed: number; pending: number; skipped: string | null; errors: string[]; failures: Failure[]; tried: number[]; retry_after_ms?: number; model?: string | null }
interface RunResult { at: string; matches: number; merged?: number; error: string | null; analysis: Analysis | null }
interface AdminMatch {
  id: number;
  league: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  source: string;
  ai_pronostic: string | null;
  ai_confidence: Confidence | null;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erreur');
const EMPTY = { league: 'Premier League (EPL)', home_team: '', away_team: '', when: '' };

export default function AdminMatches({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [matches, setMatches] = useState<AdminMatch[]>([]);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [progress, setProgress] = useState('');
  const stopRef = useRef(false);

  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onUnauthorized(); return undefined; }
      toast(msg(e));
      return undefined;
    }
  }, [onUnauthorized]);

  const load = useCallback(async () => {
    await guard(async () => {
      const [s, m] = await Promise.all([
        api<Status>('/api/admin/status', { auth: true }),
        api<{ matches: AdminMatch[] }>('/api/admin/matches', { auth: true }),
      ]);
      setStatus(s);
      setMatches(m.matches);
    });
  }, [guard]);

  useEffect(() => { load(); }, [load]);

  // Enchaîne des petits lots (3 matchs max par requête) jusqu'à ce qu'il n'y ait plus rien à analyser.
  // Chaque lot est déjà enregistré en base : l'affichage est rafraîchi après chaque lot.
  async function analyzeLoop(): Promise<{ done: number; note: string }> {
    const tried: number[] = [];
    let done = 0;
    let note = '';
    for (let i = 0; i < 100 && !stopRef.current; i++) {
      const qs = `?limit=3${tried.length ? `&exclude=${tried.join(',')}` : ''}`;
      const r = await api<RunResult>(`/api/analyze-matches${qs}`, { method: 'POST', auth: true });
      const a = r.analysis;
      if (!a) { note = r.error || 'Traitement déjà en cours'; break; }
      done += a.analyzed;
      tried.push(...a.tried);
      setProgress(`${done} match(s) analysé(s) · ${a.pending} restant(s)`);
      await load();
      if (a.skipped) { note = a.skipped; break; }
      if (a.failures.length) { note = a.errors[0]; break; } // erreur exacte (statut + message) : on s'arrête
      if (a.errors.length) note = a.errors[0];
      if (a.retry_after_ms && !a.tried.length) {
        // pause imposée entre deux appels Gemini (5 requêtes/min) : on attend puis on reprend
        setProgress(`Pause quota Gemini… reprise dans ${Math.ceil(a.retry_after_ms / 1000)} s`);
        await new Promise((res) => setTimeout(res, Math.min(a.retry_after_ms as number, 15000) + 500));
        continue;
      }
      if (!a.tried.length) break; // plus aucun match à tenter
    }
    return { done, note };
  }

  async function run(kind: 'all' | 'cal' | 'ai') {
    stopRef.current = false;
    setBusy(kind);
    setProgress('');
    const out = await guard(async () => {
      let cal: RunResult | null = null;
      if (kind !== 'ai') {
        setProgress('Synchronisation du calendrier…');
        cal = await api<RunResult>('/api/sync-calendar', { method: 'POST', auth: true });
        await load();
      }
      const ai = kind !== 'cal' ? await analyzeLoop() : null;
      return { cal, ai };
    });
    setBusy('');
    setProgress('');
    if (!out) return;
    const parts: string[] = [];
    if (out.cal) parts.push(out.cal.error ? `Calendrier : ${out.cal.error}` : `${out.cal.matches} match(s) synchronisé(s)${out.cal.merged ? ` · ${out.cal.merged} doublon(s) fusionné(s)` : ''}`);
    if (out.ai) parts.push(`${out.ai.done} analysé(s)${out.ai.note ? ` · ${out.ai.note}` : ''}`);
    toast(parts.join(' · ').slice(0, 220));
    load();
  }

  async function dedupe() {
    setBusy('dedupe');
    const r = await guard(() => api<{ groups: number; removed: number; details: string[] }>(
      '/api/admin/matches/dedupe', { method: 'POST', auth: true }));
    setBusy('');
    if (r) {
      toast(r.removed ? `${r.removed} doublon(s) fusionné(s) · analyses IA conservées` : 'Aucun doublon trouvé');
      load();
    }
  }

  async function add() {
    setBusy('add');
    const ok = await guard(async () => {
      await api('/api/admin/matches', {
        method: 'POST', auth: true,
        body: {
          league: form.league, home_team: form.home_team, away_team: form.away_team,
          commence_time: new Date(form.when).toISOString(), // l'heure saisie est celle de votre appareil
        },
      });
      return true;
    });
    setBusy('');
    if (ok) { toast('Match ajouté'); setForm({ ...EMPTY, league: form.league }); load(); }
  }

  async function remove(m: AdminMatch) {
    if (!window.confirm(`Supprimer ${m.home_team} - ${m.away_team} ?`)) return;
    const ok = await guard(async () => { await api(`/api/admin/matches/${m.id}`, { method: 'DELETE', auth: true }); return true; });
    if (ok) { toast('Supprimé'); load(); }
  }

  async function reanalyze(m: AdminMatch) {
    setBusy(`re${m.id}`);
    const r = await guard(() => api<{ analysis: { analyzed: number; errors: string[]; skipped: string | null } }>(
      `/api/admin/matches/${m.id}/reanalyze`, { method: 'POST', auth: true }));
    setBusy('');
    if (r) {
      toast(r.analysis.analyzed ? 'Analyse régénérée' : (r.analysis.skipped || r.analysis.errors[0] || 'Aucune analyse produite'));
      load();
    }
  }

  const ls = status?.last_sync;
  const validForm = form.home_team.trim() && form.away_team.trim() && form.when && !isNaN(new Date(form.when).getTime());

  return (
    <>
      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-white">Calendrier & analyse IA</h2>
          <span className="pill border-white/15 bg-white/5 text-gray-300">
            {status ? (status.football_data ? 'football-data.org' : 'Matchs manuels') : '…'}
          </span>
        </div>
        <p className="text-xs text-gray-400">
          {status && <><b className="text-white">{status.matches}</b> matchs à venir · <b className="text-white">{status.analyzed}</b> analysés · <b className="text-white">{status.pending}</b> en attente. </>}
          {ls ? <>Dernier passage : <b className="text-white">{new Date(ls.at).toLocaleString('fr-FR')}</b>.</> : 'Aucune synchronisation enregistrée.'}
        </p>
        {status && !status.gemini && <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-300">GEMINI_API_KEY manquante : l'analyse IA est désactivée.</p>}
        {status && !status.football_data && <p className="rounded-lg bg-white/5 p-2 text-xs text-gray-300">FOOTBALL_DATA_API_KEY absente : ajoutez les matchs à la main ci-dessous.</p>}
        {ls?.error && <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-300">{ls.error}</p>}
        {ls?.analysis?.errors?.length ? <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-300">{ls.analysis.errors[0]}</p> : null}
        <button type="button" className="btn-primary w-full" onClick={() => run('all')} disabled={!!busy}>
          {busy === 'all' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Synchroniser + analyser
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost" onClick={() => run('cal')} disabled={!!busy || !status?.football_data}>
            {busy === 'cal' && <Loader2 className="h-4 w-4 animate-spin" />} Calendrier seul
          </button>
          <button type="button" className="btn-ghost" onClick={() => run('ai')} disabled={!!busy || !status?.gemini}>
            {busy === 'ai' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Analyser seulement
          </button>
        </div>
        <button type="button" className="btn-ghost w-full" onClick={dedupe} disabled={!!busy}>
          {busy === 'dedupe' && <Loader2 className="h-4 w-4 animate-spin" />} Nettoyer les doublons
        </button>
        {busy && busy !== 'add' && busy !== 'dedupe' && !busy.startsWith('re') && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-2 text-xs text-emerald-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span className="min-w-0 flex-1">{progress || 'En cours…'}</span>
            <button type="button" className="flex items-center gap-1 font-semibold underline" onClick={() => { stopRef.current = true; }}>
              <Square className="h-3 w-3" /> Arrêter
            </button>
          </div>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold text-white">Ajouter un match (sans cote)</h2>
        <div>
          <label className="label" htmlFor="m-league">Compétition</label>
          <select id="m-league" className="input" value={form.league} onChange={(e) => setForm({ ...form, league: e.target.value })}>
            {(status?.leagues || [EMPTY.league]).map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor="m-home">Domicile</label>
            <input id="m-home" className="input" placeholder="Arsenal" value={form.home_team} onChange={(e) => setForm({ ...form, home_team: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="m-away">Extérieur</label>
            <input id="m-away" className="input" placeholder="Chelsea" value={form.away_team} onChange={(e) => setForm({ ...form, away_team: e.target.value })} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="m-when">Coup d'envoi (heure de votre appareil)</label>
          <input id="m-when" type="datetime-local" className="input" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} />
        </div>
        <button type="button" className="btn-primary w-full" onClick={add} disabled={!!busy || !validForm}>
          {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Ajouter le match
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="px-1 font-bold text-white">Matchs à venir ({matches.length})</h2>
        {matches.length === 0 && <p className="card text-sm text-gray-300">Aucun match en base.</p>}
        {matches.map((m) => (
          <div key={m.id} className="card space-y-2">
            <div className="flex items-center justify-between text-[11px] text-gray-400">
              <span className="truncate text-gold-300">{m.league}</span>
              <span>{fmtDate(m.commence_time)}</span>
            </div>
            <p className="text-sm font-bold text-white">{m.home_team} <span className="font-normal text-gray-500">vs</span> {m.away_team}</p>
            <div className="flex items-center gap-2">
              {m.ai_pronostic ? (
                <span className="min-w-0 flex-1 truncate text-xs text-gray-300">
                  {m.ai_confidence && <span className={`pill mr-1.5 ${CONFIDENCE[m.ai_confidence]}`}>{m.ai_confidence}</span>}
                  {m.ai_pronostic}
                </span>
              ) : <span className="flex-1 text-xs text-gray-500">Pas encore analysé</span>}
              <button type="button" className="btn-ghost !px-3 !py-2" onClick={() => reanalyze(m)} disabled={!!busy || !status?.gemini} aria-label="Ré-analyser">
                {busy === `re${m.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              </button>
              <button type="button" className="btn-ghost !px-3 !py-2 !text-red-300" onClick={() => remove(m)} aria-label="Supprimer">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
