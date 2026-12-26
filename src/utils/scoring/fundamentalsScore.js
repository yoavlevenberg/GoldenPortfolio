/**
 * Fundamentals Score — computes a 0-100 score from financial ratios,
 * income-statement growth, forward analyst estimates, and DCF valuation.
 *
 * - Each metric maps to a 0-100 sub-score by linear interpolation between
 *   brackets, with no cliff edges; see ./interp.js.
 * - Inputs whose size means nothing get a fixed score instead (negative P/E,
 *   negative return on equity, negative equity).
 * - A null input is skipped (null = missing, never zero).
 * - Final score = weighted mean of the available sub-scores, rounded.
 *   Fewer than MIN_METRICS available → null.
 *
 * The brackets and the weights are judgement, not a proven result.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation.
 */

import { interp } from './interp.js';

const isNum = (v) => typeof v === 'number' && isFinite(v);

// ── Metric scorers (interpolated) ────────────────────────────────────────────

/** P/E ratio: lower is cheaper; negative/zero = losing money (hard low score). */
function scorePE(pe) {
  if (!isNum(pe)) return null;
  if (pe <= 0) return 20; // unprofitable — PE magnitude is meaningless when negative
  return interp(pe, [[0, 90], [15, 90], [25, 75], [40, 55], [60, 40], [120, 25]]);
}

/** PEG ratio: <1 = growth cheaper than price. */
function scorePEG(peg) {
  if (!isNum(peg)) return null;
  if (peg <= 0) return 30; // negative/zero PEG = broken or no growth priced
  return interp(peg, [[0, 90], [1, 90], [1.5, 75], [2, 60], [3, 40], [5, 25]]);
}

/** Gross margin (0-1 fraction); higher is better. */
function scoreGrossMargin(gm) {
  if (!isNum(gm)) return null;
  return interp(gm, [[0, 30], [0.1, 45], [0.2, 60], [0.35, 75], [0.5, 90], [1, 90]]);
}

/** Net margin (fraction); negative = unprofitable — interpolated so deeper
 *  losses score progressively worse (a -20% margin is worse than -2%). */
function scoreNetMargin(nm) {
  if (!isNum(nm)) return null;
  return interp(nm, [[-0.5, 20], [0, 45], [0.05, 60], [0.1, 75], [0.2, 90], [1, 90]]);
}

/** Return on equity (fraction); negative = negative equity / losses. */
function scoreROE(roe) {
  if (!isNum(roe)) return null;
  if (roe < 0) return 20; // negative returns — red flag, magnitude not linearly meaningful
  return interp(roe, [[0, 45], [0.08, 60], [0.15, 75], [0.25, 90], [1, 90]]);
}

/** Debt-to-equity: lower is safer; negative equity is a red flag. */
function scoreDebtToEquity(de) {
  if (!isNum(de)) return null;
  if (de < 0) return 20; // negative equity: liabilities exceed assets
  return interp(de, [[0, 90], [0.5, 90], [1, 75], [2, 55], [5, 30]]);
}

/** Current ratio: liquidity, higher is better. */
function scoreCurrentRatio(cr) {
  if (!isNum(cr)) return null;
  return interp(cr, [[0, 25], [0.8, 45], [1, 65], [1.5, 80], [2, 90], [10, 90]]);
}

/** Revenue growth YoY (fraction). */
function scoreRevenueGrowth(g) {
  if (!isNum(g)) return null;
  return interp(g, [[-0.3, 20], [-0.05, 35], [0, 50], [0.03, 65], [0.1, 80], [0.2, 95], [2, 95]]);
}

/** Forward EPS CAGR from analyst estimates (fraction, annualized). */
function scoreForwardEpsGrowth(g) {
  if (!isNum(g)) return null;
  return interp(g, [[-0.5, 25], [0, 45], [0.03, 55], [0.08, 70], [0.15, 82], [0.25, 85], [0.5, 72], [2, 60]]);
}

/** DCF upside vs price ((dcf - price) / price). Noisy — one metric of many. */
function scoreDcfUpside(u) {
  if (!isNum(u)) return null;
  return interp(u, [[-1, 20], [-0.3, 40], [-0.1, 60], [0.1, 80], [0.3, 95], [5, 95]]);
}

/**
 * Earnings surprise track record: the fraction of recent quarters that beat analyst EPS estimates.
 */
