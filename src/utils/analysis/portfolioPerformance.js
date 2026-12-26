/**
 * How the portfolio did, measured so that it can be compared with an index.
 *
 * Time-weighted return: each day's return is measured on what was held the day
 * before, and the days are chained. Money added or taken out changes the size
 * of the portfolio but not its return, so buying more never looks like profit.
 */
import { lotsOf, tradeLots } from './portfolioLots.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Every purchase ever made: the lots still held plus the lots that trades closed. */
export function positionLots(holdings, trades) {
  return [
    ...(holdings ?? []).flatMap((h) => lotsOf(h).map((l) => ({
      ticker: h.ticker_symbol, quantity: l.quantity, cost: l.price, from: l.date, to: null, exit: null,
    }))),
    ...(trades ?? []).flatMap((t) => tradeLots(t).map((l) => ({
      ticker: t.ticker_symbol, quantity: l.quantity, cost: l.price, from: l.date, to: t.closed_date, exit: t.exit_price,
    }))),
  ].filter((l) => l.from && isNum(l.quantity) && l.quantity > 0);
}

/**
 * @param {Object<string, Array>} histories ticker → candles, oldest first
 * @returns {null | {series, twr, benchmark, excess, from, missing}}
 */
export function computePerformance({ holdings, trades, histories, benchmarkCandles, from = null }) {
  const lots = positionLots(holdings, trades);
  const missing = [...new Set(lots.map((l) => l.ticker))].filter((t) => !histories[t]?.length);
  const known = lots.filter((l) => !missing.includes(l.ticker));
  if (known.length === 0 || !benchmarkCandles?.length) return null;

  const first = known.reduce((m, l) => (l.from < m ? l.from : m), known[0].from);
  const begin = from && from > first ? from : first;
  const days = benchmarkCandles.filter((c) => c.date >= begin);
  if (days.length === 0) return null;

  const price = {};
  for (const t of new Set(known.map((l) => l.ticker))) {
    const map = new Map(histories[t].map((c) => [c.date, c.close]));
    // A stock that did not trade on an index day keeps its last price.
    let last = histories[t].findLast((c) => c.date <= days[0].date)?.close ?? null;
    price[t] = days.map((d) => (last = map.get(d.date) ?? last));
  }

  let growth = 1;
  const series = days.map((day, i) => {
    let before = 0, after = 0, value = 0, cost = 0;
    for (const l of known) {
      const now = price[l.ticker][i];
      const prev = i > 0 ? price[l.ticker][i - 1] : null;
      const heldYesterday = i > 0 && l.from <= days[i - 1].date && (l.to === null || l.to > days[i - 1].date);
      if (heldYesterday && isNum(prev) && isNum(now)) {
        before += l.quantity * prev;
        after += l.quantity * (l.to !== null && l.to <= day.date && isNum(l.exit) ? l.exit : now);
      }
      if (l.from <= day.date && (l.to === null || l.to > day.date) && isNum(now)) {
        value += l.quantity * now;
        cost += l.quantity * l.cost;
      }
    }
    if (before > 0) growth *= after / before;
    return { date: day.date, value, cost, portfolio: growth - 1, benchmark: day.close / days[0].close - 1 };
  });

  const end = series.at(-1);
  return { series, twr: end.portfolio, benchmark: end.benchmark, excess: end.portfolio - end.benchmark, from: series[0].date, missing };
}

/** Today's change in money and percent, over holdings that have a daily change. */
export function computeTodayChange(holdings, quotes) {
  let change = 0, base = 0, covered = 0;
  for (const h of holdings ?? []) {
    const q = quotes[h.ticker_symbol];
    if (!isNum(q?.currentPrice)) continue;
    // Bought on the quote's own day: only the move since the purchase is ours.
    const lots = lotsOf(h).map((l) => ({ quantity: l.quantity, start: l.date >= q.asOf ? l.price : q.previousClose }));
    if (lots.some((l) => !isNum(l.start) || l.start <= 0)) continue;
    for (const l of lots) {
      change += l.quantity * (q.currentPrice - l.start);
      base += l.quantity * l.start;
    }
    covered++;
  }
  return { change: covered ? change : null, pct: base > 0 ? change / base : null, covered };
}

/** Price against the last close at least `days` calendar days ago. */
export function changeSince(candles, price, days) {
  if (!candles?.length || !isNum(price)) return null;
  const target = new Date(Date.parse(`${candles.at(-1).date}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  const past = candles.findLast((c) => c.date <= target)?.close;
  return past > 0 ? price / past - 1 : null;
}

export function realizedByMonth(trades) {
  const months = new Map();
  for (const t of trades ?? []) {
    if (!t.closed_date || !isNum(t.pnl_usd)) continue;
    const key = t.closed_date.slice(0, 7);
    months.set(key, (months.get(key) ?? 0) + t.pnl_usd);
  }
  let total = 0;
  return [...months].sort((a, b) => a[0].localeCompare(b[0])).map(([month, pnl]) => ({ month, pnl, total: (total += pnl) }));
}
