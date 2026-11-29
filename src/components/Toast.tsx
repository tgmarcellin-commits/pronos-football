import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';

type Listener = (message: string) => void;
let listener: Listener | null = null;

export const toast = (message: string) => { listener?.(message); };

export function ToastHost() {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let timer = 0;
    listener = (m) => {
      setMsg(m);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMsg(''), 2200);
    };
    return () => { listener = null; window.clearTimeout(timer); };
  }, []);
  if (!msg) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div className="flex items-center gap-2 rounded-full bg-emerald-500 px-4 py-2 text-sm font-semibold text-ink-950 shadow-lg">
        <Check className="h-4 w-4" />
        {msg}
      </div>
    </div>
  );
}
