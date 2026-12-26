/** Massive (formerly Polygon): daily price history and company details. */
import { ProviderError } from './client.js';
import { latestSession, newYork, previousWeekday, shift, weekdaysBetween } from './dates.js';
import { isHoliday } from './holidays.js';
import { sectorFromSic } from './sectors.js';
import { closeBeforeSplit, isCloseConfirmed, looksLikeSplit } from './splits.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const MAX_CATCH_UP = 4; // more missing days than this: download the whole history again
const FULL_REFRESH = 7 * DAY; // repairs anything a daily top-up could miss, such as a small split
const HOLIDAY_AFTER = 3; // days after which an empty day is a holiday even if no later day has prices
const SAME_CLOSE = 0.02; // a corrected close moves less than this, a split much more
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const toCandle = (date, b) => ({ date, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v ?? null });

/**
 * A daily bar's time is midnight in New York, or since December 2026 nine in
 * the evening before. In UTC both fall on the bar's own date.
 */
export function toCandles(data) {
  const rows = (data?.results ?? [])
    .filter((b) => isNum(b.c) && b.c > 0 && isNum(b.t))
    .map((b) => toCandle(new Date(b.t).toISOString().slice(0, 10), b));
  return rows.length ? rows.sort((a, b) => a.date.localeCompare(b.date)) : null;
}

export function toDetails(data) {
  const d = data?.results;
  if (!d?.ticker) return null;
  const isEtf = d.type ? ['ETF', 'ETV', 'ETN', 'ETS', 'FUND'].includes(d.type) : null;
  return {
    name: d.name ?? d.ticker, logo: null, sector: isEtf ? null : sectorFromSic(d.sic_code),
    industry: isEtf ? 'קרן סל' : d.sic_description?.toLowerCase() ?? null,
    marketCap: d.market_cap ?? null, price: null, isEtf, website: d.homepage_url ?? null, description: d.description ?? null,
    exchange: d.primary_exchange ?? null, country: d.locale?.toUpperCase() ?? null, employees: d.total_employees ?? null,
    ipoDate: d.list_date ?? null, founded: null,
  };
}

