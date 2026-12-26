/**
 * Purchase lots: what was bought, when and at what price.
 *
 * A holding stays one row, and `lots` remembers each purchase inside it. The
 * row's quantity, average cost and first date always come from `fromLots`.
 */
import { daysBetween } from '../format.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** Shares are split as whole units of 0.00000001, so no fraction is created or lost. */
const UNIT = 1e8;
export const toUnits = (quantity) => BigInt(Math.round(quantity * UNIT));
export const fromUnits = (units) => Number(units) / UNIT;
const sumUnits = (lots) => lots.reduce((s, l) => s + toUnits(l.quantity), 0n);

const byDate = (a, b) => (a.date ?? '').localeCompare(b.date ?? '');
const firstDate = (lots) => lots.map((l) => l.date).filter(Boolean).sort()[0] ?? null;

function averagePrice(lots) {
  if (lots.every((l) => l.price === lots[0].price)) return lots[0].price;
  const cost = lots.reduce((s, l) => s + l.quantity * l.price, 0);
  return round(cost / lots.reduce((s, l) => s + l.quantity, 0), 6);
}

/** The only place that works out a row's totals. `lots` must not be empty. */
export function fromLots(lots) {
  const sorted = lots.map((l) => ({ ...l, quantity: fromUnits(toUnits(l.quantity)) })).sort(byDate);
  return {
    quantity: fromUnits(sumUnits(sorted)), average_cost: averagePrice(sorted), first_purchase_date: firstDate(sorted), lots: sorted,
  };
}

/** Saved lots, or one lot when there are none or they no longer match the totals beside them. */
function readLots(lots, { quantity, price, date }) {
  const valid = Array.isArray(lots) && lots.length > 0
    && lots.every((l) => l && isNum(l.quantity) && l.quantity > 0 && isNum(l.price) && (l.date == null || typeof l.date === 'string'));
  if (valid) {
    const sum = fromLots(lots);
    const same = isNum(quantity) && sumUnits(lots) === toUnits(quantity)
      && Math.abs(sum.average_cost - price) <= 1e-6 && sum.first_purchase_date === (date ?? null);
    if (same) return sum.lots;
  }
  return [{ date: date ?? null, quantity, price }];
}

export const lotsOf = (h) => readLots(h.lots, { quantity: h.quantity, price: h.average_cost, date: h.first_purchase_date });
export const tradeLots = (t) => readLots(t.lots, { quantity: t.quantity, price: t.entry_price, date: t.opened_date });

/**
 * Takes shares from the lots bought by `date`, from each in proportion to its
 * size. That is the average-cost method: the rest keeps the same average.
 * @returns {{available:number, sold:Array|null, left:Array}} sold is null when there are not enough shares
 */
export function takeFromLots(lots, quantity, date) {
  const held = lots.filter((l) => !l.date || l.date <= date);
  const total = sumUnits(held);
  const want = toUnits(quantity);
  if (want > total) return { available: fromUnits(total), sold: null, left: lots };
  const sold = [], left = [];
  let seen = 0n, taken = 0n;
  for (const lot of lots) {
    if (!held.includes(lot)) { left.push(lot); continue; }
    const units = toUnits(lot.quantity);
    seen += units;
    // Rounding the running total, not each lot, makes the parts add up exactly.
    const part = (seen * want) / total - taken;
    taken += part;
    if (part > 0n) sold.push({ ...lot, quantity: fromUnits(part) });
    if (units > part) left.push({ ...lot, quantity: fromUnits(units - part) });
  }
  return { available: fromUnits(total), sold, left };
}

/** Every purchase of a month, at its full size: what is still held plus what was sold since. */
export function purchasesIn(month, holdings, trades) {
  const found = new Map();
  const add = (ticker, lots) => {
    for (const l of lots) {
      if (!l.date?.startsWith(month)) continue;
      const key = `${ticker}|${l.date}|${l.price}`;
      const quantity = fromUnits(toUnits(found.get(key)?.quantity ?? 0) + toUnits(l.quantity));
      found.set(key, { key, ticker, date: l.date, price: l.price, quantity });
    }
  };
  for (const h of holdings ?? []) add(h.ticker_symbol, lotsOf(h));
  for (const t of trades ?? []) add(t.ticker_symbol, tradeLots(t));
  return [...found.values()].sort((a, b) => byDate(a, b) || a.ticker.localeCompare(b.ticker));
}

const SPLIT_FACTORS = [2, 3, 4, 5, 10, 20];
const SPLIT_TOLERANCE = 0.1; // a purchase can be this far from the close of its day
const MAX_GAP_DAYS = 7; // an older close says nothing about the day of the purchase

/**
 * Price history is adjusted for splits and the price a person typed is not, so
 * a gap of 2, 3, 4… times between them hints at a split since the purchase.
 * @returns the first suspicious lot of each holding
 */
export function findSplits(holdings, histories) {
  return (holdings ?? []).flatMap((h) => {
    for (const lot of lotsOf(h)) {
      const bar = lot.date && histories[h.ticker_symbol]?.findLast((c) => c.date <= lot.date);
      if (!bar || !(bar.close > 0) || !(lot.price > 0) || daysBetween(bar.date, lot.date) > MAX_GAP_DAYS) continue;
      const reverse = lot.price < bar.close;
      const ratio = reverse ? bar.close / lot.price : lot.price / bar.close;
      const factor = SPLIT_FACTORS.find((f) => Math.abs(ratio / f - 1) <= SPLIT_TOLERANCE);
      if (factor) return [{ ticker: h.ticker_symbol, date: lot.date, price: lot.price, close: bar.close, factor, reverse }];
    }
    return [];
  });
}
