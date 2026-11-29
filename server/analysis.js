// Calcul des meilleures cotes et des probabilités à partir des cotes de tous les bookmakers.

export const MARKET_LABELS = {
  '1': '1', N: 'N', '2': '2', '1X': '1X', X2: 'X2',
  O15: '+1.5 buts', O25: '+2.5 buts', BTTS: 'BTTS',
};
const ORDER = ['1', 'N', '2', '1X', 'X2', 'O15', 'O25', 'BTTS'];
const SINGLE_MARGIN = 1.06; // marge moyenne supposée pour les marchés sans cote opposée
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

export function analyzeMatch(rows) {
  const by = {};
  for (const r of rows) (by[r.market] ||= []).push({ book: r.bookmaker, price: Number(r.price) });

  const st = {};
  for (const [mk, list] of Object.entries(by)) {
    const prices = list.map((x) => x.price);
    const avg = mean(prices);
    const best = list.reduce((a, b) => (b.price > a.price ? b : a));
    const sd = Math.sqrt(mean(prices.map((p) => (p - avg) ** 2)));
    st[mk] = { avg, best: best.price, book: best.book, n: list.length, cv: sd / avg };
  }

  // Probabilités "réelles" : on retire la marge du bookmaker
  const fair = {};
  if (st['1'] && st.N && st['2']) {
    const r1 = 1 / st['1'].avg, rN = 1 / st.N.avg, r2 = 1 / st['2'].avg;
    const s = r1 + rN + r2;
    fair['1'] = r1 / s; fair.N = rN / s; fair['2'] = r2 / s;
    fair['1X'] = fair['1'] + fair.N;
    fair.X2 = fair.N + fair['2'];
  }
  for (const mk of ORDER) {
    if (fair[mk] == null && st[mk]) fair[mk] = (1 / st[mk].avg) / SINGLE_MARGIN;
  }

  const out = [];
  for (const mk of ORDER) {
    const s = st[mk];
    if (!s || fair[mk] == null) continue;
    const f = Math.min(0.97, fair[mk]);
    // Indice de confiance : accord entre bookmakers + nombre de bookmakers
    const conf = Math.max(0.6, 1 - s.cv * 4) * (s.n >= 3 ? 1 : s.n === 2 ? 0.96 : 0.9);
    const prob = Math.min(97, Math.round(f * (0.9 + 0.1 * conf) * 100));
    const edge = Math.round((s.best * f - 1) * 1000) / 1000;
    let badge = 'normal';
    if (prob >= 75) badge = 'safe';
    else if (edge >= 0.015 && prob >= 45) badge = 'value';
    else if (prob < 50) badge = 'risky';
    out.push({
      market: mk,
      label: MARKET_LABELS[mk],
      price: s.best,
      bookmaker: s.book,
      prob,
      confidence: Math.round(conf * 100),
      edge,
      badge,
      value: edge >= 0.015,
      bookmakers: s.n,
    });
  }
  return out;
}
