/** Price alerts. They are checked only while the app is open, and the screens say so. */
import { db } from '../data/index.js';
import { getQuotes } from '../market/index.js';
import { newYork } from '../market/live/dates.js';

const CLOSING = 16 * 60; // minutes, New York time

export const isReached = (alert, price) =>
  typeof price === 'number' && (alert.direction === 'above' ? price >= alert.target_price : price <= alert.target_price);

/**
 * Only a price from after the alert was made may set it off. A live price has
 * its own time. A close has only a New York date, whatever the local date is,
 * so it counts from four in the afternoon there. A close that stands in for a
 * live price that failed never counts: the alert fires once and cannot be undone.
 */
export function isAfterAlert(alert, quote) {
  const created = Date.parse(alert.created_date);
  if (!quote || quote.fallback || !Number.isFinite(created)) return false;
  if (quote.time) return quote.time >= created;
  const { date, minutes } = newYork(created);
  return quote.asOf > date || (quote.asOf === date && minutes < CLOSING);
}

/** Marks the alerts whose price was reached and returns them. */
export async function checkAlerts(userId) {
  const active = await db.entities.Price_Alert.filter({ user_id: userId, status: 'active' });
  if (active.length === 0) return [];
  const quotes = await getQuotes(active.map((a) => a.ticker_symbol));
  const hit = active.filter((a) => isAfterAlert(a, quotes[a.ticker_symbol]) && isReached(a, quotes[a.ticker_symbol].currentPrice));
  for (const a of hit) {
    await db.entities.Price_Alert.update(a.id, {
      status: 'triggered', triggered_price: quotes[a.ticker_symbol].currentPrice, triggered_on: quotes[a.ticker_symbol].asOf,
    });
  }
  return hit;
}

export function createAlert(userId, { ticker, companyName, targetPrice, currentPrice }) {
  if (!(targetPrice > 0)) throw new Error('המחיר חייב להיות גדול מאפס');
  if (targetPrice === currentPrice) throw new Error('זה המחיר של עכשיו. בחרו מחיר גבוה או נמוך ממנו');
  return db.entities.Price_Alert.create({
    user_id: userId, ticker_symbol: ticker, company_name: companyName, target_price: targetPrice,
    direction: targetPrice > currentPrice ? 'above' : 'below', status: 'active',
  });
}
