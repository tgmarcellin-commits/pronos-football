import pg from 'pg';
import schema from './schema.js';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 3,
});

pool.on('error', (e) => console.error('Erreur pool PostgreSQL :', e.message));

export const query = (text, params) => pool.query(text, params);

export async function initDb() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL est manquante (voir .env.example)');
  }
  await pool.query(schema);
}
