/**
 * Risk metrics — ATR, Beta and Sharpe. All are pure price math.
 *
 * - ATR answers "how far does this stock normally travel in a day?", which
 *   is what a stop should respect. A 2% stop on a stock with a 5% daily
 *   range is likely to be hit by an ordinary day.
 * - Beta answers "how much does this stock move with the market?".
 *   A beta of 2 means a 10% market drop implies roughly a 20% drop here —
 *   which changes the sane position size, not just the expected return.
 * - Sharpe answers "was the return worth the ride?". Two stocks up 20% are
 *   not equivalent if one got there at half the volatility.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation. The risk-free rate
 * is passed in by the caller (it is in src/market/rates.js).
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * Average True Range (Wilder). True Range accounts for overnight gaps, which
 * a simple high-low range misses.
 *
 * @param {Array} candles - oldest-first OHLC
 * @param {number} period
 * @returns {{atr:number, atrPct:number}|null} atrPct = ATR as % of price
 */
export function computeATR(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;

  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    if (!isNum(c?.high) || !isNum(c?.low) || !isNum(p?.close)) continue;
    trs.push(Math.max(
      c.high - c.low,
      Math.abs(c.high - p.close),
      Math.abs(c.low - p.close)
    ));
  }
  if (trs.length < period) return null;

  // Wilder smoothing: seed with a simple average, then smooth forward.
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }

  const lastClose = candles[candles.length - 1]?.close;
  if (!isNum(lastClose) || lastClose <= 0 || !isNum(atr)) return null;

  return { atr, atrPct: atr / lastClose };
}

/**
 * Beta vs a benchmark, from daily returns on DATE-MATCHED sessions.
 *
 * Matching by date matters: two series can have different lengths, holidays
 * or missing bars, and naively zipping them by index silently compares
 * different days — which produces a confident, wrong beta.
 *
 * @param {Array} candles - stock, oldest-first, with .date and .close
 * @param {Array} benchmark - benchmark candles, same shape
 * @param {number} maxSessions - lookback window (default ~1 year)
 * @returns {{beta:number, correlation:number, sessions:number}|null}
 */
export function computeBeta(candles, benchmark, maxSessions = 252) {
  if (!Array.isArray(candles) || !Array.isArray(benchmark)) return null;

  const benchByDate = new Map();
  for (const b of benchmark) {
    if (b?.date && isNum(b.close)) benchByDate.set(b.date, b.close);
  }
  if (benchByDate.size < 60) return null;

  // Keep only sessions present in BOTH series, in order.
  const paired = [];
  for (const c of candles) {
    if (!c?.date || !isNum(c.close)) continue;
    const b = benchByDate.get(c.date);
    if (isNum(b)) paired.push({ s: c.close, b });
  }
  const window = paired.slice(-Math.max(60, maxSessions + 1));
  if (window.length < 60) return null;

  const rs = [], rb = [];
  for (let i = 1; i < window.length; i++) {
    const s0 = window[i - 1].s, s1 = window[i].s;
    const b0 = window[i - 1].b, b1 = window[i].b;
    if (s0 > 0 && b0 > 0) { rs.push(s1 / s0 - 1); rb.push(b1 / b0 - 1); }
  }
  if (rs.length < 50) return null;

  const n = rs.length;
  const ms = rs.reduce((a, b) => a + b, 0) / n;
  const mb = rb.reduce((a, b) => a + b, 0) / n;
  let cov = 0, varB = 0, varS = 0;
  for (let i = 0; i < n; i++) {
    const ds = rs[i] - ms, db = rb[i] - mb;
    cov += ds * db; varB += db * db; varS += ds * ds;
  }
  if (varB === 0 || varS === 0) return null;

  const beta = cov / varB;
  const correlation = cov / Math.sqrt(varS * varB);
  return { beta, correlation, sessions: n };
}

/**
 * Sharpe ratio from daily candles: excess return per unit of volatility,
 * annualised.
 *
 * REQUIRES a real risk-free rate — it is not defaulted to zero. Leaving
 * it out raises Sharpe for every stock, and for the calmest ones the most, which
 * spoils the comparison the metric exists for. No rate, no number.
 *
 * Uses arithmetic mean daily excess return scaled by 252 over daily
 * volatility scaled by sqrt(252) — the standard construction.
 *
 * @param {Array} candles - oldest-first, with .close
 * @param {number} riskFreeAnnual - decimal fraction (0.043 = 4.3%)
 * @param {number} maxSessions - lookback window (default ~1 year)
 * @returns {{sharpe:number, annualReturn:number, annualVol:number, sessions:number}|null}
 */
export function computeSharpe(candles, riskFreeAnnual, maxSessions = 252) {
  if (!Array.isArray(candles) || !isNum(riskFreeAnnual)) return null;

  const closes = candles.map((c) => c?.close).filter(isNum);
  const window = closes.slice(-Math.max(60, maxSessions + 1));
  if (window.length < 60) return null;

  const rets = [];
  for (let i = 1; i < window.length; i++) {
    if (window[i - 1] > 0) rets.push(window[i] / window[i - 1] - 1);
  }
  if (rets.length < 50) return null;

  const n = rets.length;
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1);
  const dailyVol = Math.sqrt(variance);
  if (!(dailyVol > 0)) return null;

  const annualReturn = mean * 252;
  const annualVol = dailyVol * Math.sqrt(252);
  const sharpe = (annualReturn - riskFreeAnnual) / annualVol;

  return { sharpe, annualReturn, annualVol, sessions: n };
}

/** Rounded words for a ratio that is itself approximate: annualising by √252 assumes independent days. */
export function describeSharpe(sharpe) {
  if (!isNum(sharpe)) return null;
  if (sharpe >= 1) return { label: 'פיצוי גבוה על הסיכון', tone: 'good' };
  if (sharpe >= 0.4) return { label: 'פיצוי סביר על הסיכון', tone: 'neutral' };
  if (sharpe >= 0) return { label: 'פיצוי נמוך על הסיכון', tone: 'caution' };
  return { label: 'פחות מפיקדון בלי סיכון', tone: 'weak' };
}

export function describeBeta(beta) {
  if (!isNum(beta)) return null;
  if (beta >= 1.3) return { label: 'רגישה מאוד לשוק', tone: 'caution' };
  if (beta >= 0.8) return { label: 'נעה עם השוק', tone: 'neutral' };
  if (beta >= 0.3) return { label: 'יציבה יותר מהשוק', tone: 'good' };
  return { label: 'כמעט לא קשורה לשוק', tone: 'neutral' };
}
