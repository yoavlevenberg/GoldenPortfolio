/**
 * Sentiment Score — computes a 0-100 score from analyst grades consensus,
 * price-target upside, recommendation-trend direction, grade-change momentum,
 * insider open-market activity and news headlines.
 *
 * - Each metric maps to a 0-100 sub-score by linear interpolation between
 *   brackets, with no cliff edges; see ./interp.js.
 * - A null input is skipped (null = missing, never zero).
 * - Final score = weighted mean of the available sub-scores, rounded.
 *   Fewer than MIN_METRICS available → null.
 *
 * News is read with a small word list, and newer headlines count more. The
 * brackets, the weights and the word list are judgement, not a proven result.
 *
 * Pure: no fetch, no Date.now, no Math.random, no mutation.
 */

import { interp } from './interp.js';
import { assessPriceTarget } from '../analysis/coverageQuality.js';

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Analyst grades: fraction of (strongBuy+buy) out of all ratings. */
function scoreGrades(grades) {
  if (!grades) return null;
  const sb = isNum(grades.strongBuy) ? grades.strongBuy : 0;
  const b = isNum(grades.buy) ? grades.buy : 0;
  const h = isNum(grades.hold) ? grades.hold : 0;
  const s = isNum(grades.sell) ? grades.sell : 0;
  const ss = isNum(grades.strongSell) ? grades.strongSell : 0;
  const total = sb + b + h + s + ss;
  if (total === 0) return null;

  const buyRatio = (sb + b) / total;
  return interp(buyRatio, [[0, 15], [0.25, 30], [0.4, 42], [0.55, 55], [0.75, 75], [0.9, 88], [1, 90]]);
}

/**
 * Price-target upside: (targetConsensus - price) / price.
 *
 * Scored ONLY when the target reflects genuine analyst consensus. A target
 * published by one or two firms is not a consensus, and letting it through
 * here would let a stale or single-source figure lift the whole sentiment
 * score. Unreliable coverage → null (missing), never zero.
 */
function scoreTargetUpside(priceTarget, currentPrice, targetQuality) {
  if (!priceTarget || !isNum(priceTarget.targetConsensus)) return null;
  if (!isNum(currentPrice) || currentPrice <= 0) return null;
  if (targetQuality && !targetQuality.reliable) return null;

  const upside = (priceTarget.targetConsensus - currentPrice) / currentPrice;
  return interp(upside, [[-1, 12], [-0.15, 27], [0, 42], [0.1, 55], [0.2, 68], [0.35, 85], [5, 85]]);
}

/**
 * Recommendation-trend direction: is the buy ratio improving over the
 * last months? (Periods arrive newest first.)
 */
function scoreTrendDirection(recommendations) {
  if (!Array.isArray(recommendations) || recommendations.length < 2) return null;

  const ratio = (r) => {
    const sb = isNum(r?.strongBuy) ? r.strongBuy : 0;
    const b = isNum(r?.buy) ? r.buy : 0;
    const h = isNum(r?.hold) ? r.hold : 0;
    const s = isNum(r?.sell) ? r.sell : 0;
    const ss = isNum(r?.strongSell) ? r.strongSell : 0;
    const total = sb + b + h + s + ss;
    return total > 0 ? (sb + b) / total : null;
  };

  const newest = ratio(recommendations[0]);
  const oldest = ratio(recommendations[recommendations.length - 1]);
  if (newest === null || oldest === null) return null;

  const delta = newest - oldest;
  return interp(delta, [[-0.3, 20], [0, 50], [0.3, 80]]);
}

/**
 * Analyst grade-change momentum — PROPORTION-AWARE.
 * 1 downgrade among 11 maintains is near-neutral, not bearish; the ratio
 * accounts for how loud the directional signal is vs. the whole chorus.
 */
function scoreGradeChanges(gradeChanges) {
  if (!gradeChanges) return null;
  const up = isNum(gradeChanges.upgrades) ? gradeChanges.upgrades : 0;
  const down = isNum(gradeChanges.downgrades) ? gradeChanges.downgrades : 0;
  const maintains = isNum(gradeChanges.maintains) ? gradeChanges.maintains : 0;
  if (up + down === 0) return null; // only maintains — no directional signal

  const total = up + down + maintains;
  const ratio = (up - down) / total;

  return interp(ratio, [[-1, 20], [0, 50], [1, 85]]);
}

