import { useCallback, useEffect, useState } from 'react';
import {
  Copy, Loader2, Lock, LogOut, Pencil, Plus, RefreshCw, Save, Star, Trash2, X,
} from 'lucide-react';
import { ApiError, api, getToken, setToken } from '../api';
import type { LastSync, Leg, Promo } from '../types';
import PromoBlock from '../components/PromoBlock';
import { toast } from '../components/Toast';
import { buildShareText, copyText } from '../lib/share';

type AdminPromo = Promo & { is_active: boolean };
interface Status { last_sync: LastSync | null; mode: string; matches: number; odds: number }
interface Form {
  id?: number;
  bookmaker_name: string;
  promo_code: string;
  affiliate_url: string;
  bonus_text: string;
  is_active: boolean;
  is_featured: boolean;
  is_default: boolean;
}

const EMPTY: Form = {
  bookmaker_name: '', promo_code: '', affiliate_url: '', bonus_text: '',
  is_active: true, is_featured: false, is_default: false,
};

const SAMPLE_LEGS: Leg[] = [
  { matchId: 1, home: 'Real Madrid', away: 'FC Barcelone', league: 'La Liga', commence_time: new Date(Date.now() + 3 * 3600e3).toISOString(), market: '1X', label: 'Real Madrid ou nul (1X)', price: 1.32, bookmaker: '1xBet', prob: 82, edge: 0 },
  { matchId: 2, home: 'Arsenal', away: 'Chelsea', league: 'Premier League', commence_time: new Date(Date.now() + 5 * 3600e3).toISOString(), market: 'O15', label: 'Plus de 1.5 buts', price: 1.28, bookmaker: 'Melbet', prob: 79, edge: 0 },
];

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erreur');

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-emerald-500' : 'bg-white/20'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit() {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ token: string }>('/api/admin/login', { method: 'POST', body: { password: pw } });
      setToken(r.token);
      onOk();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-sm items-center px-4">
      <div className="card w-full space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="h-5 w-5 text-gold-400" />
          <h1 className="text-lg font-bold text-white">Administration</h1>
        </div>
        <div>
          <label className="label" htmlFor="pw">Mot de passe administrateur</label>
          <input id="pw" type="password" className="input" value={pw} autoFocus
            onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && pw) submit(); }} />
        </div>
        {err && <p className="text-sm text-red-300">{err}</p>}
        <button type="button" className="btn-primary w-full" onClick={submit} disabled={busy || !pw}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Se connecter
        </button>
      </div>
    </div>
  );
}

