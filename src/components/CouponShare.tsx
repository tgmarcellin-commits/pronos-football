import { Copy, MessageCircle } from 'lucide-react';
import type { Coupon } from '../types';
import { copyText, fmtDate } from '../lib/share';
import { couponShareText, couponUrl } from '../lib/coupon';
import { toast } from './Toast';

export default function CouponShare({ coupon }: { coupon: Coupon }) {
  async function copyCode() {
    toast((await copyText(coupon.code)) ? 'Code coupon copié !' : 'Copie impossible');
  }
  async function copyMessage() {
    toast((await copyText(couponShareText(coupon))) ? 'Message copié !' : 'Copie impossible');
  }
  function whatsapp() {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(couponShareText(coupon))}`,
      '_blank',
      'noopener,noreferrer',
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-gold-500/40 bg-gradient-to-br from-gold-500/10 to-emerald-500/10 p-4">
      <div className="text-center">
        <p className="text-[11px] uppercase tracking-widest text-gray-400">Code coupon</p>
        <p className="mt-1 font-mono text-3xl font-extrabold tracking-[0.3em] text-gold-300">{coupon.code}</p>
        <p className="mt-1 break-all text-[11px] text-gray-400">{couponUrl(coupon.code)}</p>
        <p className="text-[11px] text-gray-500">Valable jusqu'au {fmtDate(coupon.expires_at)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost" onClick={copyCode}>
          <Copy className="h-4 w-4" /> Copier le code
        </button>
        <button type="button" className="btn-gold" onClick={whatsapp}>
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </button>
      </div>
      <button type="button" className="btn-ghost w-full" onClick={copyMessage}>
        <Copy className="h-4 w-4" /> Copier le message complet
      </button>
    </div>
  );
}
