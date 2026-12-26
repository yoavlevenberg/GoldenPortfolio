/**
 * Where the price could be later: a simulation, not a forecast of direction.
 *
 * Shape: daily returns are drawn from this stock's own past year (bootstrap),
 *   so its real volatility and fat tails are kept.
 * Centre: CAPM. Expected yearly return = risk-free + beta × equity premium,
 *   with Blume's adjustment pulling beta toward 1. Analyst growth forecasts are
 *   left out on purpose: they are already in the price, and stocks with the
 *   highest forecasts have returned less, not more.
 * Dividends: CAPM gives the total return. A dividend leaves the share price, so
 *   the simulated price grows only by what is left after the yield.
 *
 * Sources and reasoning: README.md, under "איך האפליקציה מחשבת"
 */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

export const SESSIONS_PER_YEAR = 252;
/** Damodaran's implied US equity premium over the 10-year Treasury, 2026. */
export const EQUITY_RISK_PREMIUM = 0.042;
const FALLBACK_RATE = 0.045;
/** Above this a yield is a one-off payment, a collapsed price or a wrong unit, and says nothing about next year. Judgement. */
export const MAX_PLAUSIBLE_YIELD = 0.2;
const EARNINGS_MOVE_IN_SIGMAS = 4; // judgement: a report day moves about four ordinary days
/** A move within this many sigmas of the horizon counts as "small". */
export const MILD_SIGMAS = 0.3;
const EARNINGS_EFFECT_SESSIONS = 63; // beyond a quarter, past report days already sit in the sample

export const HORIZONS = [
  { key: 'week', label: 'שבוע', days: 5 },
  { key: 'month', label: 'חודש', days: 21 },
  { key: 'quarter', label: 'רבעון', days: 63 },
  { key: 'sixMonth', label: 'חצי שנה', days: 126 },
  { key: 'year', label: 'שנה', days: 252 },
];

export function logReturns(candles, sessions = SESSIONS_PER_YEAR) {
  const closes = (candles ?? []).map((c) => c?.close).filter((c) => isNum(c) && c > 0).slice(-(sessions + 1));
  return closes.slice(1).map((c, i) => Math.log(c / closes[i]));
}

