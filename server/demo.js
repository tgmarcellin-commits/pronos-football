// Générateur de données de démonstration réalistes (déterministe par jour).

export const DEMO_BOOKS = [
  { name: '1xBet', margin: 0.055 },
  { name: 'Betwinner', margin: 0.065 },
  { name: 'Melbet', margin: 0.06 },
  { name: 'Premier Bet', margin: 0.075 },
];

const LEAGUES = [
  { name: 'Premier League', teams: [['Manchester City', 92], ['Arsenal', 90], ['Liverpool', 90], ['Chelsea', 82], ['Tottenham', 78], ['Manchester United', 76], ['Newcastle', 77], ['Aston Villa', 77], ['Brighton', 72], ['West Ham', 70]] },
  { name: 'La Liga', teams: [['Real Madrid', 93], ['FC Barcelone', 91], ['Atlético Madrid', 86], ['Athletic Bilbao', 78], ['Real Sociedad', 76], ['Villarreal', 74], ['FC Séville', 72], ['Valence', 70]] },
  { name: 'Serie A', teams: [['Inter Milan', 89], ['Naples', 84], ['Juventus', 84], ['AC Milan', 83], ['Atalanta', 82], ['AS Roma', 79], ['Lazio', 77], ['Fiorentina', 75]] },
  { name: 'Bundesliga', teams: [['Bayern Munich', 92], ['Bayer Leverkusen', 88], ['Borussia Dortmund', 83], ['RB Leipzig', 82], ['VfB Stuttgart', 78], ['Eintracht Francfort', 76], ['Fribourg', 72], ['Wolfsburg', 70]] },
  { name: 'Ligue 1', teams: [['Paris Saint-Germain', 90], ['AS Monaco', 80], ['Marseille', 79], ['Lille', 78], ['Lyon', 77], ['RC Lens', 75], ['OGC Nice', 74], ['Rennes', 73]] },
  { name: 'Ligue des Champions CAF', teams: [['Al Ahly', 82], ['Espérance de Tunis', 77], ['Mamelodi Sundowns', 80], ['TP Mazembe', 72], ['Pyramids FC', 76], ['Simba SC', 68], ['Zamalek', 74], ['Asante Kotoko', 64]] },
  { name: 'Botola Pro (Maroc)', teams: [['Wydad Casablanca', 78], ['Raja Casablanca', 74], ['FAR Rabat', 72], ['RS Berkane', 73], ['Hassania Agadir', 64], ['FUS Rabat', 66]] },
];

function hashSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function model(sh, sa, rnd) {
  const d = (sh - sa + 4) / 10;
  const e = 1 / (1 + Math.exp(-d * 0.8));
  const pD = Math.max(0.17, 0.29 - 0.04 * Math.abs(d));
  let p1 = Math.min(0.8, Math.max(0.06, e - pD / 2));
  let p2 = Math.max(0.05, 1 - e - pD / 2);
  const s = p1 + p2 + pD;
  p1 /= s; p2 /= s;
  const pN = pD / s;
  const lt = Math.min(3.4, Math.max(1.9, 2.45 + (sh + sa - 156) / 40 + (rnd() - 0.5) * 0.5));
  const lh = lt * (0.5 + (e - 0.5) * 0.6);
  const la = lt - lh;
  return {
    p1, pN, p2,
    o15: 1 - Math.exp(-lt) * (1 + lt),
    o25: 1 - Math.exp(-lt) * (1 + lt + (lt * lt) / 2),
    btts: (1 - Math.exp(-lh)) * (1 - Math.exp(-la)),
  };
}

export function generateDemoMatches(now = new Date()) {
  const dayKey = now.toISOString().slice(0, 10);
  const rnd = mulberry32(hashSeed('pronos-' + dayKey));
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const HOURS = [13, 15, 16, 17, 18, 19, 20, 21];
  const MINS = [0, 15, 30, 45];
  const out = [];

  for (let day = 0; day < 30; day++) {
    const count = day === 0 ? 6 : day < 3 ? 5 : day < 7 ? 3 : 1 + (rnd() < 0.6 ? 1 : 0);
    const used = new Set();
    for (let i = 0; i < count; i++) {
      const lg = LEAGUES[Math.floor(rnd() * LEAGUES.length)];
      const hi = Math.floor(rnd() * lg.teams.length);
      let ai = Math.floor(rnd() * lg.teams.length);
      if (ai === hi) ai = (ai + 1) % lg.teams.length;
      const [home, sh] = lg.teams[hi];
      const [away, sa] = lg.teams[ai];
      if (used.has(home) || used.has(away)) continue;
      used.add(home); used.add(away);

      let t;
      if (day === 0) {
        const remaining = Math.max(midnight + 864e5 - 60000 - now.getTime(), 60 * 60000);
        t = now.getTime() + 20 * 60000 + rnd() * Math.max(remaining - 30 * 60000, 30 * 60000);
        t = Math.round(t / 300000) * 300000;
      } else {
        t = midnight + day * 864e5
          + HOURS[Math.floor(rnd() * HOURS.length)] * 36e5
          + MINS[Math.floor(rnd() * MINS.length)] * 6e4;
      }

      const m = model(sh, sa, rnd);
      const odds = [];
      for (const b of DEMO_BOOKS) {
        const n = (p) => Math.min(0.96, Math.max(0.03, p * (1 + (rnd() - 0.5) * 0.16)));
        const price = (p) => Math.max(1.02, Math.round(100 / (p * (1 + b.margin))) / 100);
        const b1 = n(m.p1), bN = n(m.pN), b2 = n(m.p2);
        odds.push(
          { bookmaker: b.name, market: '1', price: price(b1) },
          { bookmaker: b.name, market: 'N', price: price(bN) },
          { bookmaker: b.name, market: '2', price: price(b2) },
          { bookmaker: b.name, market: '1X', price: price(Math.min(0.97, b1 + bN)) },
          { bookmaker: b.name, market: 'X2', price: price(Math.min(0.97, b2 + bN)) },
          { bookmaker: b.name, market: 'O15', price: price(n(m.o15)) },
          { bookmaker: b.name, market: 'O25', price: price(n(m.o25)) },
          { bookmaker: b.name, market: 'BTTS', price: price(n(m.btts)) },
        );
      }
      out.push({
        external_id: `demo-${dayKey}-${day}-${i}`,
        league: lg.name,
        home,
        away,
        commence: new Date(t).toISOString(),
        source: 'demo',
        odds,
      });
    }
  }
  return out;
}
