import { pool, query } from './db.js';
import { WINDOW_MS, groupDuplicates, pickKeeper, sameMatch } from './teams.js';

const COLS = `id, external_id, league, home_team, away_team, commence_time, source,
              ai_pronostic, ai_confidence, ai_analysis, ai_risk_note, ai_updated_at`;

/** Cherche une fiche existante pour la même rencontre (équipes normalisées + coup d'envoi à ±3 h). */
export async function findDuplicate({ home, away, commence }) {
  const t = new Date(commence);
  const { rows } = await query(
    `SELECT ${COLS} FROM matches
     WHERE commence_time BETWEEN $1::timestamptz AND $2::timestamptz`,
    [new Date(t.getTime() - WINDOW_MS).toISOString(), new Date(t.getTime() + WINDOW_MS).toISOString()],
  );
  const probe = { home_team: home, away_team: away, commence_time: t.toISOString() };
  return rows.find((r) => sameMatch(r, probe)) || null;
}

/**
 * Prévention à la synchronisation : une fiche saisie à la main qui correspond à un match du calendrier
 * est "adoptée" (elle reçoit l'external_id du calendrier) au lieu de créer un second match.
 * Son analyse IA est conservée.
 */
export async function adoptManualMatches(list) {
  if (!list.length) return 0;
  const times = list.map((m) => new Date(m.commence).getTime());
  const { rows } = await query(
    `SELECT ${COLS} FROM matches
     WHERE source <> 'football-data'
       AND commence_time BETWEEN $1::timestamptz AND $2::timestamptz`,
    [new Date(Math.min(...times) - WINDOW_MS).toISOString(), new Date(Math.max(...times) + WINDOW_MS).toISOString()],
  );
  const taken = new Set();
  let adopted = 0;
  for (const m of list) {
    const probe = { home_team: m.home, away_team: m.away, commence_time: m.commence };
    const hit = rows.find((r) => !taken.has(r.id) && sameMatch(r, probe));
    if (!hit) continue;
    taken.add(hit.id);
    const { rowCount } = await query(
      `UPDATE matches SET external_id = $2, league = $3, home_team = $4, away_team = $5,
         commence_time = $6, source = $7
       WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM matches WHERE external_id = $2)`,
      [hit.id, m.external_id, m.league, m.home, m.away, m.commence, m.source],
    );
    adopted += rowCount;
  }
  return adopted;
}

/**
 * Fusionne les doublons existants (matchs de moins de 2 jours et à venir).
 * Conserve la fiche du calendrier, récupère l'analyse IA et les cotes de la fiche supprimée.
 * @returns {{groups:number, removed:number, details:string[]}}
 */
export async function cleanupDuplicates() {
  const { rows } = await query(`SELECT ${COLS} FROM matches WHERE commence_time > now() - interval '2 days'`);
  const out = { groups: 0, removed: 0, details: [] };

  for (const group of groupDuplicates(rows)) {
    const { keeper, dups, donor } = pickKeeper(group);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      if (donor) {
        await c.query(
          `UPDATE matches SET ai_pronostic = $2, ai_confidence = $3, ai_analysis = $4,
             ai_risk_note = $5, ai_updated_at = $6
           WHERE id = $1 AND ai_analysis IS NULL`,
          [keeper.id, donor.ai_pronostic, donor.ai_confidence, donor.ai_analysis, donor.ai_risk_note, donor.ai_updated_at],
        );
      }
      for (const d of dups) {
        // Cotes éventuelles : on les rattache à la fiche conservée sans créer de conflit
        await c.query(
          `UPDATE odds SET match_id = $1
           WHERE match_id = $2
             AND NOT EXISTS (SELECT 1 FROM odds o WHERE o.match_id = $1 AND o.bookmaker = odds.bookmaker AND o.market = odds.market)`,
          [keeper.id, d.id],
        );
        await c.query('DELETE FROM matches WHERE id = $1', [d.id]);
      }
      await c.query('COMMIT');
      out.groups += 1;
      out.removed += dups.length;
      out.details.push(`${keeper.home_team} - ${keeper.away_team} : ${dups.length} doublon(s) fusionné(s)`);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  return out;
}
