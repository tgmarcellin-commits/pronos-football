import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import app, { ready } from './app.js';
import { ensureData } from './sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(__dirname, '..', 'dist');

if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.use((_req, res) => res.send('API active. Frontend : lancez "npm run build" ou "npm run dev".'));
}

const PORT = process.env.PORT || 3001;

try {
  await ready();
} catch (e) {
  console.error('Démarrage impossible :', e.message);
  process.exit(1);
}

app.listen(PORT, () => {
  console.log(`Serveur démarré sur le port ${PORT}`);
  ensureData().catch((e) => console.error('Données initiales :', e.message));
});
