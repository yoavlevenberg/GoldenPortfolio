/**
 * Portfolio Risk — analyzes the portfolio AS A WHOLE, not stock by stock.
 *
 * A portfolio is more than its holdings: two 9%-return stocks that move
 * together are one bet, not two. This module surfaces the risks that only
 * appear at the portfolio level — concentration, aggregate market
 * sensitivity, and how correlated the holdings really are.
 *
 * All pure functions. Price series come from the caller.
 * Anything that can't be computed returns null and is simply omitted.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * Concentration: how much of the portfolio sits in its largest position and
 * its top holdings, plus the Herfindahl index (a standard concentration
 * measure — 1/N for an equal-weight book, 1.0 for a single holding).
 *
 * @param {Array<{ticker, value}>} positions - market value per holding
 */
export function computeConcentration(positions) {
  const valid = (positions || []).filter((p) => isNum(p.value) && p.value > 0);
  if (valid.length === 0) return null;
  const total = valid.reduce((a, p) => a + p.value, 0);
  if (!(total > 0)) return null;

  const weights = valid
    .map((p) => ({ ticker: p.ticker, w: p.value / total }))
    .sort((a, b) => b.w - a.w);

  const hhi = weights.reduce((a, x) => a + x.w * x.w, 0);
  const top1 = weights[0].w;
  const top3 = weights.slice(0, 3).reduce((a, x) => a + x.w, 0);
  // How many equal-sized positions would be this concentrated (inverse HHI).
  const effectiveN = 1 / hhi;

  let level, message;
  if (top1 >= 0.5 || hhi >= 0.5) {
    level = 'high';
    message = `ריכוזיות גבוהה: ${(top1 * 100).toFixed(0)}% מהתיק במניה אחת. תיק זה מתנהג כמעט כמו החזקה בודדת — ירידה חדה בה תפגע בכל התיק.`;
  } else if (top3 >= 0.7 || effectiveN < 3) {
    level = 'medium';
    message = `ריכוזיות בינונית: ${(top3 * 100).toFixed(0)}% בשלוש המניות הגדולות. התיק פחות מפוזר משנראה ממספר המניות בלבד.`;
  } else {
    level = 'low';
    message = `פיזור סביר: התיק מתפרס על מספר החזקות בגדלים דומים (שווה-ערך ל-~${effectiveN.toFixed(1)} החזקות עצמאיות).`;
  }

  return { hhi, top1, top3, effectiveN, weights, level, message };
}

/**
 * Value-weighted portfolio beta. A book of individually "moderate" betas can
 * still be a high-beta portfolio if the weight sits in the sensitive names.
 *
 * @param {Array<{value, beta}>} positions
 */
export function computePortfolioBeta(positions) {
  const valid = (positions || []).filter((p) => isNum(p.value) && p.value > 0 && isNum(p.beta));
  if (valid.length === 0) return null;
  const total = valid.reduce((a, p) => a + p.value, 0);
  const beta = valid.reduce((a, p) => a + (p.value / total) * p.beta, 0);

  let message;
  if (beta >= 1.4) message = `התיק כולו נע בערך ${beta.toFixed(2)} מהשוק — ירידה של 10% בשוק מרמזת על ~${Math.round(beta * 10)}% בתיק. סיכון השוק כאן מוגבר.`;
  else if (beta >= 1.1) message = `התיק מגביר מעט את תנועות השוק (${beta.toFixed(2)}x).`;
  else if (beta >= 0.9) message = `התיק נע בקירוב עם השוק (${beta.toFixed(2)}x).`;
  else message = `התיק דפנסיבי יחסית לשוק (${beta.toFixed(2)}x) — נוטה להיות יציב יותר בירידות.`;

  return { beta, message };
}

/**
 * Correlation between TWO candle series, date-matched.
 *
 * Shared by the opportunity scanner to answer "does this candidate actually
 * diversify what I already hold?". Date matching matters: zipping by index
 * would compare different sessions whenever one series has a missing bar,
 * quietly understating correlation and making a portfolio look more diverse
 * than it is.
 *
 * @returns {number|null} Pearson correlation of daily log returns, or null
 */
export function correlationBetween(candlesA, candlesB, maxSessions = 252) {
  if (!Array.isArray(candlesA) || !Array.isArray(candlesB)) return null;

  const mapB = new Map();
  for (const c of candlesB) if (c?.date && isNum(c.close)) mapB.set(c.date, c.close);
  if (mapB.size < 60) return null;

  const paired = [];
  for (const c of candlesA) {
    if (!c?.date || !isNum(c.close)) continue;
    const b = mapB.get(c.date);
    if (isNum(b)) paired.push([c.close, b]);
  }
  const win = paired.slice(-Math.max(60, maxSessions + 1));
  if (win.length < 60) return null;

  const ra = [], rb = [];
  for (let i = 1; i < win.length; i++) {
    const [a0, b0] = win[i - 1];
    const [a1, b1] = win[i];
    if (a0 > 0 && b0 > 0 && a1 > 0 && b1 > 0) {
      ra.push(Math.log(a1 / a0));
      rb.push(Math.log(b1 / b0));
    }
  }
  if (ra.length < 50) return null;

  const n = ra.length;
  const ma = ra.reduce((x, y) => x + y, 0) / n;
  const mb = rb.reduce((x, y) => x + y, 0) / n;
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    const da = ra[i] - ma, db = rb[i] - mb;
    cov += da * db; va += da * da; vb += db * db;
  }
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
}

