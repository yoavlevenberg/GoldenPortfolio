/**
 * Tomorrow's direction. Almost a coin toss, and presented as one.
 *
 * One-day returns are close to unpredictable. The signals below lean the
 * probability a little; the scale keeps it between 44% and 56%, and the expected
 * move follows from that probability instead of being a full day's volatility.
 */
import { logReturns } from './projections.js';
import { pct } from '../format.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const MAX_LEAN = 0.06;
const CALL_THRESHOLD = 0.02; // closer than this to 50% is "no call"

/** @returns {Array<{label:string, lean:number, weight:number}>} lean is -1..1 */
function collectSignals({ indicators: i, chartAnalysis, dailyChangePct, regime, sectorRegime }) {
  const out = [];
  const add = (label, lean, weight) => out.push({ label, lean, weight });

  if (i?.macd && isNum(i.macd.macd) && isNum(i.macd.signal)) {
    const up = i.macd.macd > i.macd.signal;
    add(up ? 'MACD מעל קו האיתות' : 'MACD מתחת לקו האיתות', up ? 0.4 : -0.4, 1);
  }
  if (isNum(i?.sma50) && isNum(i?.sma200) && isNum(i?.currentPrice)) {
    if (i.currentPrice > i.sma50 && i.sma50 > i.sma200) add('המחיר מעל ממוצע 50, והוא מעל ממוצע 200', 0.4, 1.2);
    else if (i.currentPrice < i.sma50 && i.sma50 < i.sma200) add('המחיר מתחת לממוצע 50, והוא מתחת לממוצע 200', -0.4, 1.2);
  }
  if (isNum(i?.volumeTrend)) {
    if (i.volumeTrend > 1.3) add('יותר מסחר בימי עלייה', 0.3, 0.9);
    else if (i.volumeTrend < 0.77) add('יותר מסחר בימי ירידה', -0.3, 0.9);
  }
  const patterns = chartAnalysis?.patterns ?? [];
  const net = patterns.filter((p) => p.signal === 'bullish').length - patterns.filter((p) => p.signal === 'bearish').length;
  if (net !== 0) add(net > 0 ? 'רוב תבניות הגרף חיוביות' : 'רוב תבניות הגרף שליליות', clamp(net * 0.15, -0.4, 0.4), 1);
  if (isNum(dailyChangePct) && Math.abs(dailyChangePct) >= 4) {
    add(dailyChangePct > 0 ? 'עלייה חדה היום, לפעמים מתקנת למחרת' : 'ירידה חדה היום, לפעמים מתקנת למחרת', dailyChangePct > 0 ? -0.25 : 0.25, 0.6);
  }
  const beta = clamp(chartAnalysis?.beta?.beta ?? 1, 0.2, 2);
  if (regime?.regime === 'bullish') add('השוק כולו במגמת עלייה', 0.25 * beta, 1);
  if (regime?.regime === 'bearish') add('השוק כולו במגמת ירידה', -0.25 * beta, 1);
  if (sectorRegime?.regime === 'bullish') add('הענף במגמת עלייה', 0.2 * beta, 0.8);
  if (sectorRegime?.regime === 'bearish') add('הענף במגמת ירידה', -0.2 * beta, 0.8);
  return out;
}

export function computeNextDayPrediction(input) {
  const price = input.indicators?.currentPrice;
  const returns = logReturns(input.historicalPrices, 60);
  if (!isNum(price) || price <= 0 || returns.length < 40) return null;

  const signals = collectSignals(input);
  const weight = signals.reduce((s, x) => s + x.weight, 0);
  const lean = weight > 0 ? signals.reduce((s, x) => s + x.lean * x.weight, 0) / weight : 0;
  const probabilityUp = 0.5 + MAX_LEAN * clamp(lean / 0.4, -1, 1);

  const m = returns.reduce((s, r) => s + r, 0) / returns.length;
  const sigma = Math.sqrt(returns.reduce((s, r) => s + (r - m) ** 2, 0) / (returns.length - 1));
  const typicalMove = returns.reduce((s, r) => s + Math.abs(r), 0) / returns.length;
  const expectedMove = (2 * probabilityUp - 1) * typicalMove;

  const direction =
    probabilityUp >= 0.5 + CALL_THRESHOLD ? 'up' : probabilityUp <= 0.5 - CALL_THRESHOLD ? 'down' : 'flat';
  const daysUntil = input.nextEarnings?.daysUntil;
  const reportSoon = isNum(daysUntil) && daysUntil >= 0 && daysUntil <= 3;

  return {
    direction,
    directionLabel: { up: 'נטייה קלה לעלייה', down: 'נטייה קלה לירידה', flat: 'אין נטייה ברורה' }[direction],
    probabilityUp,
    expectedMove,
    typicalMove,
    range: { low: price * Math.exp(-sigma), high: price * Math.exp(sigma) },
    drivers: signals
      .sort((a, b) => Math.abs(b.lean * b.weight) - Math.abs(a.lean * a.weight))
      .slice(0, 5)
      .map((s) => ({ label: s.label, signal: s.lean > 0 ? 'bullish' : 'bearish' })),
    note: `ביום רגיל המניה זזה בערך ${pct(typicalMove)} לכל כיוון. התחזית ליום אחד קרובה להטלת מטבע.${
      reportSoon ? ' דוח רבעוני צפוי בימים הקרובים, והתנועה יכולה להיות חדה בהרבה.' : ''}`,
  };
}
