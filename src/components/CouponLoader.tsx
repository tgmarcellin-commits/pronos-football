import { useState } from 'react';
import { Loader2, Ticket } from 'lucide-react';

export default function CouponLoader({
  onLoad, error, busy,
}: { onLoad: (raw: string) => void; error: string; busy: boolean }) {
  const [value, setValue] = useState('');
  const submit = () => { if (value.trim() && !busy) onLoad(value); };

  return (
    <section className="card space-y-2 !p-3">
      <label htmlFor="coupon-code" className="flex items-center gap-1.5 text-xs font-semibold text-gold-300">
        <Ticket className="h-4 w-4" /> Charger un code coupon
      </label>
      <div className="flex gap-2">
        <input
          id="coupon-code"
          className="input font-mono uppercase tracking-widest"
          placeholder="Ex. PF4K9M"
          maxLength={80}
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        />
        <button type="button" className="btn-primary shrink-0" onClick={submit} disabled={busy || !value.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Charger'}
        </button>
      </div>
      {error && <p className="rounded-lg bg-red-500/10 p-2 text-xs text-red-300">{error}</p>}
    </section>
  );
}
