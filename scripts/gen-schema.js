// Régénère server/schema.js à partir de schema.sql  →  npm run gen:schema
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sql = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
const out =
  '// Généré à partir de schema.sql (à régénérer si schema.sql change : npm run gen:schema)\n' +
  `export default ${JSON.stringify(sql)};\n`;
fs.writeFileSync(path.join(root, 'server', 'schema.js'), out);
console.log('server/schema.js régénéré');