function scoreEarningsSurprises(surprises) {
  if (!Array.isArray(surprises) || surprises.length < 2) return null;
  const reported = surprises.filter((s) => isNum(s?.surprisePercent));
  if (reported.length < 2) return null;
  const beats = reported.filter((s) => s.surprisePercent > 0).length;
  const beatRatio = beats / reported.length;
  return interp(beatRatio, [[0, 25], [0.25, 40], [0.5, 55], [0.75, 75], [1, 90]]);
}

/** Forward P/E: price vs NEXT year's estimated earnings. */
function scoreForwardPE(fpe) {
  if (!isNum(fpe)) return null;
  if (fpe <= 0) return 20; // analysts expect losses next year
  return interp(fpe, [[0, 95], [12, 95], [18, 85], [25, 70], [35, 55], [50, 40], [100, 25]]);
}

// ── Derived inputs ────────────────────────────────────────────────────────────

/**
 * Analyst estimate rows for years that have not ended yet, nearest first.
 *
 * A list of estimates can also hold past years. Without this filter "next year"
 * could be a year that is already over, and forward P/E and EPS growth would
 * both be wrong.
 *
 * Without `asOfISO` (YYYY-MM-DD) future cannot be told from past, so the answer
 * is null rather than a guess. The scoring engine never reads the clock itself.
 *
 * @param {Array<{date?: string, epsAvg?: number}> | null} estimates
 * @param {string | null} asOfISO
 * @returns {Array<object> | null} oldest-first future rows, or null
 */
function futureEstimates(estimates, asOfISO) {
  if (!Array.isArray(estimates) || estimates.length === 0) return null;
  const asOfDays = daysFromIsoDate(asOfISO);
  if (asOfDays === null) return null;
  const rows = estimates
    .filter((e) => {
      const d = daysFromIsoDate(e?.date);
      return d !== null && d > asOfDays;
    })
    .sort((a, b) => a.date.localeCompare(b.date)); // nearest future year first
  return rows.length ? rows : null;
}

/** Forward P/E from the NEAREST FUTURE-year analyst EPS estimate. */
function deriveForwardPE(estimates, currentPrice, asOfISO = null) {
  if (!isNum(currentPrice) || currentPrice <= 0) return null;
  const sorted = futureEstimates(estimates, asOfISO);
  if (!sorted) return null;
  const near = sorted.find((e) => isNum(e.epsAvg));
  if (!near) return null;
  if (near.epsAvg <= 0) return -1; // sentinel: losses expected
  return currentPrice / near.epsAvg;
}

/** Latest YoY revenue growth from income statements, in whatever order they come. */
function deriveRevenueGrowth(incomeStatements) {
  if (!Array.isArray(incomeStatements) || incomeStatements.length < 2) return null;
  const sorted = [...incomeStatements]
    .filter((s) => s?.date)
    .sort((a, b) => b.date.localeCompare(a.date)); // newest first
  if (sorted.length < 2) return null;
  const curr = sorted[0]?.revenue;
  const prev = sorted[1]?.revenue;
  if (!isNum(curr) || !isNum(prev) || prev === 0) return null;
  return (curr - prev) / Math.abs(prev);
}

/** Revenue growth from Finnhub's trailing-year figure when statements are missing. */
function deriveRevenueGrowthWithFallback(fundamentals) {
  const fromStatements = deriveRevenueGrowth(fundamentals?.incomeStatements);
  if (fromStatements !== null) return fromStatements;
  const fb = fundamentals?.growthFallback?.revenueGrowthYoy;
  return isNum(fb) ? fb : null;
}

/**
 * Days since 1970-01-01 for a YYYY-MM-DD string, or null if unparseable.
 * Plain arithmetic (Howard Hinnant's days_from_civil), so no time zone or date
 * parser is involved.
 */
