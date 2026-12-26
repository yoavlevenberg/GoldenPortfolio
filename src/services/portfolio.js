/** Loads what the portfolio screens need. */
import { USER_ID, db } from '../data/index.js';
import { getQuotes, market } from '../market/index.js';
import { analyzePortfolio } from '../utils/analysis/portfolioAnalysis.js';
import { findSplits } from '../utils/analysis/portfolioLots.js';
import { computePerformance, computeTodayChange } from '../utils/analysis/portfolioPerformance.js';
import { computeConcentration, computePortfolioBeta, computePortfolioCorrelation, computePortfolioVolatility } from '../utils/analysis/portfolioRisk.js';
import { computeLookThrough } from '../utils/analysis/lookThrough.js';
import { computeBeta } from '../utils/technical/riskMetrics.js';

const mapOf = async (tickers, get) =>
  Object.fromEntries(await Promise.all(tickers.map(async (t) => [t, await get(t).catch(() => null)])));

/** Holdings with prices, weights and sectors. No price history, so it is quick on a limited plan. */
export async function loadHoldings() {
  const holdings = await db.entities.Portfolio_Holding.filter({ user_id: USER_ID });
  const held = [...new Set(holdings.map((h) => h.ticker_symbol))];
  const [quotes, profiles] = await Promise.all([getQuotes(held), mapOf(held, (t) => market.getProfile(t))]);
  return { holdings, quotes, ...analyzePortfolio(holdings, quotes, profiles) };
}

function assemble({ base, trades, histories, marketCandles, etfHoldings, pending, early = false }) {
  const { holdings, quotes, ...summary } = base;
  const positions = summary.rows.filter((r) => r.value !== null).map((r) => ({
    ticker: r.ticker, value: r.value, marketValue: r.value, isEtf: r.isEtf, candles: histories[r.ticker],
    beta: computeBeta(histories[r.ticker], marketCandles)?.beta ?? null,
  }));
  // Half the histories would give a confident number about half the portfolio.
  const complete = pending.length === 0;
  return {
    holdings, trades, histories, marketCandles, pending, ...summary,
    today: computeTodayChange(holdings, quotes),
    // Saved prices may be from before a split, next to a purchase from after it.
    splits: early ? [] : findSplits(holdings, histories),
    asOf: Object.values(quotes).find(Boolean)?.asOf ?? null,
    performance: complete ? computePerformance({ holdings, trades, histories, benchmarkCandles: marketCandles }) : null,
    risk: {
      concentration: computeConcentration(positions),
      beta: complete ? computePortfolioBeta(positions)?.beta ?? null : null,
      correlation: complete ? computePortfolioCorrelation(positions) : null,
      volatility: complete ? computePortfolioVolatility(positions) : null,
      withoutHistory: positions.filter((p) => !p.candles?.length).map((p) => p.ticker),
      lookThrough: computeLookThrough(positions, etfHoldings),
    },
  };
}

/** @param {(data:object)=>void} [emit] receives an early version while price history is still on its way */
export async function loadPortfolio(emit) {
  const trades = await db.entities.Trade_Log.filter({ user_id: USER_ID }, '-closed_date');
  const holdingRows = await db.entities.Portfolio_Holding.filter({ user_id: USER_ID });
  const all = [...new Set([...holdingRows, ...trades].map((x) => x.ticker_symbol))];
  const index = market.market.ticker;

  if (emit && market.getSavedHistory && all.length > 0) {
    const [base, saved] = await Promise.all([loadHoldings(), mapOf([...new Set([...all, index])], (t) => market.getSavedHistory(t))]);
    const pending = [...all, index].filter((t) => !saved[t]);
    emit(assemble({ base, trades, histories: saved, marketCandles: saved[index], etfHoldings: {}, pending, early: true }));
  }

  const [histories, marketCandles, base] = await Promise.all([
    mapOf(all, (t) => market.getPriceHistory(t)), all.length ? market.getPriceHistory(index).catch(() => null) : null, loadHoldings(),
  ]);
  const funds = base.rows.filter((r) => r.isEtf).map((r) => r.ticker);
  return assemble({ base, trades, histories, marketCandles, etfHoldings: await mapOf(funds, (t) => market.getEtfHoldings(t)), pending: [] });
}
