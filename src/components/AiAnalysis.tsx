import { AlertTriangle, Sparkles } from 'lucide-react';
import type { Match } from '../types';
import { CONFIDENCE } from '../lib/labels';

export default function AiAnalysis({ m }: { m: Match }) {
  if (!m.ai_pronostic || !m.ai_analysis) {
    return (
      <div className="rounded-xl bg-ink-900/70 p-3 text-xs text-gray-400">
        <Sparkles className="mr-1 inline h-3.5 w-3.5 text-gold-400" />
        Analyse IA en cours de préparation pour ce match.
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl bg-ink-900/70 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="pill border-white/15 bg-white/5 text-gray-300">
          <Sparkles className="mr-1 h-3 w-3 text-gold-400" /> Piste IA
        </span>
        {m.ai_confidence && (
          <span className={`pill ${CONFIDENCE[m.ai_confidence]}`}>Confiance {m.ai_confidence}</span>
        )}
      </div>
      <p className="text-sm font-bold text-white">{m.ai_pronostic}</p>
      <p className="text-xs leading-relaxed text-gray-300">{m.ai_analysis}</p>
      {m.ai_risk_note && (
        <p className="flex items-start gap-1.5 rounded-lg bg-red-500/10 p-2 text-xs leading-snug text-red-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span><b>Point de vigilance :</b> {m.ai_risk_note}</span>
        </p>
      )}
      <p className="text-[10px] text-gray-500">Analyse générée par IA, à titre indicatif. Aucun résultat n'est garanti.</p>
    </div>
  );
}
