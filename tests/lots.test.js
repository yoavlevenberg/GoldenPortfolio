import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/data/store.js';
import { buyPosition, closePosition, mergeBuy } from '../src/data/portfolioActions.js';
import { computePerformance, computeTodayChange } from '../src/utils/analysis/portfolioPerformance.js';
import { findSplits, lotsOf, purchasesIn } from '../src/utils/analysis/portfolioLots.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `got ${a}, want ${b}`);
const weekdays = (from, count) => {
  const out = [];
  for (let t = Date.parse(from); out.length < count; t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const days = weekdays('2026-01-01', 128);
const rising = days.map((date, i) => ({ date, close: i < 60 ? 100 + i : 160 - (i - 60) }));
const flat = days.map((date) => ({ date, close: 100 }));
const legacy = { id: 'h1', user_id: 'u1', ticker_symbol: 'A', company_name: 'A', quantity: 1, average_cost: 100, first_purchase_date: days[0] };
const other = { ticker_symbol: 'B', quantity: 10, average_cost: 100, first_purchase_date: days[0] };
const perf = (holdings, trades = []) => computePerformance({ holdings, trades, histories: { A: rising, B: flat }, benchmarkCandles: flat });

const store = (row = legacy) => createStore(null, 'k', () => ({ user: {}, collections: { Portfolio_Holding: row ? [row] : [] } }));
const buy = (db, quantity, price, date) => buyPosition(db, { userId: 'u1', ticker: 'A', quantity, price, date });
const sell = (db, quantity, date, exitPrice = 150) => closePosition(db, { holdingId: 'h1', quantity, exitPrice, date });
const state = async (db) => ({ holdings: await db.entities.Portfolio_Holding.list(), trades: await db.entities.Trade_Log.list() });
const total = (lots) => Number(lots.reduce((s, l) => s + l.quantity, 0).toFixed(8));

test('a top-up counts in the return only from its own date', async () => {
  const separate = perf([legacy, { ...legacy, quantity: 99, average_cost: 160, first_purchase_date: days[60] }, other]);
  const db = store();
  await buy(db, 99, 160, days[60]);
  const { holdings } = await state(db);
  assert.equal(holdings.length, 1);
  const merged = perf([...holdings, other]);
  near(merged.twr, separate.twr);
  assert.equal((merged.twr * 100).toFixed(1), '-36.1');
  assert.deepEqual(merged.series.map((d) => d.value), separate.series.map((d) => d.value));
});

test('shares bought today earn only since their purchase', () => {
  const row = { ticker_symbol: 'A', ...mergeBuy(legacy, { quantity: 99, price: 110, date: '2026-12-24' }) };
  const today = computeTodayChange([row], { A: { currentPrice: 110, previousClose: 100, asOf: '2026-12-24' } });
  near(today.change, 10);
  near(today.pct, 10 / (100 + 99 * 110));
  assert.equal(today.covered, 1);
});

test('a holding with an unknown previous close is left out whole', () => {
  const row = { ticker_symbol: 'A', ...mergeBuy(legacy, { quantity: 99, price: 105, date: '2026-12-24' }) };
  assert.equal(computeTodayChange([row], { A: { currentPrice: 110, previousClose: null, asOf: '2026-12-24' } }).change, null);
});

test('a row saved before lots existed reads as one purchase', () => {
  assert.deepEqual(lotsOf(legacy), [{ date: days[0], quantity: 1, price: 100 }]);
  const old = { ticker_symbol: 'A', quantity: 2, entry_price: 100, exit_price: 130, opened_date: days[0], closed_date: days[30] };
  near(perf([legacy], [old]).series[10].value, 3 * 110);
});

test('a direct change to quantity or cost wins over the saved lots', async () => {
  const db = store();
  await buy(db, 3, 120, days[10]);
  await db.entities.Portfolio_Holding.update('h1', { quantity: 8 });
  assert.deepEqual(lotsOf((await state(db)).holdings[0]), [{ date: days[0], quantity: 8, price: 115 }]);
  await buy(db, 8, 125, days[20]);
  const [row] = (await state(db)).holdings;
  assert.equal(row.quantity, 16);
  assert.equal(row.average_cost, 120);
  assert.equal(total(row.lots), 16);
});

test('a top-up with an earlier date moves the first purchase back', async () => {
  const db = store({ ...legacy, first_purchase_date: days[20] });
  const { holding } = await buy(db, 1, 104, days[4]);
  assert.equal(holding.first_purchase_date, days[4]);
  assert.deepEqual(holding.lots.map((l) => l.date), [days[4], days[20]]);
  assert.equal(perf([holding]).series[0].date, days[4]);
});

test('a purchase or a sale without a real date is refused', async () => {
  const db = store();
  await assert.rejects(buy(db, 1, 100, undefined), /תאריך/);
  await assert.rejects(sell(db, 1, ''), /תאריך/);
  assert.equal((await state(db)).holdings[0].quantity, 1);
});

test('a partial sale takes from every lot, keeps the average, and leaves the past as it was', async () => {
  const db = store();
  await buy(db, 99, 160, days[60]);
  const before = perf((await state(db)).holdings);
  const { trade, remaining } = await sell(db, 50, days[80]);
  const { holdings, trades } = await state(db);
  assert.equal(remaining, 50);
  assert.equal(holdings[0].average_cost, 159.4);
  assert.equal(trade.entry_price, 159.4);
  assert.equal(trade.opened_date, days[0]);
  assert.equal(trade.pnl_usd, -470);
  assert.deepEqual(trade.lots, [{ date: days[0], quantity: 0.5, price: 100 }, { date: days[60], quantity: 49.5, price: 160 }]);
  const after = perf(holdings, trades);
  for (let i = 0; i < 80; i++) {
    near(after.series[i].value, before.series[i].value, 1e-6);
    near(after.series[i].portfolio, before.series[i].portfolio);
  }
  near(after.series[80].value, 50 * 140);
});

test('a full sale after a top-up removes the row', async () => {
  const db = store();
  await buy(db, 99, 160, days[60]);
  assert.equal((await sell(db, 100, days[80])).remaining, 0);
  const { holdings, trades } = await state(db);
  assert.equal(holdings.length, 0);
  assert.equal(total(trades[0].lots), 100);
  near(perf([], trades).series[70].value, 100 * 150);
});

test('a sale dated before a top-up touches only the shares held then', async () => {
  const db = store({ ...legacy, quantity: 10 });
  await buy(db, 10, 160, days[60]);
  await assert.rejects(sell(db, 11, days[30]), /רק 10 מניות/);
  await assert.rejects(sell(db, 21, days[80]), /רק 20 מניות/);
  assert.equal((await state(db)).trades.length, 0);
  const { trade } = await sell(db, 4, days[30], 130);
  assert.equal(trade.entry_price, 100);
  assert.equal(trade.pnl_usd, 120);
  const [row] = (await state(db)).holdings;
  assert.deepEqual(row.lots.map((l) => l.quantity), [6, 10]);
  assert.equal(row.average_cost, 137.5);
  // The first purchase is gone, so the row now starts at the top-up.
  await sell(db, 6, days[30], 130);
  assert.equal((await state(db)).holdings[0].first_purchase_date, days[60]);
});

test('fractions never create or lose shares', async () => {
  const db = store({ ...legacy, quantity: 0.1 });
  await buy(db, 0.2, 110, days[5]);
  await buy(db, 1 / 3, 120, days[9]);
  const [start] = (await state(db)).holdings;
  for (const q of [0.07, 0.00000001, 0.1234567, 1 / 7]) await sell(db, q, days[40]);
  const mid = await state(db);
  assert.equal(total([...mid.holdings[0].lots, ...mid.trades.flatMap((t) => t.lots)]), start.quantity);
  for (const [i, lot] of start.lots.entries()) {
    const parts = [...mid.holdings[0].lots, ...mid.trades.flatMap((t) => t.lots)].filter((l) => l.date === lot.date);
    assert.equal(total(parts), start.lots[i].quantity);
  }
  await sell(db, mid.holdings[0].quantity, days[41]);
  const end = await state(db);
  assert.equal(end.holdings.length, 0);
  assert.equal(total(end.trades.flatMap((t) => t.lots)), start.quantity);
});

test('the report lists each purchase of the month, whole, even if part was sold later', async () => {
  const db = store({ ...legacy, quantity: 10, first_purchase_date: '2026-01-05' });
  await buy(db, 30, 120, '2026-02-10');
  await buy(db, 5, 130, '2026-02-20');
  await sell(db, 9, '2026-03-02');
  const { holdings, trades } = await state(db);
  const listed = (month) => purchasesIn(month, holdings, trades).map(({ ticker, date, quantity, price }) => [ticker, date, quantity, price]);
  assert.deepEqual(listed('2026-02'), [['A', '2026-02-10', 30, 120], ['A', '2026-02-20', 5, 130]]);
  assert.deepEqual(listed('2026-01'), [['A', '2026-01-05', 10, 100]]);
  assert.deepEqual(listed('2026-03'), []);
});

test('a lot price that fits a split is reported; an ordinary gap is not', () => {
  const row = (price, extra = {}) => ({ ...legacy, average_cost: price, first_purchase_date: '2026-01-10', ...extra }); // a Saturday
  const histories = { A: rising };
  const close = rising.findLast((c) => c.date <= '2026-01-10').close;
  const [hit] = findSplits([row(close * 10.3)], histories);
  assert.deepEqual([hit.ticker, hit.date, hit.factor, hit.reverse], ['A', '2026-01-10', 10, false]);
  assert.equal(findSplits([row(close / 4)], histories)[0].reverse, true);
  for (const p of [close, close * 1.3, close * 0.8, close * 7]) assert.deepEqual(findSplits([row(p)], histories), []);
  // Only the top-up is off, although the average looks normal.
  const topUp = { ticker_symbol: 'A', ...mergeBuy({ ...legacy, quantity: 100 }, { quantity: 1, price: 220, date: days[10] }) };
  assert.equal(findSplits([topUp], histories)[0].date, days[10]);
});

test('no split is claimed without a close from around the purchase', () => {
  const row = { ...legacy, average_cost: 1000 };
  assert.deepEqual(findSplits([row], { A: null }), []);
  assert.deepEqual(findSplits([row], { A: rising.slice(5) }), []);
  assert.deepEqual(findSplits([{ ...row, first_purchase_date: '2027-01-04' }], { A: rising }), []);
});
