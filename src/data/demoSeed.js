/**
 * The portfolio a first-time visitor sees. Quantities and dates are invented;
 * every price is taken from the demo market on that date, so the portfolio
 * value, the charts and the trade log agree with each other.
 */
import { candlesFor, isoDay } from '../market/demo/prices.js';
import { findCompany, findFund } from '../market/demo/company.js';

export const DEMO_USER = 'demo-user';

const HOLDINGS = [ // ticker, quantity, bought this many days ago, why
  ['GPXMKT', 40, 610, 'dca'],
  ['ORVANT', 32, 520, 'fundamental'],
  ['QUILIX', 45, 340, 'my_setup'],
  ['HALVEN', 38, 455, 'fundamental'],
  ['CORVAK', 60, 290, 'news'],
  ['DRAVEN', 50, 215, 'my_setup'],
  ['NIMVEX', 30, 130, 'my_setup'],
  ['PYRELA', 55, 165, 'external_tip'],
];
const TRADES = [ // ticker, quantity, opened, closed (days ago), why, exit reason, note
  ['VOLDRA', 25, 540, 440, 'external_tip', 'stop_hit', 'קניתי אחרי המלצה, בלי לבדוק לבד.'],
  ['TESSEL', 40, 540, 330, 'fundamental', 'rebalance', ''],
  ['BRIMEL', 30, 460, 390, 'external_tip', 'thesis_changed', ''],
  ['LUMTRA', 35, 410, 240, 'my_setup', 'target_hit', 'הגיעה לרמה שסימנתי מראש.'],
  ['MARVOK', 50, 380, 200, 'fundamental', 'need_cash', ''],
  ['PYRELA', 40, 320, 190, 'external_tip', 'stop_hit', ''],
  ['QUILIX', 20, 300, 150, 'my_setup', 'target_hit', ''],
  ['OKTERA', 22, 250, 95, 'fundamental', 'rebalance', ''],
  ['ZEPHIO', 45, 520, 420, 'news', 'stop_hit', ''],
  ['TESSEL', 25, 170, 25, 'my_setup', 'target_hit', ''],
];
const WATCHLIST = [['LUMTRA', 72], ['SOLVIQ', 41], ['TESSEL', 20], ['BRIMEL', 9]];

const nameOf = (ticker) => (findCompany(ticker) ?? findFund(ticker)).name;

export function makeDemoSeed(now = Date.now()) {
  const today = isoDay(now);
  const barAt = (ticker, daysAgo) => candlesFor(ticker, isoDay(now - daysAgo * 86400000)).at(-1);

  const Portfolio_Holding = HOLDINGS.map(([ticker, quantity, daysAgo, why]) => {
    const bar = barAt(ticker, daysAgo);
    return {
      user_id: DEMO_USER, ticker_symbol: ticker, company_name: nameOf(ticker), quantity,
      average_cost: bar.close, first_purchase_date: bar.date, entry_source: why,
    };
  });
  // Days ago are fixed and prices are not, so a reason that contradicts the result is dropped.
  const reasonFor = (reason, change) =>
    (reason === 'target_hit' && change <= 0) || (reason === 'stop_hit' && change >= 0) ? 'thesis_changed' : reason;
  const Trade_Log = TRADES.map(([ticker, quantity, opened, closed, why, reason, notes]) => {
    const from = barAt(ticker, opened);
    const to = barAt(ticker, closed);
    return {
      user_id: DEMO_USER, ticker_symbol: ticker, company_name: nameOf(ticker), entry_source: why,
      entry_price: from.close, exit_price: to.close, quantity,
      pnl_usd: Math.round((to.close - from.close) * quantity * 100) / 100, pnl_pct: to.close / from.close - 1,
      exit_reason: reasonFor(reason, to.close / from.close - 1), notes, opened_date: from.date, closed_date: to.date,
    };
  });
  const Watchlist_Item = WATCHLIST.map(([ticker, daysAgo]) => {
    const bar = barAt(ticker, daysAgo);
    return { user_id: DEMO_USER, ticker_symbol: ticker, company_name: nameOf(ticker), added_date: bar.date, price_when_added: bar.close };
  });
  const alert = (ticker, direction, factor) => ({
    user_id: DEMO_USER, ticker_symbol: ticker, company_name: nameOf(ticker), direction,
    target_price: Math.round(barAt(ticker, 0).close * factor * 100) / 100, status: 'active', created_on: today,
  });

  return {
    user: { id: DEMO_USER, tos_accepted: false },
    collections: {
      Portfolio_Holding, Trade_Log, Watchlist_Item,
      Price_Alert: [alert('ORVANT', 'above', 1.06), alert('QUILIX', 'below', 0.88), alert('SOLVIQ', 'above', 1.1)],
      Score_Snapshot: [],
    },
  };
}
