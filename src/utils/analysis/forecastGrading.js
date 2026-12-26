/** Grades stored forecasts against what the price did afterwards. */
import { MILD_SIGMAS } from './projections.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const TRADE_WINDOW = 63; // sessions a target or stop has to be reached
export const MIN_GRADED = 10;

/** Sessions after the snapshot day, with the starting close. */
export function outcomeAfter(candles, snapshotDate) {
  const at = (candles ?? []).findLastIndex((c) => c.date <= snapshotDate);
  if (at === -1) return null;
  return { start: candles[at].close, bars: candles.slice(at + 1) };
}

/** Only a real up/down call is graded; "no lean" claimed nothing. */
export function gradeNextDay(call, outcome) {
  if (!call || (call.direction !== 'up' && call.direction !== 'down')) return null;
  const bar = outcome?.bars[0];
  if (!bar) return { kind: 'nextDay', verdict: 'pending' };
  const went = bar.close > outcome.start;
  const prob = call.direction === 'up' ? call.probabilityUp : 1 - call.probabilityUp;
  if (bar.close === outcome.start) return null;
  return { kind: 'nextDay', verdict: went === (call.direction === 'up') ? 'hit' : 'miss', prob };
}

const bucketOf = (ret, t) => (ret < t.downMax ? 'down' : ret <= t.mildMax ? 'mild' : 'up');

/** Share of a normal distribution below x (Zelen and Severo, error under 1e-7). */
function normalBelow(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI))
    * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - tail : tail;
}

/**
 * For a saved forecast whose limits do not give a volatility. Measured: 20,000
 * paths with no drift from the daily moves of each of the 16 demo stocks.
 */
export const NO_VIEW_FALLBACK = { week: 0.39, month: 0.4, quarter: 0.41, sixMonth: 0.43, year: 0.44 };

/**
 * How often someone with no view would be right: the likeliest of the three
 * outcomes when the price is as likely to gain as to lose on average, with this
 * stock's own volatility. Not 1/3, since the outcomes are not equally likely.
 * The saved limits hold the volatility, so older snapshots work too.
 */
export function noViewChance(h) {
  const { downMax, mildMax } = h?.thresholds ?? {};
  const sigma = isNum(mildMax) && mildMax > 0 ? Math.log1p(mildMax) / MILD_SIGMAS : null; // of the whole horizon
  if (sigma === null || !isNum(downMax) || downMax >= 0 || downMax <= -1) return NO_VIEW_FALLBACK[h?.key] ?? null;
  const below = (move) => normalBelow((Math.log1p(move) + (sigma * sigma) / 2) / sigma); // the average price stays put
  const down = below(downMax);
  const up = 1 - below(mildMax);
  return Math.max(down, 1 - down - up, up);
}

/** The most likely of three outcomes counts as the forecast; its probability is graded too. */
export function gradeHorizon(h, outcome) {
  if (!h?.thresholds || !h.probs) return null;
  const base = { kind: `horizon:${h.key}` };
  const bar = outcome?.bars[h.days - 1];
  if (!bar) return { ...base, verdict: 'pending' };
  const [top, prob] = Object.entries(h.probs).sort((a, b) => b[1] - a[1])[0];
  return { ...base, verdict: bucketOf(bar.close / outcome.start - 1, h.thresholds) === top ? 'hit' : 'miss', prob, noView: noViewChance(h) };
}

/** Whichever level is touched first decides. Both on one day counts as the stop: the cautious reading. */
export function gradeTradeSetup(setup, outcome) {
  if (!setup || !isNum(setup.stop) || !isNum(setup.target)) return null;
  const bars = outcome?.bars.slice(0, TRADE_WINDOW) ?? [];
  for (const b of bars) {
    if (b.low <= setup.stop) return { kind: 'tradeSetup', verdict: 'miss' };
    if (b.high >= setup.target) return { kind: 'tradeSetup', verdict: 'hit' };
  }
  return { kind: 'tradeSetup', verdict: bars.length < TRADE_WINDOW ? 'pending' : 'expired' };
}

export function gradeSnapshot(snapshot, candles) {
  const f = snapshot?.forecast;
  const outcome = outcomeAfter(candles, snapshot?.snapshot_date);
  if (!f || !outcome) return [];
  return [
    gradeNextDay(f.nextDay, outcome),
    ...(f.horizons ?? []).map((h) => gradeHorizon(h, outcome)),
    gradeTradeSetup(f.tradeSetup, outcome),
  ].filter(Boolean);
}

const LABELS = {
  nextDay: 'כיוון ליום הבא',
  'horizon:week': 'שבוע', 'horizon:month': 'חודש', 'horizon:quarter': 'רבעון',
  'horizon:sixMonth': 'חצי שנה', 'horizon:year': 'שנה',
  tradeSetup: 'יעד לפני סטופ',
};
/** What the same forecasts would score with no view: a coin for the next day, noViewChance for the rest. */
function chanceOf(kind, rows) {
  if (kind === 'nextDay') return 1 / 2;
  const known = rows.map((g) => g.noView).filter(isNum);
  return known.length ? known.reduce((s, x) => s + x, 0) / known.length : null;
}

export function summarizeAccuracy(grades) {
  return Object.entries(LABELS).map(([kind, label]) => {
    const rows = grades.filter((g) => g.kind === kind);
    const hits = rows.filter((g) => g.verdict === 'hit').length;
    const decided = hits + rows.filter((g) => g.verdict === 'miss').length;
    const probs = rows.filter((g) => isNum(g.prob) && g.verdict !== 'pending');
    return {
      kind, label, hits, decided,
      pending: rows.filter((g) => g.verdict === 'pending').length,
      expired: rows.filter((g) => g.verdict === 'expired').length,
      accuracy: decided ? hits / decided : null,
      stated: probs.length ? probs.reduce((s, g) => s + g.prob, 0) / probs.length : null,
      brier: probs.length ? probs.reduce((s, g) => s + (g.prob - (g.verdict === 'hit' ? 1 : 0)) ** 2, 0) / probs.length : null,
      chance: chanceOf(kind, rows),
      reliable: decided >= MIN_GRADED,
    };
  }).filter((r) => r.decided + r.pending + r.expired > 0);
}
