/**
 * The only door to market data. Screens never call a provider directly, so
 * every price on every screen comes from the same place.
 *
 * Demo or real is decided once, when the page loads. Switching reloads the
 * page, so invented and real numbers can never meet on one screen.
 */
import { getMode } from '../settings.js';
import { demoMarket } from './demo/index.js';
import { liveMarket } from './live/index.js';

export const market = getMode() === 'live' ? liveMarket : demoMarket;

/** Quotes for many tickers at once: { TICKER: quote | null }. One failure does not hide the rest. */
export async function getQuotes(tickers) {
  const unique = [...new Set(tickers.filter(Boolean))];
  const rows = await Promise.all(unique.map(async (t) => [t, await market.getQuote(t).catch(() => null)]));
  return Object.fromEntries(rows);
}