/**
 * Insider open-market activity — ASYMMETRIC by design. A purchase usually says
 * the insider expects the price to rise; a sale can be for diversification,
 * taxes or cash. So heavy buying scores high, and heavy selling costs only a
 * little. Source: README.md.
 */
function scoreInsider(insider) {
  if (!insider) return null;
  const { buyShares = 0, sellShares = 0, buyCount = 0, sellCount = 0 } = insider;
  if (buyCount + sellCount === 0) return null; // no open-market signal

  const total = buyShares + sellShares;
  if (total === 0) return null;
  const buyRatio = buyShares / total;

  return interp(buyRatio, [[0, 45], [0.3, 52], [0.5, 64], [0.7, 78], [1, 85]]);
}

/**
 * Bullish and bearish headline words. A rough aid next to analyst consensus, not
 * language understanding. Words as general as "up" and "down" are left out.
 *
 * Whole words only, see lexiconPolarity(): inside other words `cut` would match
 * "haircuts", `record` "recorded" and `win` "winter".
 */
const NEWS_LEXICON = {
  bullish: [
    'beat', 'beats', 'beaten', 'surge', 'surges', 'soar', 'soars', 'jump', 'jumps',
    'rally', 'rallies', 'record', 'upgrade', 'upgrades', 'raised', 'raises',
    'boost', 'boosts', 'win', 'wins', 'partnership', 'approve', 'approval',
    'approved', 'launch', 'launches', 'growth', 'profit', 'profitable', 'dividend',
    'buyback', 'expand', 'expansion', 'bullish', 'outperform', 'robust',
    'breakthrough', 'innovation',
    'עקפה', 'זינקה', 'זינוק', 'שיא', 'גדלו', 'צמיחה', 'העלו', 'אושר',
  ],
  bearish: [
    'miss', 'misses', 'missed', 'plunge', 'plunges', 'crash', 'crashes', 'drop',
    'drops', 'fall', 'falls', 'slump', 'downgrade', 'downgrades', 'cut', 'cuts',
    'lowered', 'lowers', 'loss', 'losses', 'lawsuit', 'sued', 'probe',
    'investigation', 'fraud', 'recall', 'bankrupt', 'layoff', 'layoffs',
    'bearish', 'underperform', 'weakness', 'warns', 'warning', 'delay', 'delist',
    'plummet', 'tumble',
    'פספסה', 'צנחה', 'צניחה', 'ירדו', 'הפסד', 'תביעה', 'חקירה', 'פיטורים', 'הורידו', 'אזהרה',
  ],
};

/** Whole-word lookup sets, built once. */
const BULLISH_WORDS = new Set(NEWS_LEXICON.bullish);
const BEARISH_WORDS = new Set(NEWS_LEXICON.bearish);

/**
 * Negators that INVERT a nearby lexicon hit. "Fails to beat estimates" is
 * bearish news containing the bullish word `beat`. Kept small, and with no word
 * that is also in the lexicon.
 */
const NEGATORS = new Set([
  'no', 'not', 'never', 'without', 'fails', 'fail', 'failed', 'failing',
  'denies', 'denied', 'deny', 'lacks', 'lack', 'unlikely', 'unable',
  'scraps', 'scrapped',
]);

/** How many preceding words can negate a hit ("fails to beat" = 2 back). */
const NEGATION_WINDOW = 3;

/** Lowercased word tokens; punctuation and digits dropped. */
function tokenizeHeadline(text) {
  return text.toLowerCase().match(/[a-z]+|[\u05d0-\u05ea]+/g) || [];
}

/**
 * Whole-word polarity of a single token, with a simple plural fallback so
 * "approvals" still matches `approval` without matching inside words.
 */
function lexiconPolarity(token) {
  if (BULLISH_WORDS.has(token)) return 'bullish';
  if (BEARISH_WORDS.has(token)) return 'bearish';
  if (token.length > 3 && token.endsWith('s')) {
    const singular = token.slice(0, -1);
    if (BULLISH_WORDS.has(singular)) return 'bullish';
    if (BEARISH_WORDS.has(singular)) return 'bearish';
  }
  return null;
}

