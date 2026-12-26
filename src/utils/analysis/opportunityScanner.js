/**
 * Opportunity Scanner — ranks stocks by two signals only: yearly revenue growth
 * and the technical score.
 *
 * Narrow on purpose: a rank from two signals is easy to explain, and it does
 * not look like more knowledge than there is. A high place is a reason to look,
 * not a reason to buy. Both inputs also need little data, which matters on a
 * limited plan.
 *
 * The choice of signals and their weights come from a test in an earlier version
 * of the project. It cannot be reproduced here, so treat them as judgement.
 *
 * Pure: no fetch, no Date.now, no mutation.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Judgement: growth counts more than the price trend. */
export const SIGNAL_WEIGHTS = Object.freeze({
  revenueGrowth: 0.64,
  technical: 0.36,
});

/** Yearly revenue growth (fraction) as a 0-100 score. More growth is better; the brackets are judgement. */
export function scoreRevenueGrowth(growth) {
  if (!isNum(growth)) return null;
  if (growth <= -0.20) return 15;
  if (growth <= -0.05) return 30;
  if (growth <= 0.03) return 45;
  if (growth <= 0.10) return 58;
  if (growth <= 0.20) return 72;
  if (growth <= 0.35) return 85;
  return 92;
}

/**
 * Blends the two signals into one 0-100 rank score. A missing one is left out
 * and the other takes the full weight, so a data gap is not a penalty.
 *
 * @returns {{score:number, basis:string, hasBoth:boolean}|null}
 */
export function blendSignals({ technicalScore, revenueGrowthScore }) {
  const parts = [];
  if (isNum(technicalScore)) parts.push([technicalScore, SIGNAL_WEIGHTS.technical, 'technical']);
  if (isNum(revenueGrowthScore)) parts.push([revenueGrowthScore, SIGNAL_WEIGHTS.revenueGrowth, 'growth']);
  if (parts.length === 0) return null;

  const wsum = parts.reduce((a, [, w]) => a + w, 0);
  const score = Math.round(parts.reduce((a, [v, w]) => a + v * w, 0) / wsum);
  const hasBoth = parts.length === 2;
  const basis = hasBoth ? 'צמיחה ומגמה' : parts[0][2] === 'growth' ? 'צמיחה בלבד' : 'מגמה בלבד';

  return { score, basis, hasBoth };
}

/**
 * Ranks scanned candidates. `basis` says which signals the rank rests on.
 *
 * @param {Array} candidates - { ticker, technicalScore, revenueGrowth, ... }
 * @returns {Array} the same rows, best first, with { revenueGrowthScore, rankScore, basis }
 */
export function rankOpportunities(candidates) {
  if (!Array.isArray(candidates)) return [];

  return candidates
    .map((c) => {
      const revenueGrowthScore = scoreRevenueGrowth(c.revenueGrowth);
      const blend = blendSignals({
        technicalScore: c.technicalScore,
        revenueGrowthScore,
      });
      if (!blend) return null;
      return {
        ...c,
        revenueGrowthScore,
        rankScore: blend.score,
        basis: blend.basis,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.rankScore - a.rankScore);
}

/**
 * Adds what the ranking cannot know: how each stock fits THIS portfolio.
 *
 * A top-ranked name can still be a poor idea for THIS portfolio: if it is
 * already a large holding, buying more concentrates rather than diversifies;
 * and a candidate that moves in lockstep with what you already own adds
 * exposure without adding diversification. It is a note next to the score and
 * does not change it — the user decides whether it should matter.
 *
 * @param {Array} ranked - output of rankOpportunities (rows may carry .candles)
 * @param {Array} holdings - [{ ticker, value, candles }]
 * @param {(a,b)=>number|null} correlationFn - pairwise correlation of two candle series
 * @returns {Array} same rows plus { owned, ownedWeight, maxCorr, corrWith, portfolioNote }
 */
export function annotateForPortfolio(ranked, holdings, correlationFn) {
  if (!Array.isArray(ranked)) return [];
  const held = (holdings || []).filter((h) => h && h.ticker);
  if (held.length === 0) return ranked.map((r) => ({ ...r, owned: false }));

  const totalValue = held.reduce((a, h) => a + (isNum(h.value) ? h.value : 0), 0);
  const byTicker = new Map(held.map((h) => [String(h.ticker).toUpperCase(), h]));

  return ranked.map((row) => {
    const sym = String(row.ticker).toUpperCase();
    const holding = byTicker.get(sym);
    const owned = !!holding;
    const ownedWeight = owned && totalValue > 0 && isNum(holding.value)
      ? holding.value / totalValue
      : null;

    // Highest correlation against any current holding (excluding itself).
    let maxCorr = null;
    let corrWith = null;
    if (typeof correlationFn === 'function' && Array.isArray(row.candles)) {
      for (const h of held) {
        if (String(h.ticker).toUpperCase() === sym) continue;
        if (!Array.isArray(h.candles) || h.candles.length < 60) continue;
        const c = correlationFn(row.candles, h.candles);
        if (isNum(c) && (maxCorr === null || c > maxCorr)) {
          maxCorr = c;
          corrWith = h.ticker;
        }
      }
    }

    let portfolioNote = null;
    if (owned && isNum(ownedWeight) && ownedWeight >= 0.25) {
      portfolioNote = `כבר ${Math.round(ownedWeight * 100)}% מהתיק — הוספה מגדילה ריכוזיות`;
    } else if (owned) {
      portfolioNote = isNum(ownedWeight)
        ? `כבר בתיק (${Math.round(ownedWeight * 100)}%)`
        : 'כבר בתיק';
    } else if (isNum(maxCorr) && maxCorr >= 0.75) {
      portfolioNote = `נע כמעט בזהה עם ${corrWith} (${maxCorr.toFixed(2)}) — לא מוסיף פיזור`;
    } else if (isNum(maxCorr) && maxCorr <= 0.35) {
      portfolioNote = `מתאם נמוך עם התיק (${maxCorr.toFixed(2)}) — מוסיף פיזור`;
    }

    return { ...row, owned, ownedWeight, maxCorr, corrWith, portfolioNote };
  });
}

/** Short Hebrew reasons, in the order they weigh. */
export function describeCandidate(c) {
  const bits = [];
  if (isNum(c?.revenueGrowth)) {
    const g = Math.round(c.revenueGrowth * 100);
    bits.push(g >= 0 ? `ההכנסות גדלו ב-${g}%` : `ההכנסות ירדו ב-${-g}%`);
  }
  if (isNum(c?.technicalScore)) {
    bits.push(c.technicalScore >= 70 ? 'מגמת מחיר חזקה' : c.technicalScore >= 55 ? 'מגמת מחיר חיובית' : c.technicalScore >= 40 ? 'מגמה מעורבת' : 'מגמת מחיר חלשה');
  }
  if (c?.position52w >= 0.85) bits.push('קרוב לשיא שנתי');
  else if (isNum(c?.position52w) && c.position52w <= 0.2) bits.push('קרוב לשפל שנתי');
  return bits;
}
