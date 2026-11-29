import { api } from '../api';
import type { LastSync, Match, Period } from '../types';

export const PERIODS: { id: Period; label: string }[] = [
  { id: 'today', label: "Aujourd'hui" },
  { id: '3d', label: '3 Premiers Jours' },
  { id: 'week', label: 'Cette Semaine' },
  { id: 'month', label: 'Ce Mois' },
];

export function periodRange(p: Period): { from: Date; to: Date } {
  const now = new Date();
  if (p === 'today') {
    const from = new Date(now); from.setHours(0, 0, 0, 0);
    const to = new Date(now); to.setHours(23, 59, 59, 999);
    return { from, to };
  }
  const hours = { '3d': 72, week: 168, month: 720 }[p];
  return { from: now, to: new Date(now.getTime() + hours * 3600e3) };
}

export function fetchMatches(p: Period) {
  const { from, to } = periodRange(p);
  return api<{ matches: Match[]; last_sync: LastSync | null }>(
    `/api/matches?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
  );
}
