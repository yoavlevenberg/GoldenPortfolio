/**
 * Coverage Quality — guards against two kinds of misleading output:
 *
 *   1. PRICE TARGETS FROM THIN COVERAGE.
 *      A "consensus" built from one or two analysts is not a consensus, and a
 *      stale target on a company that has since merged or restructured can
 *      imply an absurd upside.
 *
 *   2. QUALITY LANGUAGE ON UNPROFITABLE COMPANIES.
 *      The text must not say that quality is solid when the fundamentals score
 *      is weak or the company is losing money, however good sentiment looks.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Fewer than this many covering analysts → treat targets as unreliable. */
export const MIN_ANALYST_COVERAGE = 3;

/** A fundamentals score below this blocks all "quality is solid" copy. */
export const WEAK_FUNDAMENTALS_THRESHOLD = 50;

/**
 * Best-effort count of analysts actually covering the name.
 *
 * Sources, in order of reliability:
 *   1. grades consensus — the sum of the rating buckets IS the analyst count.
 *   2. analyst estimates — the highest numAnalystsEps of any year.
 *
 * @returns {number|null} null when coverage cannot be determined at all.
 */
export function countAnalystCoverage(sentiment, fundamentals) {
  const g = sentiment?.grades;
  if (g) {
    const total =
      (isNum(g.strongBuy) ? g.strongBuy : 0) +
      (isNum(g.buy) ? g.buy : 0) +
      (isNum(g.hold) ? g.hold : 0) +
      (isNum(g.sell) ? g.sell : 0) +
      (isNum(g.strongSell) ? g.strongSell : 0);
    if (total > 0) return total;
  }

  const est = fundamentals?.analystEstimates;
  if (Array.isArray(est) && est.length > 0) {
    const counts = est.map((e) => e?.numAnalystsEps).filter(isNum).filter((n) => n > 0);
    if (counts.length > 0) return Math.max(...counts);
  }

  return null;
}

/**
 * Assesses whether an analyst price target is trustworthy enough to drive
 * a displayed upside %, a sentiment sub-score, or verdict copy.
 *
 * @param {object} p
 * @param {object|null} p.priceTarget  - { targetConsensus, targetHigh, targetLow, targetMedian }
 * @param {object|null} p.sentiment    - full sentiment section (for grades)
 * @param {object|null} p.fundamentals - full fundamentals section (for estimates)
 * @returns {{
 *   reliable: boolean,
 *   analystCount: number|null,
 *   reason: 'ok'|'no-target'|'single-source'|'sparse-coverage'|'unknown-coverage',
 *   note: string|null
 * }}
 */
export function assessPriceTarget({ priceTarget, sentiment, fundamentals }) {
  if (!priceTarget || !isNum(priceTarget.targetConsensus)) {
    return { reliable: false, analystCount: null, reason: 'no-target', note: null };
  }

  const analystCount = countAnalystCoverage(sentiment, fundamentals);

  // The same high and low target means that one firm is probably the only source.
  const hi = priceTarget.targetHigh;
  const lo = priceTarget.targetLow;
  if (isNum(hi) && isNum(lo) && hi === lo) {
    return {
      reliable: false,
      analystCount,
      reason: 'single-source',
      note: 'מחיר היעד מגיע ממקור אחד בלבד, ולכן הוא לא נכלל בציון.',
    };
  }

  if (analystCount === null) {
    return {
      reliable: false,
      analystCount: null,
      reason: 'unknown-coverage',
      note: 'לא ידוע כמה אנליסטים עומדים מאחורי מחיר היעד, ולכן הוא לא נכלל בציון.',
    };
  }

  if (analystCount < MIN_ANALYST_COVERAGE) {
    return {
      reliable: false,
      analystCount,
      reason: 'sparse-coverage',
      note: `רק ${analystCount} אנליסטים מכסים את המניה, ולכן מחיר היעד לא נכלל בציון.`,
    };
  }

  return { reliable: true, analystCount, reason: 'ok', note: null };
}

/**
 * True when the company is losing money, by its net margin or by the net income
 * or EPS of its latest annual report.
 * A property company is never called losing on these: building write-offs push
 * its net income down (see NOT_FOR_REAL_ESTATE in fundamentalsScore.js).
 */
export function hasNegativeEarnings(fundamentals, sector = null) {
  if (sector === 'Real Estate') return false;
  const netMargin = fundamentals?.ratios?.netMargin;
  if (isNum(netMargin) && netMargin < 0) return true;

  const statements = fundamentals?.incomeStatements;
  if (Array.isArray(statements) && statements.length > 0) {
    const latest = [...statements]
      .filter((s) => s?.date)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (latest) {
      if (isNum(latest.netIncome) && latest.netIncome < 0) return true;
      if (isNum(latest.eps) && latest.eps < 0) return true;
    }
  }

  return false;
}

/**
 * Single gate for any copy asserting the company itself is sound.
 * Sentiment must never be able to override weak or negative fundamentals.
 *
 * @returns {boolean} true when "quality is solid" style wording is permitted.
 */
export function canClaimSolidQuality(fundamentalsScore, fundamentals, sector = null) {
  if (!isNum(fundamentalsScore)) return false;
  if (fundamentalsScore < WEAK_FUNDAMENTALS_THRESHOLD) return false;
  if (hasNegativeEarnings(fundamentals, sector)) return false;
  return true;
}
