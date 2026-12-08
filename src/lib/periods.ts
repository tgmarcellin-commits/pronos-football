import { api } from '../api';
import type { LastSync, Match, Period } from '../types';

export const PERIODS: { id: Period; label: string }[] = [
  { id: 'today', label: "Aujourd'hui" },
  { id: '3d', label: '3 Premiers Jours' },
  { id: 'week', label: 'Cette Semaine' },
  { id: 'month', label: 'Ce Mois' },
];

// Début de journée LOCALE (fuseau de l'appareil) + n jours. setDate() gère correctement
// les changements d'heure : une journée n'est pas toujours égale à 24 h.
function localMidnight(base: Date, plusDays = 0): Date {
  const d = new Date(base);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + plusDays);
  return d;
}

// Chaque période commence à minuit (heure locale) : un match déjà commencé aujourd'hui
// reste visible, et les périodes plus larges contiennent toujours les plus courtes.
// Les dates sont envoyées en ISO UTC ; le serveur compare des timestamptz.
export function periodRange(p: Period): { from: Date; to: Date } {
  const now = new Date();
  const days = { today: 1, '3d': 3, week: 7, month: 30 }[p];
  return { from: localMidnight(now), to: new Date(localMidnight(now, days).getTime() - 1) };
}

export function fetchMatches(p: Period) {
  const { from, to } = periodRange(p);
  return api<{ matches: Match[]; last_sync: LastSync | null }>(
    `/api/matches?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
  );
}
