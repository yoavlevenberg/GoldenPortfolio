/** Portfolio changes that touch more than one record. Each is one atomic write. */
import { fromLots, lotsOf, takeFromLots, toUnits } from '../utils/analysis/portfolioLots.js';
import { date as showDate } from '../utils/format.js';

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

function check(quantity, price, date) {
  // A quantity too small to be saved counts as zero.
  if (!positive(quantity) || toUnits(quantity) === 0n || !positive(price)) throw new Error('כמות ומחיר חייבים להיות גדולים מאפס');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new Error('חסר תאריך');
}

/** Buying more of a stock adds a lot to the existing holding, at the weighted average cost. */
export const mergeBuy = (existing, { quantity, price, date }) => fromLots([...lotsOf(existing), { date, quantity, price }]);

export async function buyPosition(db, { userId, ticker, companyName, quantity, price, date, entrySource }) {
  check(quantity, price, date);
  return db.transaction((c) => {
    const now = new Date().toISOString();
    const existing = c.Portfolio_Holding.find((h) => h.user_id === userId && h.ticker_symbol === ticker);
    if (existing) {
      Object.assign(existing, mergeBuy(existing, { quantity, price, date }), { last_updated: now });
      return { holding: existing, merged: true };
    }
    const holding = {
      id: db.newId(),
      created_date: now,
      user_id: userId,
      ticker_symbol: ticker,
      company_name: companyName || ticker,
      ...fromLots([{ date, quantity, price }]),
      last_updated: now,
      entry_source: entrySource || 'unspecified',
    };
    c.Portfolio_Holding.push(holding);
    return { holding, merged: false };
  });
}

/** Sells all or part of what was held on `date`. The trade keeps the lots it closed, so past days stay exact. */
export async function closePosition(db, { holdingId, quantity, exitPrice, exitReason, notes, date }) {
  check(quantity, exitPrice, date);
  return db.transaction((c) => {
    const at = c.Portfolio_Holding.findIndex((h) => h.id === holdingId);
    if (at === -1) throw new Error('הפוזיציה כבר לא קיימת בתיק');
    const h = c.Portfolio_Holding[at];
    if (toUnits(quantity) > toUnits(h.quantity)) throw new Error(`יש בתיק רק ${h.quantity} מניות`);
    const { available, sold, left } = takeFromLots(lotsOf(h), quantity, date);
    if (!sold) throw new Error(`ב-${showDate(date)} היו בתיק רק ${available} מניות שעוד לא נמכרו, ואי אפשר למכור ${quantity}`);
    const closed = fromLots(sold);
    const entry = closed.average_cost;
    const trade = {
      id: db.newId(),
      created_date: new Date().toISOString(),
      user_id: h.user_id,
      ticker_symbol: h.ticker_symbol,
      company_name: h.company_name,
      entry_source: h.entry_source || 'unspecified',
      entry_price: entry,
      exit_price: exitPrice,
      quantity: closed.quantity,
      pnl_usd: round((exitPrice - entry) * closed.quantity, 2),
      pnl_pct: entry > 0 ? exitPrice / entry - 1 : null,
      exit_reason: exitReason || 'unspecified',
      notes: notes || '',
      opened_date: closed.first_purchase_date,
      closed_date: date,
      lots: closed.lots,
    };
    c.Trade_Log.push(trade);
    if (left.length === 0) c.Portfolio_Holding.splice(at, 1);
    else Object.assign(h, fromLots(left), { last_updated: trade.created_date });
    return { trade, remaining: left.length === 0 ? 0 : h.quantity };
  });
}
