/** Fetches inputs and hands them to the pure engine. Screens call this, never the engine directly. */
import { USER_ID, db } from '../data/index.js';
import { market } from '../market/index.js';
import { gapOf } from '../market/gaps.js';
import { analyzeStock, deriveIndicators } from '../utils/scoring/analyzeStock.js';
import { computeTechnicalScore } from '../utils/scoring/technicalScore.js';
import { computeMarketRegime, computeSectorRegime } from '../utils/analysis/marketRegime.js';
import { describeCandidate, rankOpportunities } from '../utils/analysis/opportunityScanner.js';

export class UnknownTickerError extends Error {
  constructor(ticker) {
    super(`לא נמצאה מניה בשם ${ticker}`);
    this.name = 'UnknownTickerError';
  }
}

const TEMPORARY = ['quota', 'offline', 'other', 'badKey', 'split', 'stale'];
/**
 * Something is missing now and may arrive on another try. The market and the
 * sector move every score, so there any failure counts except having no key.
 */
export const hasTemporaryGap = (r) => Boolean(r?.missing?.some((m) => TEMPORARY.includes(m.kind) || (m.context && m.kind !== 'noKey')));

const cache = new Map();
/**
 * Keeps the promise, so two screens asking at once share one computation.
 * A failure is not kept, and neither is a real-data result with a gap that may
 * close soon. Real prices are computed again after a few minutes.
 */
function once(key, make) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (market.freshFor ?? Infinity)) return hit.promise;
  const promise = make();
  cache.set(key, { at: Date.now(), promise });
  promise.then(
    (r) => { if (hasTemporaryGap(r)) cache.delete(key); },
    () => cache.delete(key),
  );
  return promise;
}

/** The mood of the market is an extra. Without it the analysis of a stock still stands, but it says so. */
const optional = (promise, missing, part, label) => promise.catch((e) => {
  missing.push({ ...gapOf(part, label, e), context: true });
  return null;
});

/** Old market or sector prices are used, and reported. */
async function noteStale(which, missing, part, label) {
  const gap = await market.getHistoryGap?.(which);
  if (gap) missing.push({ part, label, ...gap, context: true });
}

export function getMarketContext(asOf) {
  return once(`market:${asOf ?? 'now'}`, async () => {
    const options = asOf ? { asOf } : undefined;
    const missing = [];
    const index = async (part, { ticker, short }) => {
      const label = `מצב השוק לפי ${short}`;
      const candles = await optional(market.getPriceHistory(ticker, options), missing, part, label);
      if (!candles && !missing.some((m) => m.part === part)) missing.push({ part, label, kind: 'empty', reason: 'הספק לא החזיר נתונים', context: true });
      if (candles) await noteStale({ ticker }, missing, part, label);
      return candles;
    };
    const [marketCandles, techCandles, sectorPE] = await Promise.all([
      index('market', market.market), index('tech', market.tech), market.getSectorPE().catch(() => null),
    ]);
    return { marketCandles, sectorPE, regime: computeMarketRegime(marketCandles, techCandles), missing };
  });
}

/** @param {(result:object)=>void} [emit] receives an early version (`pending: true`) while the price history waits */
export async function runAnalysis(ticker, { asOf, paths, emit } = {}) {
  const symbol = ticker.trim().toUpperCase();
  let done = false;
  const full = analyze(symbol, { asOf, paths }).finally(() => { done = true; });
  if (emit) {
    market.getQuickInputs?.(symbol).then((inputs) => {
      if (inputs && !done) emit({ ...analyzeStock(inputs, contextOf(symbol, inputs, {})), pending: true });
    }).catch(() => {}); // the full run reports the error
  }
  return full;
}

const contextOf = (ticker, inputs, extra) => ({
  ticker, asOf: inputs.quote.asOf, riskFree: market.riskFree.annual, longRate: market.longRate.annual, ...extra,
});

function analyze(symbol, { asOf, paths }) {
  return once(`stock:${symbol}:${asOf ?? 'now'}:${paths ?? ''}`, async () => {
    const options = asOf ? { asOf } : undefined;
    const context = getMarketContext(asOf);
    const inputs = await market.getAnalysisInputs(symbol, options);
    if (!inputs) throw new UnknownTickerError(symbol);
    const ctx = await context;
    const sector = inputs.profile?.sector;
    const missing = [...(inputs.missing ?? []), ...ctx.missing];
    const sectorCandles = sector ? await optional(market.getSectorHistory(sector, options), missing, 'sector', 'מצב הענף') : null;
    if (sectorCandles) await noteStale({ sector }, missing, 'sector', 'מצב הענף');
    return analyzeStock({ ...inputs, missing }, contextOf(symbol, inputs, {
      regime: ctx.regime,
      sectorRegime: computeSectorRegime(sectorCandles, ctx.marketCandles),
      marketCandles: ctx.marketCandles,
      sectorPE: ctx.sectorPE?.[sector],
      paths,
    }));
  });
}

/** The demo scans its whole market. With real data only the person's own stocks: scanning thousands would take days on a free plan. */
async function stocksToScan() {
  if (market.isDemo) return market.listAssets().filter((a) => !a.isEtf);
  const [held, watched] = await Promise.all([
    db.entities.Portfolio_Holding.filter({ user_id: USER_ID }), db.entities.Watchlist_Item.filter({ user_id: USER_ID }),
  ]);
  return [...new Map([...watched, ...held].map((x) => [x.ticker_symbol, { symbol: x.ticker_symbol, description: x.company_name }])).values()];
}

/** Ranks stocks by revenue growth and price trend. `missing` names the stocks that are absent or ranked on partial data. */
export async function scanOpportunities() {
  const stocks = await stocksToScan();
  return once(`scan:${stocks.map((s) => s.symbol).sort()}`, async () => {
    const missing = [];
    const rows = await Promise.all(stocks.map(async (a) => {
      const gap = (m) => { missing.push({ ...m, part: `${a.symbol}:${m.part}`, ticker: a.symbol }); return null; };
      let inputs;
      try { inputs = await market.getScanInputs(a.symbol); } catch (e) { return gap(gapOf('stock', 'המניה לא בדירוג', e)); }
      if (!inputs) return gap({ part: 'stock', label: 'המניה לא בדירוג', kind: 'empty', reason: 'לא נמצא לה מחיר' });
      if (inputs.profile?.isEtf) return null;
      inputs.missing?.forEach(gap);
      const indicators = deriveIndicators(inputs.candles, inputs.quote.currentPrice);
      const [latest, before] = [...(inputs.incomeStatements ?? [])].sort((x, y) => y.date.localeCompare(x.date));
      return {
        ticker: a.symbol, name: a.description, sector: inputs.profile?.sector ?? null, industry: inputs.profile?.industry ?? null,
        price: inputs.quote.currentPrice, dailyChangePct: (inputs.quote.dailyChangePct ?? NaN) / 100,
        candles: inputs.candles, position52w: indicators?.position52w ?? null,
        technicalScore: computeTechnicalScore(indicators).score,
        revenueGrowth: latest && before?.revenue > 0 ? latest.revenue / before.revenue - 1 : null,
      };
    }));
    return { rows: rankOpportunities(rows.filter(Boolean)).map((r) => ({ ...r, reasons: describeCandidate(r) })), missing };
  });
}
