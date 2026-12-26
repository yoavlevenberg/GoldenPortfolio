/**
 * Did past scores and forecasts turn out right?
 *
 * Every snapshot is measured after the same fixed periods (30 and 90 days)
 * against the market over the same dates. A result, once its day has passed,
 * is read from price history and never changes again.
 */
import { addDays } from '../format.js';
import { SCORE_BANDS, bandFor } from './recommendationEngine.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

export const WINDOWS = [30, 90];
export const MIN_SAMPLE = 5;

/** Last close on or before a date; null if the history has not reached that date yet. */
export function closeOn(candles, iso) {
  if (!candles?.length || candles.at(-1).date < iso) return null;
  let found = null;
  for (const c of candles) {
    if (c.date > iso) break;
    if (isNum(c.close)) found = c.close;
  }
  return found;
}

export function measureSnapshot(snapshot, candles, marketCandles) {
  const out = { ticker: snapshot.ticker_symbol, date: snapshot.snapshot_date, score: snapshot.final_score };
  // Both ends come from the same (split-adjusted) history, not from the stored price.
  const start = closeOn(candles, snapshot.snapshot_date);
  const marketStart = closeOn(marketCandles, snapshot.snapshot_date);
  for (const days of WINDOWS) {
    const end = closeOn(candles, addDays(snapshot.snapshot_date, days));
    const marketEnd = closeOn(marketCandles, addDays(snapshot.snapshot_date, days));
    const ret = start && end ? end / start - 1 : null;
    const market = marketStart && marketEnd ? marketEnd / marketStart - 1 : null;
    out[`d${days}`] = ret === null || market === null ? null : { ret, market, excess: ret - market };
  }
  return out;
}

export function computeScoreTrackRecord(measured, days = 90) {
  const rows = (measured ?? []).filter((m) => isNum(m.score));
  const bands = SCORE_BANDS.map((band) => {
    const items = rows.filter((m) => bandFor(m.score).key === band.key);
    const excess = items.map((m) => m[`d${days}`]?.excess).filter(isNum);
    return {
      key: band.key, label: band.label, tone: band.tone, count: items.length, matured: excess.length,
      avgExcess: mean(excess),
      beatRate: excess.length ? excess.filter((x) => x > 0).length / excess.length : null,
      reliable: excess.length >= MIN_SAMPLE,
    };
  });
  const pairs = rows.map((m) => [m.score, m[`d${days}`]?.excess]).filter(([, e]) => isNum(e));
  return { days, total: rows.length, matured: pairs.length, bands, rankCorrelation: pairs.length >= 10 ? spearman(pairs) : null };
}

export function spearman(pairs) {
  const ranks = (values) => {
    const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const out = new Array(values.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j < order.length && order[j][0] === order[i][0]) j++;
      for (let k = i; k < j; k++) out[order[k][1]] = (i + j - 1) / 2;
      i = j;
    }
    return out;
  };
  const x = ranks(pairs.map((p) => p[0]));
  const y = ranks(pairs.map((p) => p[1]));
  const mx = mean(x);
  const my = mean(y);
  let xy = 0, xx = 0, yy = 0;
  x.forEach((v, i) => { xy += (v - mx) * (y[i] - my); xx += (v - mx) ** 2; yy += (y[i] - my) ** 2; });
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
}

/** What is stored from an analysis, so it can be checked later. */
export function buildScoreSnapshot({ userId, ticker, result, dateISO }) {
  const { scores, tradeSetup, nextDayPrediction: next, projection } = result;
  return {
    user_id: userId,
    ticker_symbol: ticker,
    snapshot_date: dateISO,
    final_score: scores.final,
    fundamentals_score: scores.fundamentals,
    technical_score: scores.technical,
    sentiment_score: scores.sentiment,
    price_at_snapshot: result.pricing.currentPrice,
    data_confidence: scores.dataQuality.level,
    forecast: {
      nextDay: next ? { direction: next.direction, probabilityUp: next.probabilityUp } : null,
      horizons: (projection?.horizons ?? []).map((h) => ({
        key: h.key, label: h.label, days: h.days, thresholds: h.thresholds,
        probs: Object.fromEntries(h.buckets.map((b) => [b.type, b.prob])),
      })),
      tradeSetup: isNum(tradeSetup?.stop) && isNum(tradeSetup?.target)
        ? { stop: tradeSetup.stop, target: tradeSetup.target, rr: tradeSetup.rrRatio }
        : null,
    },
  };
}
