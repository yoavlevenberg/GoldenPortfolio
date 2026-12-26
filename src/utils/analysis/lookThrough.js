/**
 * Look-Through Exposure — the real answer to "how much NVDA do I own?"
 *
 * A portfolio that holds NVDA directly AND holds QQQ, SPY, VOO and a
 * leveraged QQQ fund is far more concentrated in NVDA than the direct line
 * suggests. Every broad-market fund carries its own slice of the same
 * mega-caps. This module dissolves each ETF into its constituents and sums
 * everything — direct lines plus fund pass-through — into one true weight
 * per underlying company.
 *
 * Leverage is handled explicitly: a 3x fund contributes 3x its market value
 * to underlying exposure, because that is the economic reality.
 *
 * Pure: the service layer fetches, and this file only does arithmetic.
 */

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * Known leverage multipliers for leveraged/inverse ETFs. Applied to the
 * fund's market value when computing pass-through exposure.
 */
export const LEVERAGE_FACTORS = {
  TQQQ: 3, SQQQ: -3, SPXL: 3, SPXS: -3, UPRO: 3, SPXU: -3,
  QLD: 2, SSO: 2, TECL: 3, SOXL: 3, SOXS: -3, FNGU: 3,
  UDOW: 3, SDOW: -3, TNA: 3, TZA: -3, LABU: 3, TMF: 3,
};

/** Tickers we treat as funds even if the holdings API is unavailable. */
const COMMON_ETFS = new Set([
  'SPY','QQQ','VOO','IVV','VTI','DIA','IWM','VUG','VTV','SCHD','SCHG',
  'XLK','XLF','XLV','XLE','XLY','XLP','XLI','XLU','XLB','XLRE','XLC',
  'VXUS','VEA','VWO','EFA','IEFA','IEMG','VGT','SMH','SOXX','ARKK',
  'TQQQ','SQQQ','SPXL','UPRO','QLD','SSO','TECL','SOXL','FNGU',
]);

export function isLikelyEtf(ticker, profileIsEtf) {
  if (profileIsEtf === true) return true;
  return COMMON_ETFS.has((ticker || '').toUpperCase());
}

/**
 * Combines direct holdings and fetched ETF constituents into true exposure.
 *
 * @param {Array<{ticker,marketValue,isEtf}>} positions - portfolio lines with USD value
 * @param {Object<string, Array<{asset,weightPercentage}>>} etfHoldings
 *        map of ETF ticker → its holdings (weightPercentage is 0–100)
 * @returns {{
 *   totalValue: number,
 *   exposures: Array<{ticker, directValue, passThroughValue, totalValue, pct, sources}>,
 *   unresolved: Array<{ticker, marketValue, reason}>,
 *   concentrationFlags: Array<{ticker, pct}>
 * }}
 */
export function computeLookThrough(positions, etfHoldings = {}) {
  const rows = Array.isArray(positions) ? positions.filter((p) => p && isNum(p.marketValue) && p.marketValue > 0) : [];
  const totalValue = rows.reduce((sum, p) => sum + p.marketValue, 0);
  const etfTickerSet = new Set(rows.filter((p) => p.isEtf).map((p) => (p.ticker || '').toUpperCase()));

  if (totalValue <= 0) {
    return { totalValue: 0, exposures: [], unresolved: [], concentrationFlags: [] };
  }

  // underlying ticker → { direct, passThrough, sources:Set }
  const acc = new Map();
  const unresolved = [];

  const bump = (ticker, field, value, source) => {
    const key = (ticker || '').toUpperCase();
    if (!key) return;
    if (!acc.has(key)) acc.set(key, { direct: 0, passThrough: 0, sources: new Set() });
    const e = acc.get(key);
    e[field] += value;
    if (source) e.sources.add(source);
  };

  for (const pos of rows) {
    const ticker = (pos.ticker || '').toUpperCase();
    const holdings = etfHoldings[ticker];

    if (pos.isEtf && Array.isArray(holdings) && holdings.length > 0) {
      // Leverage scales the economic exposure the fund transmits.
      const lev = LEVERAGE_FACTORS[ticker] ?? 1;
      const effectiveValue = pos.marketValue * lev;
      let mapped = 0;
      for (const h of holdings) {
        const w = isNum(h.weightPercentage) ? h.weightPercentage / 100 : null;
        if (w == null || !h.asset) continue;
        bump(h.asset, 'passThrough', effectiveValue * w, ticker);
        mapped += w;
      }
      // Weights rarely sum to exactly 1 (cash, rounding); the remainder
      // stays attributed to the fund itself so nothing is silently dropped.
      if (mapped < 0.999) {
        bump(ticker, 'passThrough', effectiveValue * (1 - mapped), ticker);
      }
    } else if (pos.isEtf) {
      // Fund we could not decompose — keep it visible, don't fold it in.
      bump(ticker, 'direct', pos.marketValue, null);
      unresolved.push({ ticker, marketValue: pos.marketValue, reason: 'holdings-unavailable' });
    } else {
      bump(ticker, 'direct', pos.marketValue, null);
    }
  }

  const exposures = [];
  for (const [ticker, e] of acc.entries()) {
    const total = e.direct + e.passThrough;
    if (total <= 0) continue;
    exposures.push({
      ticker,
      directValue: e.direct,
      passThroughValue: e.passThrough,
      totalValue: total,
      pct: total / totalValue,
      sources: Array.from(e.sources),
    });
  }
  exposures.sort((a, b) => b.totalValue - a.totalValue);

  // Single-name concentration above 15% is worth flagging — but only for
  // genuine underlying companies, not for a fund's own undecomposed residual.
  // A fund showing up as its own concentration is noise, not hidden risk.
  //
  // The test is whether the pass-through came from the fund ITSELF, not merely
  // whether the ticker happens to be a fund you hold. Excluding every held ETF
  // outright would also hide a real case: a fund you own that ALSO sits inside
  // another fund you own (source ≠ itself) accumulates genuine stacked
  // exposure, which is exactly the hidden risk this flag exists to surface.
  const isOwnResidualOnly = (x) =>
    etfTickerSet.has(x.ticker) &&
    x.sources.length > 0 &&
    x.sources.every((s) => s === x.ticker);

  const concentrationFlags = exposures
    .filter((x) => x.pct > 0.15 && x.passThroughValue > 0 && !isOwnResidualOnly(x))
    .map((x) => ({ ticker: x.ticker, pct: x.pct }));

  return { totalValue, exposures, unresolved, concentrationFlags };
}