/**
 * Average pairwise correlation of the holdings' daily returns, value-weighted
 * by the pair. High correlation means the "diversification" is an illusion:
 * the holdings tend to fall together.
 *
 * @param {Array<{ticker, value, candles}>} positions - candles oldest-first
 */
export function computePortfolioCorrelation(positions) {
  const withData = (positions || []).filter(
    (p) => isNum(p.value) && p.value > 0 && Array.isArray(p.candles) && p.candles.length >= 60
  );
  if (withData.length < 2) return null;

  // Build date-aligned daily returns per holding.
  const series = withData.map((p) => {
    const byDate = new Map();
    for (const c of p.candles) if (c?.date && isNum(c.close)) byDate.set(c.date, c.close);
    return { ticker: p.ticker, value: p.value, byDate };
  });

  // Common dates across all holdings (intersection keeps comparisons honest).
  let commonDates = null;
  for (const s of series) {
    const dates = new Set(s.byDate.keys());
    commonDates = commonDates ? new Set([...commonDates].filter((d) => dates.has(d))) : dates;
  }
  const dates = [...(commonDates || [])].sort();
  if (dates.length < 40) return null;

  const returns = series.map((s) => {
    const r = [];
    for (let i = 1; i < dates.length; i++) {
      const p0 = s.byDate.get(dates[i - 1]);
      const p1 = s.byDate.get(dates[i]);
      r.push(p0 > 0 && p1 > 0 ? Math.log(p1 / p0) : 0);
    }
    return { ticker: s.ticker, value: s.value, r };
  });

  const corr = (a, b) => {
    const n = a.length;
    const ma = a.reduce((x, y) => x + y, 0) / n;
    const mb = b.reduce((x, y) => x + y, 0) / n;
    let cov = 0, va = 0, vb = 0;
    for (let i = 0; i < n; i++) {
      const da = a[i] - ma, db = b[i] - mb;
      cov += da * db; va += da * da; vb += db * db;
    }
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
  };

  let wsum = 0, csum = 0;
  const pairs = [];
  for (let i = 0; i < returns.length; i++) {
    for (let j = i + 1; j < returns.length; j++) {
      const c = corr(returns[i].r, returns[j].r);
      if (c === null) continue;
      const w = returns[i].value * returns[j].value; // weight by combined size
      wsum += w; csum += c * w;
      pairs.push({ a: returns[i].ticker, b: returns[j].ticker, corr: c });
    }
  }
  if (wsum === 0) return null;
  const avgCorr = csum / wsum;
  pairs.sort((x, y) => y.corr - x.corr);

  let message;
  if (avgCorr >= 0.7) message = 'ההחזקות נעות יחד בצמידות גבוהה — הפיזור לרוחב המניות מדומה, בירידה הן נוטות ליפול יחד.';
  else if (avgCorr >= 0.5) message = 'ההחזקות מתואמות במידה בינונית-גבוהה — פיזור מוגבל בפועל.';
  else if (avgCorr >= 0.3) message = 'מתאם בינוני בין ההחזקות — פיזור סביר.';
  else message = 'ההחזקות מתואמות חלש — פיזור אמיתי שמפחית סיכון תיק.';

  return { avgCorr, mostCorrelated: pairs.slice(0, 3), message, holdingsCompared: returns.length };
}

/**
 * Yearly volatility of today's holdings at today's weights, from the past year.
 * `average` is what it would be if everything moved together; the gap between
 * the two is what spreading the money actually bought.
 */
export function computePortfolioVolatility(positions, sessions = 252) {
  const rows = (positions ?? []).filter((p) => isNum(p.value) && p.value > 0 && p.candles?.length > 60);
  if (rows.length === 0) return null;
  const maps = rows.map((p) => new Map(p.candles.map((c) => [c.date, c.close])));
  const dates = rows[0].candles.map((c) => c.date).filter((d) => maps.every((m) => isNum(m.get(d)))).slice(-(sessions + 1));
  if (dates.length < 60) return null;
  const total = rows.reduce((s, p) => s + p.value, 0);
  const sd = (r) => {
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
  };
  const returns = maps.map((m) => dates.slice(1).map((d, i) => m.get(d) / m.get(dates[i]) - 1));
  const combined = dates.slice(1).map((_, i) => returns.reduce((s, r, k) => s + (rows[k].value / total) * r[i], 0));
  return { volatility: sd(combined), average: returns.reduce((s, r, k) => s + (rows[k].value / total) * sd(r), 0) };
}
