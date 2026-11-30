import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { initDb } from './db.js';
import routes from './routes.js';
import { createCouponRouter } from './coupons.js';
import { currentMode, seedPromosIfEmpty } from './sync.js';

const app = express();
app.set('trust proxy', 1);

// CORS dynamique : toute origine, ou celles listées dans ALLOWED_ORIGINS
const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin(origin, cb) {
    if (!origin || !allowed.length || allowed.includes(origin)) return cb(null, true);
    cb(null, false);
  },
}));
app.use(express.json({ limit: '100kb' }));

// Test rapide, sans base de données
app.get('/api/health', (_req, res) =>
  res.json({ ok: true, mode: currentMode(), db_configured: !!process.env.DATABASE_URL }));

// Initialisation paresseuse (schéma + promos d'exemple), une seule fois par instance
let readyPromise = null;
export function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await initDb();
      await seedPromosIfEmpty();
    })().catch((e) => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

// Coupons : base Neon si DATABASE_URL, sinon stockage mémoire (voir server/coupons.js)
app.use('/api/coupons', createCouponRouter({ ready }));

app.use('/api', async (_req, res, next) => {
  try {
    await ready();
    next();
  } catch (e) {
    console.error('Init base de données :', e);
    res.status(500).json({
      error: String(e.message).includes('DATABASE_URL') ? e.message : 'Base de données indisponible',
    });
  }
});

app.use('/api', routes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Route introuvable' }));

export default app;
