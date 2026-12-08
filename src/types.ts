export type Period = 'today' | '3d' | 'week' | 'month';
export type Mode = 'safe' | 'target' | 'value';
export type Confidence = 'Élevée' | 'Modérée' | 'Prudente';
export type Badge = 'safe' | 'value' | 'risky' | 'normal';

export interface Market {
  market: string;
  label: string;
  price: number;
  bookmaker: string;
  prob: number;
  confidence: number;
  edge: number;
  badge: Badge;
  value: boolean;
  bookmakers: number;
}

export interface Match {
  id: number;
  league: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  /** Cotes facultatives : tableau vide si aucune cote en base */
  markets: Market[];
  ai_pronostic: string | null;
  ai_confidence: Confidence | null;
  ai_analysis: string | null;
  ai_risk_note: string | null;
}

export interface Promo {
  id: number;
  bookmaker_name: string;
  promo_code: string;
  affiliate_url: string;
  bonus_text: string;
  is_featured: boolean;
  is_default: boolean;
  is_active?: boolean;
}

export type PromoLike = Pick<Promo, 'bookmaker_name' | 'promo_code' | 'affiliate_url' | 'bonus_text'>;

export interface LastSync {
  at: string;
  source: string;
  matches: number;
  error: string | null;
  ms?: number;
  analysis?: { analyzed: number; pending: number; skipped: string | null; errors: string[] } | null;
}

export interface Leg {
  matchId: number;
  home: string;
  away: string;
  league: string;
  commence_time: string;
  market: string;
  label: string;
  price: number;
  bookmaker: string;
  prob: number;
  edge: number;
}

export interface Coupon {
  code: string;
  mode: Mode;
  legs: Leg[];
  total_odds: number;
  combined_prob: number;
  stake: number;
  potential_gain: number;
  promo: { bookmaker_name: string; promo_code: string; affiliate_url: string };
  created_at: string;
  expires_at: string;
}