export function createMassive({ client, cache, now = Date.now }) {
  const key = (ticker) => `history:${ticker}`;

  /** A day the provider refused or returned empty is asked for again after an hour, not on every call. */
  const isRecent = (at) => Math.abs(now() - at) < HOUR;
  const hold = (day, refused) => cache.set(`held:${day}`, { refused, at: now() });
  const heldDay = async (day) => { const h = await cache.get(`held:${day}`); return h && isRecent(h.at) ? h : null; };
  const longPast = () => shift(newYork(now()).date, -HOLIDAY_AFTER);

  /** Is a close that a price proved to be from before a split still there? Believed for a week, so one bad price cannot hide a history for good. */
  const isWrong = (row) => Boolean(row?.wrong) && Math.abs(now() - row.wrong.at) < FULL_REFRESH;
  const holds = (candles, { date, close }) => candles?.some((c) => c.date === date && Math.abs(c.close / close - 1) < SAME_CLOSE);

  /**
   * The whole history again. `through` is the last day the reply really covers:
   * the newest day may be refused, or simply not published yet.
   */
  async function download(ticker, session, { suspect, wrong } = {}) {
    const ask = async (to) => toCandles(await client.get(`/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/1/day/${shift(session, -728)}/${to}`, { adjusted: 'true', sort: 'asc', limit: '50000' }));
    const before = previousWeekday(session);
    let to = (await heldDay(session))?.refused ? before : session;
    let candles;
    try { candles = await ask(to); } catch (e) {
      if (e.kind !== 'plan' || to === before) throw e;
      to = before;
      candles = await ask(to);
      await hold(session, true); // only the newest day is closed to this plan
    }
    const settled = to < longPast() ? to : longPast();
    const last = candles?.at(-1).date;
    const through = !candles ? to : await quietUntil(ticker, last > settled ? last : settled, session);
    const row = { ticker, candles, through, fullAt: now(), checked: { session, at: now() }, ...(suspect && { splitDay: suspect }), ...(wrong && holds(candles, wrong) && { wrong }) };
    await cache.set(key(ticker), row);
    return row;
  }

  const needsFull = (row, session) => !row || Boolean(row.suspect)
    || (row.through < session && (!row.candles || now() - row.fullAt >= FULL_REFRESH || weekdaysBetween(row.through, session).length > MAX_CATCH_UP));

  /** One day's prices of every stock. Empty when there are none (yet), null when the plan does not open the day (yet). */
  async function pricesOf(day) {
    const held = await heldDay(day);
    if (held) return held.refused ? null : new Map();
    let data;
    try { data = await client.get(`/v2/aggs/grouped/locale/us/market/stocks/${day}`, { adjusted: 'true' }); } catch (e) {
      if (e.kind !== 'plan') throw e;
      await hold(day, true);
      return null;
    }
    const bars = new Map((data?.results ?? []).map((b) => [b.T, b]));
    if (bars.size === 0) await hold(day, false);
    return bars;
  }

  /** Exchange days after `from`, up to and including `to`. */
  const sessionsBetween = (from, to) => weekdaysBetween(from, to).filter((d) => !isHoliday(d));

  /**
   * A whole history that ends early: the stock did not trade, or its last days
   * are late. The summary of a day tells: it is out, and the stock is not in
   * it. One day behind is normal, so the newest day is left to the daily update.
   */
  async function quietUntil(ticker, from, session) {
    let through = from;
    for (const day of sessionsBetween(from, session).slice(0, -1)) {
      const bars = await pricesOf(day).catch(() => null); // not answered: reported as missing
      if (!bars?.size || bars.has(ticker)) break;
      through = day;
    }
    return through;
  }

  /** One request brings a day's prices for every stock, so all saved histories move forward together. */
  const catchUp = (session) => cache.share(`catch-up:${session}`, async () => {
    const rows = (await cache.list('history:')).filter((r) => r.through < session && !needsFull(r, session));
    if (rows.length === 0) return;
    const from = rows.reduce((m, r) => (r.through < m ? r.through : m), session);
    for (const day of weekdaysBetween(from, session)) {
      const bars = await pricesOf(day);
      if (!bars) break;
      // Empty is a holiday or a late day. Nothing moves past it until a later day has prices.
      if (bars.size === 0 && day > longPast()) continue;
      for (const row of rows.filter((r) => r.through < day && !r.suspect)) {
        const bar = bars.get(row.ticker);
        if (bar && isNum(bar.c) && bar.c > 0) {
          if (row.splitDay !== day && looksLikeSplit(row.candles.at(-1).close, bar.c)) { row.suspect = day; await cache.set(key(row.ticker), row); continue; }
          row.candles.push(toCandle(day, bar));
        }
        row.through = day;
        await cache.set(key(row.ticker), row);
      }
    }
  });

  /** Saved prices from before a split must not be shown next to new ones, so here an old copy is worse than none. */
  const splitError = (e) => (['noKey', 'badKey'].includes(e?.kind) ? e : new ProviderError('split', client.name));

  const history = (ticker) => cache.share(key(ticker), async () => {
    const session = latestSession(now());
    let row = await cache.get(key(ticker));
    if (isWrong(row)) {
      if (!isRecent(row.fullAt)) row = await download(ticker, session, row).catch((e) => { throw splitError(e); });
      if (isWrong(row)) throw splitError();
      return row.candles;
    }
    const justChecked = row?.checked?.session === session && isRecent(row.checked.at);
    if (row && !row.suspect && (row.through >= session || justChecked)) return row.candles;
    try {
      if (!needsFull(row, session)) {
        await catchUp(session);
        row = await cache.get(key(ticker));
        if (row && !row.suspect) return row.candles;
      }
      return (await download(ticker, session, row ?? {})).candles;
    } catch (e) {
      row = await cache.get(key(ticker)); // the days that did arrive are already saved
      if (row?.suspect) throw splitError(e);
      if (row?.candles && now() - Date.parse(row.through) < 14 * DAY) return row.candles;
      throw e;
    }
  });

  /**
   * The last day of a saved history that is not up to date, or null. One day
   * behind is normal while the provider has answered that it does not have the
   * newest day yet. A day it failed to answer about is not.
   */
  async function staleSince(ticker) {
    const session = latestSession(now());
    const row = await cache.get(key(ticker));
    if (!row?.candles) return null;
    const absent = sessionsBetween(row.through, session);
    const justChecked = row.checked?.session === session && isRecent(row.checked.at);
    if (absent.length === 0 || (absent.length === 1 && (justChecked || await heldDay(absent[0])))) return null;
    return row.candles.at(-1).date;
  }

  /** One wrong previous close must not hide a good history after it is corrected. The move of that day is then a real one. */
  async function unmark(ticker, quote) {
    const row = await cache.get(key(ticker));
    if (!row?.wrong || !isCloseConfirmed(quote, row.wrong)) return;
    const { suspect } = row;
    await cache.set(key(ticker), { ...row, wrong: null, splitDay: quote.asOf, suspect: suspect === quote.asOf ? null : suspect });
  }

  return {
    client,
    history,
    staleSince,
    /** Saved history, without any request. May be a few days old. */
    savedHistory: async (ticker) => {
      const row = await cache.get(key(ticker));
      return row && !row.suspect && !isWrong(row) ? row.candles : null;
    },

    /**
     * The history to show next to a live price. When the price proves that it
     * holds a close from before a split, that close is remembered: the evening
     * after the split the history ends at the new price, and nothing else in it
     * would tell.
     */
    historyBeside: (ticker, quote) => cache.share(`beside:${ticker}`, async () => {
      await unmark(ticker, quote);
      const candles = await history(ticker);
      const old = closeBeforeSplit(quote, candles, newYork(now()).date);
      if (!old) return candles;
      const row = await cache.get(key(ticker));
      // The same close again does not start a new week.
      if (row?.wrong?.date !== old.date) await cache.set(key(ticker), { ...row, wrong: { date: old.date, close: old.close, at: now() } });
      return history(ticker);
    }),

    /**
     * For a price that jumped away from the saved history on `day`: a split, or
     * a real move. Downloads the history again, once an hour at most, and
     * accepts it when `fits` says it is on the same side as the price.
     */
    recheck: (ticker, day, fits) => cache.share(`recheck:${ticker}`, async () => {
      let row = await cache.get(key(ticker));
      if (row?.splitDay === day && !row.suspect) return row.candles;
      if (row && (row.suspect || !isRecent(row.fullAt))) await cache.set(key(ticker), { ...row, suspect: day });
      await history(ticker);
      row = await cache.get(key(ticker));
      if (!row) throw splitError();
      const ok = fits(row.candles);
      await cache.set(key(ticker), { ...row, splitDay: ok ? day : null });
      if (!ok) throw splitError();
      return row.candles;
    }),

    details: (ticker) => cache.through(`massive:details:${ticker}`, 30 * DAY, async () => toDetails(await client.get(`/v3/reference/tickers/${encodeURIComponent(ticker)}`))),

    /** Saved details, without any request. Undefined when never asked. */
    savedDetails: async (ticker) => (await cache.get(`massive:details:${ticker}`))?.value,

    async search(q) {
      const data = await client.get('/v3/reference/tickers', { search: q, active: 'true', market: 'stocks', limit: '10' });
      return (data?.results ?? []).map((r) => ({ symbol: r.ticker, description: r.name, sector: null, industry: null, isEtf: r.type === 'ETF' }));
    },
  };
}