function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [promos, setPromos] = useState<AdminPromo[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const origin = window.location.origin;

  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { onLogout(); return undefined; }
      toast(msg(e));
      return undefined;
    }
  }, [onLogout]);

  const load = useCallback(async () => {
    await guard(async () => {
      const [p, s] = await Promise.all([
        api<{ promos: AdminPromo[] }>('/api/admin/promos', { auth: true }),
        api<Status>('/api/admin/status', { auth: true }),
      ]);
      setPromos(p.promos);
      setStatus(s);
    });
  }, [guard]);

  useEffect(() => { load(); }, [load]);

  async function save() {
    setSaving(true);
    const { id, ...body } = form;
    const ok = await guard(async () => {
      await api(id ? `/api/admin/promos/${id}` : '/api/admin/promos', {
        method: id ? 'PUT' : 'POST', body, auth: true,
      });
      return true;
    });
    setSaving(false);
    if (ok) { toast('Enregistré !'); setForm(EMPTY); load(); }
  }

  async function patch(p: AdminPromo, change: Partial<AdminPromo>) {
    const { id, bookmaker_name, promo_code, affiliate_url, bonus_text, is_active, is_featured, is_default } = { ...p, ...change };
    const ok = await guard(async () => {
      await api(`/api/admin/promos/${id}`, {
        method: 'PUT', auth: true,
        body: { bookmaker_name, promo_code, affiliate_url, bonus_text, is_active, is_featured, is_default },
      });
      return true;
    });
    if (ok) load();
  }

  async function remove(p: AdminPromo) {
    if (!window.confirm(`Supprimer ${p.bookmaker_name} ?`)) return;
    const ok = await guard(async () => {
      await api(`/api/admin/promos/${p.id}`, { method: 'DELETE', auth: true });
      return true;
    });
    if (ok) { toast('Supprimé'); if (form.id === p.id) setForm(EMPTY); load(); }
  }

  async function sync() {
    setSyncing(true);
    const r = await guard(() => api<LastSync>('/api/admin/sync', { method: 'POST', auth: true }));
    setSyncing(false);
    if (r) { toast(r.error ? 'Synchronisation en erreur' : 'Cotes synchronisées !'); load(); }
  }

  function edit(p: AdminPromo) {
    setForm({
      id: p.id, bookmaker_name: p.bookmaker_name, promo_code: p.promo_code,
      affiliate_url: p.affiliate_url, bonus_text: p.bonus_text,
      is_active: p.is_active, is_featured: p.is_featured, is_default: p.is_default,
    });
    document.getElementById('promo-form')?.scrollIntoView({ behavior: 'smooth' });
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const previewText = buildShareText({
    legs: SAMPLE_LEGS, total: 1.69, prob: 65, stake: 1000,
    modeLabel: 'Ticket Safe', promo: form, origin,
  });
  const ls = status?.last_sync;

  return (
    <div className="mx-auto min-h-screen max-w-xl space-y-4 px-3 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-center gap-2">
        <h1 className="text-xl font-extrabold text-white">Admin <span className="text-gold-400">PronosFoot</span></h1>
        <a href="/" className="ml-auto text-xs text-emerald-300 underline">Voir le site</a>
        <button type="button" className="btn-ghost !px-3 !py-2" onClick={onLogout} aria-label="Se déconnecter">
          <LogOut className="h-4 w-4" />
        </button>
      </header>

      <section className="card space-y-2">
        <p className="label !mb-0">Adresse du site (détectée automatiquement)</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg bg-ink-900 px-3 py-2 text-xs text-gray-200">{origin}</code>
          <button type="button" className="btn-ghost !px-3 !py-2"
            onClick={async () => toast((await copyText(origin)) ? 'Lien copié !' : 'Copie impossible')}>
            <Copy className="h-4 w-4" />
          </button>
        </div>
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-white">Synchronisation des cotes</h2>
          <span className="pill border-white/15 bg-white/5 text-gray-300">
            {status?.mode === 'demo' ? 'Mode démo' : status?.mode || '…'}
          </span>
        </div>
        <p className="text-xs text-gray-400">
          {ls ? <>Dernière mise à jour : <b className="text-white">{new Date(ls.at).toLocaleString('fr-FR')}</b> · {ls.matches} match(s)</> : 'Aucune synchronisation enregistrée.'}
          {status && <> · {status.matches} matchs à venir, {status.odds} cotes en base.</>}
        </p>
        {ls?.error && <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-300">{ls.error}</p>}
        <button type="button" className="btn-primary w-full" onClick={sync} disabled={syncing}>
          {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Synchroniser maintenant
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="px-1 font-bold text-white">Bookmakers & codes promo</h2>
        {promos.map((p) => (
          <div key={p.id} className="card space-y-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 font-bold text-white">
                  {p.bookmaker_name}
                  {p.is_default && <span className="pill border-gold-500/40 bg-gold-500/15 text-gold-300">Principal</span>}
                  {p.is_featured && <span className="pill border-emerald-500/40 bg-emerald-500/15 text-emerald-300">Mis en avant</span>}
                </p>
                <p className="truncate font-mono text-xs text-gray-400">{p.promo_code || 'Pas de code'}</p>
              </div>
              <button type="button" onClick={() => patch(p, { is_default: true })} aria-label="Définir comme principal"
                className={`rounded-lg border p-2 ${p.is_default ? 'border-gold-500/50 text-gold-400' : 'border-white/15 text-gray-400'}`}>
                <Star className="h-4 w-4" fill={p.is_default ? 'currentColor' : 'none'} />
              </button>
            </div>
            <div className="flex items-center gap-3">
              <Switch on={p.is_active} onChange={(v) => patch(p, { is_active: v })} label="Actif" />
              <span className="text-xs text-gray-300">{p.is_active ? 'Actif' : 'Inactif'}</span>
              <div className="ml-auto flex gap-2">
                <button type="button" className="btn-ghost !px-3 !py-2" onClick={() => edit(p)} aria-label="Modifier">
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" className="btn-ghost !px-3 !py-2 !text-red-300" onClick={() => remove(p)} aria-label="Supprimer">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </section>

      <section id="promo-form" className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-white">{form.id ? 'Modifier le bookmaker' : 'Ajouter un bookmaker'}</h2>
          {form.id && (
            <button type="button" className="text-xs text-gray-400 underline" onClick={() => setForm(EMPTY)}>
              <X className="mr-1 inline h-3 w-3" />Annuler
            </button>
          )}
        </div>

        <div>
          <label className="label" htmlFor="f-name">Nom du bookmaker</label>
          <input id="f-name" className="input" placeholder="1xBet" value={form.bookmaker_name}
            onChange={(e) => set('bookmaker_name', e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="f-code">Code promo</label>
          <input id="f-code" className="input font-mono" placeholder="MONCODE" value={form.promo_code}
            onChange={(e) => set('promo_code', e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="f-url">Lien d'affiliation complet</label>
          <input id="f-url" className="input" inputMode="url" placeholder="https://..." value={form.affiliate_url}
            onChange={(e) => set('affiliate_url', e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="f-bonus">Description du bonus / texte d'accroche</label>
          <textarea id="f-bonus" className="input min-h-[70px]" placeholder="Bonus de bienvenue sur le 1er dépôt avec ce code"
            value={form.bonus_text} onChange={(e) => set('bonus_text', e.target.value)} />
        </div>

        <div className="space-y-2">
          <label className="flex items-center justify-between text-sm text-gray-200">
            Actif <Switch on={form.is_active} onChange={(v) => set('is_active', v)} label="Actif" />
          </label>
          <label className="flex items-center justify-between text-sm text-gray-200">
            Mis en avant <Switch on={form.is_featured} onChange={(v) => set('is_featured', v)} label="Mis en avant" />
          </label>
          <label className="flex items-center justify-between text-sm text-gray-200">
            Bookmaker principal par défaut <Switch on={form.is_default} onChange={(v) => set('is_default', v)} label="Principal" />
          </label>
        </div>

        <div className="space-y-2 border-t border-white/10 pt-3">
          <p className="label !mb-0">Aperçu de la bannière</p>
          <PromoBlock promo={form} />
          <p className="label !mb-0 pt-2">Aperçu du message WhatsApp</p>
          <pre className="whitespace-pre-wrap rounded-xl bg-ink-900 p-3 text-xs leading-relaxed text-gray-200">{previewText}</pre>
        </div>

        <button type="button" className="btn-primary w-full" onClick={save} disabled={saving || !form.bookmaker_name.trim()}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : form.id ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {form.id ? 'Enregistrer les modifications' : 'Ajouter le bookmaker'}
        </button>
      </section>
    </div>
  );
}

export default function Admin() {
  const [authed, setAuthed] = useState<boolean | null>(getToken() ? null : false);

  useEffect(() => {
    if (!getToken()) return;
    api('/api/admin/me', { auth: true })
      .then(() => setAuthed(true))
      .catch(() => { setToken(''); setAuthed(false); });
  }, []);

  const logout = useCallback(() => { setToken(''); setAuthed(false); }, []);

  if (authed === null) {
    return <div className="flex min-h-screen items-center justify-center text-emerald-400"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }
  return authed ? <Dashboard onLogout={logout} /> : <Login onOk={() => setAuthed(true)} />;
}
