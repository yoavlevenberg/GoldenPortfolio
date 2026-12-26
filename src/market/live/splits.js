/** Telling a split from a real move, by comparing the live price with the saved history. */
import { newYork, shift, weekdaysBetween } from './dates.js';
import { isHoliday } from './holidays.js';

const EARLIEST_CLOSE = 13 * 60; // on short days; usually 16:00
const SAME_PRICE = 0.002; // the last trade is often a cent or more away from the official close

/** One close to the next beyond this looks like a split, so the saved history no longer matches. */
export const looksLikeSplit = (before, after) => after / before < 0.7 || after / before > 1.4;

/** With a session missing between the two, a big move may be a real fall that took two days. */
const isSessionBefore = (date, asOf) => date < asOf && weekdaysBetween(date, shift(asOf, -1)).every(isHoliday);

/**
 * The candle that a live price proves to be from before a split, or null. The
 * proof is the previous close: it belongs to the session right before the
 * quote's day, so when the candle of that same session is far from it, the
 * history was not adjusted yet. In a real fall the two are equal.
 */
export function closeBeforeSplit(quote, candles, today) {
  const { currentPrice: price, previousClose, asOf } = quote;
  const last = candles?.at(-1);
  const before = candles?.findLast((c) => c.date < asOf);
  if (!before || previousClose === null) return null;
  // A screen may still hold a price from before the split, next to a history that is already adjusted.
  if (last.date === asOf ? looksLikeSplit(last.close, price) : last.date > asOf || asOf !== today) return null;
  if (!isSessionBefore(before.date, asOf)) return null;
  // After the close, a provider may already give the day's own close as the previous one.
  const isRolled = [price, last.close].some((close) => Math.abs(close / previousClose - 1) < SAME_PRICE);
  if (isRolled && newYork(quote.time).minutes >= EARLIEST_CLOSE) return null;
  return looksLikeSplit(before.close, previousClose) && looksLikeSplit(before.close, price) ? before : null;
}

/** Does this quote's previous close agree with a close that an earlier one contradicted? Then the earlier one was wrong. */
export const isCloseConfirmed = ({ previousClose, asOf }, { date, close }) => previousClose !== null
  && isSessionBefore(date, asOf) && !looksLikeSplit(close, previousClose);
