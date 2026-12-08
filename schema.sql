-- Schéma PostgreSQL (Neon). Idempotent : peut être ré-exécuté sans risque.
-- Le serveur l'exécute aussi automatiquement au démarrage.

CREATE TABLE IF NOT EXISTS matches (
  id            SERIAL PRIMARY KEY,
  external_id   TEXT NOT NULL UNIQUE,
  league        TEXT NOT NULL,
  home_team     TEXT NOT NULL,
  away_team     TEXT NOT NULL,
  commence_time TIMESTAMPTZ NOT NULL,
  source        TEXT NOT NULL DEFAULT 'demo',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_matches_commence ON matches (commence_time);

-- ---------------------------------------------------------------------------
-- Migration : analyse IA (Gemini). Idempotente, sans perte de données.
-- external_id existe déjà (TEXT NOT NULL UNIQUE) : la clé d'upsert est donc en place
-- (ex. 'fd-123456' = calendrier football-data.org, 'manual-<uuid>' = ajout manuel).
-- Les cotes ne sont plus nécessaires : un match existe sans aucune ligne dans "odds".
-- ---------------------------------------------------------------------------
ALTER TABLE matches ADD COLUMN IF NOT EXISTS external_id    TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_pronostic   TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_confidence  TEXT
  CHECK (ai_confidence IS NULL OR ai_confidence IN ('Élevée', 'Modérée', 'Prudente'));
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_analysis    TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_risk_note   TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS ai_updated_at  TIMESTAMPTZ;

-- Accélère la recherche des matchs à analyser (ai_analysis IS NULL)
CREATE INDEX IF NOT EXISTS idx_matches_pending_ai ON matches (commence_time) WHERE ai_analysis IS NULL;

-- Supprime les anciens matchs fictifs du mode démo (supprimé du projet)
DELETE FROM matches WHERE source = 'demo';

CREATE TABLE IF NOT EXISTS odds (
  id         SERIAL PRIMARY KEY,
  match_id   INTEGER NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  bookmaker  TEXT NOT NULL,
  market     TEXT NOT NULL,           -- 1, N, 2, 1X, X2, O15, O25, BTTS
  price      NUMERIC(8,2) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, bookmaker, market)
);
CREATE INDEX IF NOT EXISTS idx_odds_match ON odds (match_id);

CREATE TABLE IF NOT EXISTS affiliate_promos (
  id             SERIAL PRIMARY KEY,
  bookmaker_name TEXT NOT NULL,
  promo_code     TEXT NOT NULL DEFAULT '',
  affiliate_url  TEXT NOT NULL DEFAULT '',
  bonus_text     TEXT NOT NULL DEFAULT '',
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  is_featured    BOOLEAN NOT NULL DEFAULT FALSE,
  is_default     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Un seul bookmaker principal à la fois
CREATE UNIQUE INDEX IF NOT EXISTS one_default_promo ON affiliate_promos (is_default) WHERE is_default = TRUE;

CREATE TABLE IF NOT EXISTS generated_tickets (
  id            SERIAL PRIMARY KEY,
  mode          TEXT NOT NULL,
  period        TEXT NOT NULL,
  stake         NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_odds    NUMERIC(10,2) NOT NULL,
  combined_prob NUMERIC(5,2) NOT NULL,
  legs          JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Petite table clé/valeur (date de dernière synchronisation)
CREATE TABLE IF NOT EXISTS app_meta (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Coupons courts partageables (code de 6 caractères, ex. PF4K9M)
CREATE TABLE IF NOT EXISTS coupons (
  code            TEXT PRIMARY KEY,
  mode            TEXT NOT NULL DEFAULT 'safe',
  legs            JSONB NOT NULL,
  total_odds      NUMERIC(10,2) NOT NULL,
  combined_prob   NUMERIC(5,2) NOT NULL,
  stake           NUMERIC(12,2) NOT NULL DEFAULT 0,
  potential_gain  NUMERIC(16,2) NOT NULL DEFAULT 0,
  promo_bookmaker TEXT NOT NULL DEFAULT '',
  promo_code      TEXT NOT NULL DEFAULT '',
  affiliate_url   TEXT NOT NULL DEFAULT '',
  views           INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coupons_expires ON coupons (expires_at);