/** Yearly volatility from daily log returns, sample standard deviation. */
export function annualVolatility(candles, sessions = SESSIONS_PER_YEAR) {
  const r = logReturns(candles, sessions);
  if (r.length < 40) return null;
  const m = mean(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(SESSIONS_PER_YEAR);
}

export const adjustedBeta = (beta) => (isNum(beta) ? clamp(0.67 * beta + 0.33, 0.3, 2.2) : 1);

/** Price change and dividends together. */
export function expectedAnnualReturn(beta, longRate) {
  return (isNum(longRate) ? longRate : FALLBACK_RATE) + adjustedBeta(beta) * EQUITY_RISK_PREMIUM;
}

/** The yield to take off the price. Missing or implausible counts as no dividend. */
export const usableYield = (y) => (isNum(y) && y > 0 && y <= MAX_PLAUSIBLE_YIELD ? y : 0);

/** Calendar days to trading sessions. */
export const toSessions = (calendarDays) => Math.round((calendarDays * SESSIONS_PER_YEAR) / 365);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

const quantile = (sorted, q) => {
  const at = q * (sorted.length - 1);
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
};

/**
 * One simulation feeds the cone and every horizon, so they can never disagree.
 * @param {{beta?:number, longRate?:number, dividendYield?:number, earningsInDays?:number, paths?:number}} options
 */
export function simulatePrices(candles, price, { beta = null, longRate = null, dividendYield = null, earningsInDays = null, paths = 4000 } = {}) {
  if (!isNum(price) || price <= 0) return null;
  const returns = logReturns(candles);
  if (returns.length < 60) return null;

  const m = mean(returns);
  const centered = returns.map((r) => r - m);
  const dailySigma = Math.sqrt(centered.reduce((s, r) => s + r * r, 0) / (centered.length - 1));
  const annual = expectedAnnualReturn(beta, longRate);
  const paidOut = usableYield(dividendYield);
  const priceGrowth = annual - paidOut;
  // E[exp(r)] > exp(E[r]), so without this term every average would come out too high.
  const convexity = Math.log(mean(centered.map(Math.exp)));
  const drift = Math.log(1 + priceGrowth) / SESSIONS_PER_YEAR - convexity;

  const last = HORIZONS.at(-1).days;
  const earningsStep = isNum(earningsInDays) && earningsInDays >= 0 ? toSessions(earningsInDays) : null;
  const shockSigma = Math.min(0.2, EARNINGS_MOVE_IN_SIGMAS * dailySigma);
  const stepOf = new Map(HORIZONS.map((h, i) => [h.days - 1, i]));
  const ends = HORIZONS.map(() => new Float64Array(paths));
  const rand = mulberry32(0xc0ffee);

  for (let p = 0; p < paths; p++) {
    const shock = earningsStep === null ? 0 : normal(rand) * shockSigma - (shockSigma * shockSigma) / 2;
    let log = 0;
    for (let d = 0; d < last; d++) {
      log += centered[(rand() * centered.length) | 0] + drift;
      const i = stepOf.get(d);
      if (i !== undefined) {
        const reported = earningsStep !== null && earningsStep <= d && d < EARNINGS_EFFECT_SESSIONS;
        ends[i][p] = Math.exp(log + (reported ? shock : 0)) - 1;
      }
    }
  }

  const horizons = HORIZONS.map((h, i) => {
    const moves = ends[i].sort();
    const sigma = dailySigma * Math.sqrt(h.days);
    // "Small move" is relative to this stock's own volatility.
    const downMax = Math.expm1(-MILD_SIGMAS * sigma);
    const mildMax = Math.expm1(MILD_SIGMAS * sigma);
    const share = (test) => moves.reduce((n, x) => n + (test(x) ? 1 : 0), 0) / paths;
    const buckets = [
      { type: 'down', prob: share((x) => x < downMax) },
      { type: 'mild', prob: share((x) => x >= downMax && x <= mildMax) },
      { type: 'up', prob: share((x) => x > mildMax) },
    ];
    return {
      ...h,
      mean: mean(Array.from(moves)),
      p5: quantile(moves, 0.05), p25: quantile(moves, 0.25), median: quantile(moves, 0.5),
      p75: quantile(moves, 0.75), p95: quantile(moves, 0.95),
      probLoss: share((x) => x < 0),
      thresholds: { downMax, mildMax },
      buckets,
    };
  });

  const at = (move) => price * (1 + move);
  return {
    paths,
    expectedAnnualReturn: annual, // with dividends
    expectedPriceReturn: priceGrowth, // what the paths, the cone and the horizons follow
    dividendYield: paidOut,
    adjustedBeta: adjustedBeta(beta),
    horizons,
    cone: [
      { days: 0, label: 'היום', p5: price, p25: price, p50: price, p75: price, p95: price },
      ...horizons.map((h) => ({ days: h.days, label: h.label, p5: at(h.p5), p25: at(h.p25), p50: at(h.median), p75: at(h.p75), p95: at(h.p95) })),
    ],
    earningsInHorizon: earningsStep !== null && earningsStep < EARNINGS_EFFECT_SESSIONS ? earningsInDays : null,
  };
}

/** Drops from a peak during the past year, and how long full recoveries took. */
export function computeDrawdownStats(candles) {
  const closes = (candles ?? []).map((c) => c?.close).filter(isNum).slice(-SESSIONS_PER_YEAR);
  if (closes.length < 40) return null;
  let peak = closes[0];
  let maxDrawdown = 0;
  let trough = null;
  const recoveries = [];
  closes.forEach((c, i) => {
    if (c >= peak) {
      if (trough !== null) recoveries.push(i - trough);
      trough = null;
      peak = c;
      return;
    }
    const dd = c / peak - 1;
    maxDrawdown = Math.min(maxDrawdown, dd);
    if (dd <= -0.1 && (trough === null || c < closes[trough])) trough = i;
  });
  return {
    maxDrawdown,
    currentDrawdown: closes.at(-1) / peak - 1,
    avgRecoveryDays: recoveries.length ? Math.round(mean(recoveries)) : null,
    recoveredEpisodes: recoveries.length,
    openEpisode: trough !== null,
    sessions: closes.length,
  };
}
