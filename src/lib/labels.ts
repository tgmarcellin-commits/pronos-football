import type { Badge, Confidence, Mode } from '../types';

export const BADGES: Record<Badge, { text: string; cls: string }> = {
  safe: { text: 'Très Sûr +75%', cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' },
  value: { text: 'Value Bet', cls: 'border-gold-500/40 bg-gold-500/15 text-gold-300' },
  risky: { text: 'Risqué', cls: 'border-red-500/40 bg-red-500/15 text-red-300' },
  normal: { text: 'Correct', cls: 'border-white/15 bg-white/5 text-gray-300' },
};

export const CONFIDENCE: Record<Confidence, string> = {
  Élevée: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  Modérée: 'border-gold-500/40 bg-gold-500/15 text-gold-300',
  Prudente: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
};

export const MODES: { id: Mode; label: string; desc: string }[] = [
  { id: 'safe', label: 'Ticket Safe', desc: '3 à 5 matchs à +75%' },
  { id: 'target', label: 'Cote Cible', desc: 'Atteindre une cote précise' },
  { id: 'value', label: 'Ticket Value', desc: '3 matchs • Système 2/3 booster' },
];

export function pickLabel(m: { home_team: string; away_team: string }, market: string): string {
  switch (market) {
    case '1': return `${m.home_team} gagne`;
    case 'N': return 'Match nul';
    case '2': return `${m.away_team} gagne`;
    case '1X': return `${m.home_team} ou nul (1X)`;
    case 'X2': return `${m.away_team} ou nul (X2)`;
    case 'O15': return 'Plus de 1.5 buts';
    case 'O25': return 'Plus de 2.5 buts';
    case 'BTTS': return 'Les deux équipes marquent';
    default: return market;
  }
}