/**
 * Orders articles newest-first by their own `datetime` (epoch seconds), because
 * the weight of a headline depends on its place and the order of a feed is not
 * guaranteed.
 *
 * If any timestamp is missing the given order stays, and ties keep their order,
 * so the result is deterministic.
 */
function orderNewsByRecency(news) {
  const n = news.length;
  if (n < 2) return news;
  if (!news.every((item) => isNum(item?.datetime))) return news;
  return news
    .map((item, i) => ({ item, i }))
    .sort((a, b) => (b.item.datetime - a.item.datetime) || (a.i - b.i))
    .map((x) => x.item);
}

/**
 * News sentiment: whole-word lexicon hits, newer headlines weighing more.
 *
 * The weight goes by rank (newest = 1, oldest = 1/N), not by age. Returns 0-100
 * from the bullish share of the weighted hits, or null when no headline has one
 * (no signal, never zero).
 *
 * Timestamps are only compared to each other, never to the current time.
 */
function scoreNews(news) {
  if (!Array.isArray(news) || news.length === 0) return null;
  const ordered = orderNewsByRecency(news);
  const N = ordered.length;
  let bull = 0;
  let bear = 0;
  for (let i = 0; i < N; i++) {
    const item = ordered[i];
    const tokens = tokenizeHeadline(`${item?.headline || ''} ${item?.summary || ''}`);
    if (tokens.length === 0) continue;
    const recency = (N - i) / N;
    let b = 0;
    let s = 0;
    for (let t = 0; t < tokens.length; t++) {
      const polarity = lexiconPolarity(tokens[t]);
      if (!polarity) continue;
      let negated = false;
      for (let k = Math.max(0, t - NEGATION_WINDOW); k < t; k++) {
        if (NEGATORS.has(tokens[k])) { negated = true; break; }
      }
      const effective = negated
        ? (polarity === 'bullish' ? 'bearish' : 'bullish')
        : polarity;
      if (effective === 'bullish') b++;
      else s++;
    }
    bull += b * recency;
    bear += s * recency;
  }
  const total = bull + bear;
  if (total === 0) return null;
  const bullRatio = bull / total;
  return interp(bullRatio, [[0, 28], [0.35, 45], [0.5, 55], [0.65, 70], [1, 92]]);
}

/**
 * Minimum available metrics for a sentiment score to be meaningful.
 * One metric alone, such as the trend direction, says too little.
 */
const MIN_METRICS = 2;

/**
 * Judgement. Analyst grades weigh the most. The trend direction, a difference
 * between monthly snapshots, weighs the least.
 */
const WEIGHTS = Object.freeze({
  grades: 1.1,
  targetUpside: 0.9,
  trendDirection: 0.6,
  gradeChanges: 0.8,
  insider: 0.7,
  news: 0.9,
});

/**
 * Computes a sentiment score (0-100).
 *
 * @param {object} sentiment - { grades, priceTarget, analystRecommendations, gradeChanges, insider, news }
 * @param {number | null} currentPrice
 * @param {object | null} fundamentals - fundamentals section, used to verify analyst coverage
 * @returns {{ score: number | null, breakdown: object, targetQuality: object }}
 */
export function computeSentimentScore(sentiment, currentPrice, fundamentals = null) {
  const s = sentiment || {};

  const targetQuality = assessPriceTarget({
    priceTarget: s.priceTarget ?? null,
    sentiment: s,
    fundamentals,
  });

  // Without a grades consensus, the newest recommendation period is used. It has
  // the same shape, so a missing field does not hide what analysts said.
  const gradesFromFmp = scoreGrades(s.grades);
  const gradesFromRecs = gradesFromFmp === null && Array.isArray(s.analystRecommendations)
    ? scoreGrades(s.analystRecommendations[0])
    : null;

  const breakdown = {
    grades: gradesFromFmp ?? gradesFromRecs,
    targetUpside: scoreTargetUpside(s.priceTarget, currentPrice, targetQuality),
    trendDirection: scoreTrendDirection(s.analystRecommendations),
    gradeChanges: scoreGradeChanges(s.gradeChanges),
    insider: scoreInsider(s.insider),
    news: scoreNews(s.news),
  };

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
    return { score: null, breakdown, targetQuality };
  }

  return { score: Math.round(weightedSum / weightTotal), breakdown, targetQuality };
}