function daysFromIsoDate(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  let y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  y -= mo <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;                                   // [0, 399]
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Annualized FORWARD EPS growth (CAGR) from analyst estimates. Only future
 * fiscal years count. It feeds this score only: the price simulation leaves
 * analyst growth out (see projections.js).
 */
function deriveForwardEpsCagr(estimates, asOfISO = null) {
  const sorted = futureEstimates(estimates, asOfISO);
  if (!sorted || sorted.length < 2) return null;
  const near = sorted[0];
  const far = sorted[sorted.length - 1];
  if (!isNum(far?.epsAvg) || !isNum(near?.epsAvg)) return null;
  if (near.epsAvg <= 0) {
    return null; // no growth rate exists from a loss; see deriveEpsTurn
  }
  // Year span from ACTUAL dates — never assume entries are consecutive years
  const nearDays = daysFromIsoDate(near.date);
  const farDays = daysFromIsoDate(far.date);
  if (nearDays === null || farDays === null) return null;
  const years = (farDays - nearDays) / 365.25;
  if (!isFinite(years) || years < 0.5) return null;
  const ratio = far.epsAvg / near.epsAvg;
  if (ratio <= 0) return null; // sliding into a loss; see deriveEpsTurn
  return Math.pow(ratio, 1 / years) - 1;
}

/** A change of sign has no growth rate, so it is reported as a direction instead. */
function deriveEpsTurn(estimates, asOfISO) {
  const rows = futureEstimates(estimates, asOfISO)?.filter((e) => isNum(e.epsAvg));
  if (!rows || rows.length < 2) return null;
  const near = rows[0].epsAvg;
  const far = rows[rows.length - 1].epsAvg;
  if (near <= 0 && far > 0) return 'to-profit';
  if (near > 0 && far <= 0) return 'to-loss';
  return null;
}

/**
 * DCF upside fraction. A DCF model can give absurd values, for example for a
 * company that is just turning profitable, so values far from the price are dropped.
 */
function deriveDcfUpside(dcf, currentPrice) {
  if (!isNum(dcf?.dcf)) return null;
  const price = isNum(currentPrice) ? currentPrice : dcf?.stockPrice;
  if (!isNum(price) || price <= 0) return null;
  const ratio = dcf.dcf / price;
  // DCF below 20% of price or above 5x price says more about the model than about the company
  if (ratio < 0.2 || ratio > 5) return null;
  return (dcf.dcf - price) / price;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Minimum available metrics for a fundamentals score to be meaningful.
 * Below this, the component returns null (honest "insufficient data")
 * rather than a score that rests on one or two numbers.
 */
const MIN_METRICS = 3;

/**
 * Free cash flow yield: FCF as a percentage of market cap — "what cash
 * return does the business throw off at this price?". Harder to
 * dress up than earnings.
 */
function scoreFcfYield(y) {
  if (!isNum(y)) return null;
  return interp(y, [[-0.05, 15], [0, 30], [0.02, 50], [0.04, 68], [0.06, 82], [0.10, 93], [0.5, 95]]);
}

/**
 * QUALITY OF EARNINGS — free cash flow divided by net income.
 *
 * A company can report a healthy accounting profit while generating little
 * actual cash (aggressive revenue recognition, ballooning receivables,
 * capitalised costs). Persistently low conversion is a warning sign.
 *
 *   > 1.0  cash exceeds reported profit — conservative, high quality
 *   ~ 1.0  profit converts cleanly into cash
 *   < 0.7  profit is not turning into cash — investigate why
 */
function scoreFcfConversion(c) {
  if (!isNum(c)) return null;
  return interp(c, [[-0.5, 12], [0, 22], [0.4, 40], [0.7, 58], [0.9, 74], [1.1, 88], [1.6, 92], [5, 92]]);
}

/**
 * Derives FCF conversion from two ratios:
 *   P/E ÷ P/FCF = (price/EPS) ÷ (price/FCFps) = FCFps/EPS = FCF/netIncome
 * Exact only when both cover the same period; a provider may give one of them
 * for the trailing year and the other for the last fiscal year.
 * A P/E that is not positive means no profit, where the ratio has no meaning.
 */
function deriveFcfConversion(ratios) {
  const pe = ratios?.peRatio;
  const pfcf = ratios?.priceToFcf;
  if (!isNum(pe) || !isNum(pfcf) || pe <= 0 || pfcf === 0) return null;
  const conv = pe / pfcf;
  // Guard against ratio artifacts on near-zero denominators
  if (!isNum(conv) || conv > 10 || conv < -5) return null;
  return conv;
}

/**
 * MARGIN TREND — the DIRECTION of profitability, not its level.
 *
 * A company at 12% net margin that was at 6% three years ago is a very
 * different business from one that fell to 12% from 20%, yet a level-only
 * metric scores them identically. Direction is what reveals pricing power,
 * operating leverage and competitive pressure.
 */
function scoreMarginTrend(deltaPp) {
  if (!isNum(deltaPp)) return null;
  // deltaPp is the change in NET MARGIN in percentage points
  return interp(deltaPp, [[-20, 20], [-8, 30], [-3, 45], [0, 60], [3, 76], [8, 88], [30, 92]]);
}

/**
 * REVENUE ACCELERATION — is growth speeding up or slowing down?
 * A company can still grow well while its growth is fading.
 */
function scoreRevenueAcceleration(accel) {
  if (!isNum(accel)) return null;
  return interp(accel, [[-0.5, 22], [-0.15, 38], [-0.05, 52], [0, 62], [0.05, 76], [0.15, 86], [1, 90]]);
}

/** Net margin per fiscal year, oldest-first. */
function netMarginSeries(incomeStatements) {
  if (!Array.isArray(incomeStatements) || incomeStatements.length < 3) return null;
  const sorted = [...incomeStatements]
    .filter((s) => s?.date && isNum(s.revenue) && s.revenue > 0 && isNum(s.netIncome))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 3) return null;
  return sorted.map((s) => ({ date: s.date, margin: s.netIncome / s.revenue, revenue: s.revenue }));
}

/** Change in net margin from the earliest to the latest year, in points. */
function deriveMarginTrend(incomeStatements) {
  const series = netMarginSeries(incomeStatements);
  if (!series) return null;
  const first = series[0].margin;
  const last = series[series.length - 1].margin;
  if (!isNum(first) || !isNum(last)) return null;
  return {
    deltaPp: (last - first) * 100,
    latest: last,
    earliest: first,
    years: series.length,
  };
}

/** Latest YoY revenue growth minus the prior year's YoY growth. */
function deriveRevenueAcceleration(incomeStatements) {
  const series = netMarginSeries(incomeStatements);
  if (!series || series.length < 3) return null;
  const n = series.length;
  const r2 = series[n - 1].revenue, r1 = series[n - 2].revenue, r0 = series[n - 3].revenue;
  if (!(r1 > 0) || !(r0 > 0)) return null;
  const gLatest = (r2 - r1) / r1;
  const gPrior = (r1 - r0) / r0;
  if (!isNum(gLatest) || !isNum(gPrior)) return null;
  return { accel: gLatest - gPrior, gLatest, gPrior };
}

/**
 * VALUATION VS ITS OWN HISTORY — "is this expensive FOR THIS COMPANY?"
 *
 * Universal brackets cannot answer that. A P/E of 32 is rich for a bank and
 * ordinary for a software compounder; what matters is where today's multiple
 * sits against what this specific business has traded at.
 *
 * Uses P/E when the company is profitable now and was in at least three of the
 * past years, and P/S otherwise (a loss makes P/E meaningless, but revenue
 * multiples still compare).
 */
function scoreValuationVsHistory(vsMedianPct) {
  if (!isNum(vsMedianPct)) return null;
  // vsMedianPct < 0 means cheaper than its own typical multiple
  return interp(vsMedianPct, [[-0.6, 92], [-0.3, 86], [-0.12, 75], [0, 60], [0.15, 46], [0.4, 33], [1.5, 22]]);
}

/**
 * Places the current multiple inside the range of the company's own past years.
 * @returns {{metric,current,median,min,max,position,vsMedianPct,years}|null}
 */
function deriveValuationVsHistory(ratios, historicalRatios) {
  if (!Array.isArray(historicalRatios) || historicalRatios.length < 3) return null;

  const build = (key, currentValue) => {
    if (!isNum(currentValue) || currentValue <= 0) return null;
    const hist = historicalRatios
      .map((h) => h?.[key])
      .filter((v) => isNum(v) && v > 0);
    if (hist.length < 3) return null;
    const sorted = [...hist].sort((a, b) => a - b);
    const median = sorted.length % 2
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    if (!(median > 0)) return null;
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const position = max > min
      ? Math.min(1.2, Math.max(-0.2, (currentValue - min) / (max - min)))
      : null;
    return {
      metric: key === 'peRatio' ? 'P/E' : 'P/S',
      current: currentValue,
      median, min, max, position,
      vsMedianPct: currentValue / median - 1,
      years: hist.length,
    };
  };

  // P/E first; P/S only when P/E cannot be compared.
  return build('peRatio', ratios?.peRatio) ?? build('psRatio', ratios?.psRatio);
}

/**
 * VALUATION VS SECTOR — "is this cheap or expensive versus its peers?"
 *
 * The company's own history says whether it's cheap for itself; the sector
 * average says whether the whole group is cheap or expensive right now.
 * The two answer different questions, so both are scored.
 */
function scoreValuationVsSector(vsSectorPct) {
  if (!isNum(vsSectorPct)) return null;
  // vsSectorPct < 0 means cheaper than the sector average
  return interp(vsSectorPct, [[-0.6, 88], [-0.3, 80], [-0.1, 70], [0, 60], [0.15, 48], [0.5, 35], [2, 24]]);
}

/**
 * Compares the stock's P/E to its sector's average P/E.
 * @returns {{pe,sectorPE,sector,vsSectorPct}|null}
 */
function deriveValuationVsSector(ratios, sectorPE) {
  const pe = ratios?.peRatio;
  if (!isNum(pe) || pe <= 0) return null; // negative P/E = losses, not comparable
  if (!sectorPE || !isNum(sectorPE.pe) || sectorPE.pe <= 0) return null;
  return {
    pe,
    sectorPE: sectorPE.pe,
    sector: sectorPE.sector,
    vsSectorPct: pe / sectorPE.pe - 1,
  };
}

/**
 * Judgement. DCF and earnings surprises weigh less: a DCF depends heavily on its
 * assumptions, and surprises only describe past quarters. Weights are
 * re-normalized over whichever metrics are available.
 */
const WEIGHTS = Object.freeze({
  // Four metrics ask whether the price fits the earnings, and they overlap: pe,
  // valuationVsHistory and valuationVsSector are the same trailing P/E against
  // three yardsticks, while forwardPE uses next year's estimate. With full
  // weights one fact would count several times, so pe is lowered. It is the
  // least specific of the three, because it treats a bank and a software company
  // alike. It stays as a guard against a price that looks fine only next to an
  // expensive sector or an expensive past.
  pe: 0.6,
  peg: 1.1,
  grossMargin: 1.0,
  netMargin: 1.1,
  roe: 1.1,
  debtToEquity: 0.9,
  currentRatio: 0.8,
  revenueGrowth: 1.1,
  forwardPE: 1.2,
  forwardEpsGrowth: 1.0,
  fcfYield: 1.1,
  fcfConversion: 1.2,
  marginTrend: 1.1,
  revenueAcceleration: 0.9,
  valuationVsHistory: 1.1,
  valuationVsSector: 1.0,
  dcfUpside: 0.5,
  earningsSurprises: 0.7,
});

/** A bank's debt is its raw material, so these ratios say nothing about its health. */
const NOT_FOR_FINANCIALS = ['grossMargin', 'debtToEquity', 'currentRatio', 'fcfYield', 'fcfConversion'];
/**
 * Accounting writes buildings off every year even when they keep their value,
 * so a property company's net income looks low and everything divided by it, or
 * into it, misleads. Buying property also swallows free cash flow, and a DCF is
 * built on that flow. Gross margin stays: it is rent less the cost of running
 * the buildings, normally before the write-off. The sector's own measure, FFO,
 * is not in the free data and is not estimated.
 */
const NOT_FOR_REAL_ESTATE = [
  'pe', 'peg', 'forwardPE', 'valuationVsHistory', 'valuationVsSector',
  'netMargin', 'marginTrend', 'roe', 'fcfYield', 'fcfConversion', 'dcfUpside',
];

/**
 * Computes a fundamentals score (0-100) from the market inputs, plus
 * currentPrice for forward P/E and DCF upside.
 *
 * @param {object} fundamentals - { ratios, keyMetrics, incomeStatements, historicalRatios,
 *        analystEstimates, dcf, earningsSurprises, growthFallback, avForwardPE }
 * @param {number | null} currentPrice
 * @param {object | null} sectorPE - { sector, pe }
 * @param {string | null} asOfISO - YYYY-MM-DD reference date from the
 *        caller, used to tell future analyst estimates from past ones.
 * @returns {{ score: number | null, breakdown: object, derived: object, notExpected: string[] }}
 */
export function computeFundamentalsScore(fundamentals, currentPrice, sectorPE = null, asOfISO = null, { sector = null } = {}) {
  const f = fundamentals || {};
  const r = f.ratios || {};
  const k = f.keyMetrics || {};

  // Used by both the breakdown and the `derived` block below.
  const forwardPE = deriveForwardPE(f.analystEstimates, currentPrice, asOfISO) ?? f.avForwardPE ?? null;
  const forwardEpsCagr = deriveForwardEpsCagr(f.analystEstimates, asOfISO);
  const epsTurn = deriveEpsTurn(f.analystEstimates, asOfISO);
  const negativeEquity = (isNum(r.debtToEquity) && r.debtToEquity < 0) || (isNum(r.pbRatio) && r.pbRatio < 0);
  const revenueGrowth = deriveRevenueGrowthWithFallback(f);
  const dcfUpside = deriveDcfUpside(f.dcf, currentPrice);

  const breakdown = {
    pe: scorePE(r.peRatio),
    peg: scorePEG(r.pegRatio),
    grossMargin: scoreGrossMargin(r.grossMargin),
    netMargin: scoreNetMargin(r.netMargin),
    roe: negativeEquity ? null : scoreROE(k.roe), // loss / negative equity looks like a high return
    debtToEquity: scoreDebtToEquity(r.debtToEquity),
    currentRatio: scoreCurrentRatio(r.currentRatio),
    revenueGrowth: scoreRevenueGrowth(revenueGrowth),
    forwardPE: scoreForwardPE(forwardPE),
    forwardEpsGrowth: scoreForwardEpsGrowth(forwardEpsCagr),
    fcfYield: scoreFcfYield(k.fcfYield),
    fcfConversion: scoreFcfConversion(deriveFcfConversion(r)),
    marginTrend: scoreMarginTrend(deriveMarginTrend(f.incomeStatements)?.deltaPp ?? null),
    revenueAcceleration: scoreRevenueAcceleration(deriveRevenueAcceleration(f.incomeStatements)?.accel ?? null),
    valuationVsHistory: scoreValuationVsHistory(deriveValuationVsHistory(r, f.historicalRatios)?.vsMedianPct ?? null),
    valuationVsSector: scoreValuationVsSector(deriveValuationVsSector(r, sectorPE)?.vsSectorPct ?? null),
    dcfUpside: scoreDcfUpside(dcfUpside),
    earningsSurprises: scoreEarningsSurprises(f.earningsSurprises),
  };

  if (sector === 'Financial Services') for (const key of NOT_FOR_FINANCIALS) breakdown[key] = null;
  // Unsuitable is not the same as missing, so the coverage rule must not expect these.
  const notExpected = sector === 'Real Estate' ? NOT_FOR_REAL_ESTATE : [];
  for (const key of notExpected) breakdown[key] = null;

  const surprises = Array.isArray(f.earningsSurprises) ? f.earningsSurprises.filter((x) => isNum(x?.surprisePercent)) : null;
  const derived = {
    forwardPE,
    revenueGrowth,
    forwardEpsCagr,
    epsTurn,
    negativeEquity,
    dcfUpside,
    fcfYield: isNum(k.fcfYield) ? k.fcfYield : null,
    fcfConversion: deriveFcfConversion(r),
    marginTrend: deriveMarginTrend(f.incomeStatements),
    revenueAcceleration: deriveRevenueAcceleration(f.incomeStatements),
    valuationVsHistory: deriveValuationVsHistory(r, f.historicalRatios),
    valuationVsSector: deriveValuationVsSector(r, sectorPE),
    earningsBeats: surprises && surprises.length >= 2
      ? { beats: surprises.filter((x) => typeof x.surprisePercent === 'number' && x.surprisePercent > 0).length, total: surprises.length }
      : null,
  };

  // Weighted mean over available metrics (nulls skipped, weights re-normalized)
  let weightedSum = 0;
  let weightTotal = 0;
  let available = 0;
  for (const key of Object.keys(breakdown)) {
    const v = breakdown[key];
    if (isNum(v)) {
      const w = WEIGHTS[key] ?? 1;
      weightedSum += v * w;
      weightTotal += w;
      available++;
    }
  }

  if (available < MIN_METRICS || weightTotal === 0) {
    return { score: null, breakdown, derived, notExpected };
  }

  return { score: Math.round(weightedSum / weightTotal), breakdown, derived, notExpected };
}