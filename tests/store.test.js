import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/data/store.js';
import { buyPosition, closePosition } from '../src/data/portfolioActions.js';

function fakeStorage({ failWrites = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      if (failWrites) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
  };
}
const seed = () => ({
  user: { id: 'u1' },
  collections: {
    Portfolio_Holding: [{ id: 'h1', user_id: 'u1', ticker_symbol: 'AAA', company_name: 'A', quantity: 10, average_cost: 100, first_purchase_date: '2026-01-02' }],
  },
});

test('filter supports equality, $ne, sort and limit', async () => {
  const db = createStore(fakeStorage(), 'k', seed);
  const T = db.entities.Trade_Log;
  for (const n of [2, 3, 1]) await T.create({ user_id: 'u1', n });
  await T.create({ user_id: 'u2', n: 9 });
  assert.deepEqual((await T.filter({ user_id: 'u1' }, '-n', 2)).map((r) => r.n), [3, 2]);
  assert.equal((await T.filter({ user_id: { $ne: 'u1' } })).length, 1);
});

test('data survives a reload, and callers cannot change stored rows by reference', async () => {
  const s = fakeStorage();
  const a = createStore(s, 'k', seed);
  const row = (await a.entities.Portfolio_Holding.list())[0];
  row.quantity = 999;
  await a.entities.Portfolio_Holding.update('h1', { average_cost: 90 });
  const [again] = await createStore(s, 'k', seed).entities.Portfolio_Holding.list();
  assert.equal(again.quantity, 10);
  assert.equal(again.average_cost, 90);
});

test('blocked storage still works in memory and says so', async () => {
  const db = createStore(fakeStorage({ failWrites: true }), 'k', seed);
  await db.entities.Watchlist_Item.create({ ticker_symbol: 'BBB' });
  assert.equal((await db.entities.Watchlist_Item.list()).length, 1);
  assert.equal(db.isPersistent(), false);
  assert.equal((await createStore(null, 'k', seed).entities.Portfolio_Holding.list()).length, 1);
});

test('a corrupted document is set aside, not lost, and the app still opens', async () => {
  const s = fakeStorage();
  s.map.set('k', '{broken');
  const db = createStore(s, 'k', seed);
  assert.equal((await db.entities.Portfolio_Holding.list()).length, 1);
  assert.equal(s.map.get('k:unreadable'), '{broken');
});

test('a failed transaction changes nothing', async () => {
  const db = createStore(fakeStorage(), 'k', seed);
  await assert.rejects(db.transaction((c) => { c.Portfolio_Holding.length = 0; throw new Error('x'); }));
  assert.equal((await db.entities.Portfolio_Holding.list()).length, 1);
});

test('partial close logs the trade and keeps the average cost of the rest', async () => {
  const db = createStore(fakeStorage(), 'k', seed);
  const { trade, remaining } = await closePosition(db, { holdingId: 'h1', quantity: 4, exitPrice: 125, date: '2026-02-01' });
  assert.equal(remaining, 6);
  assert.equal(trade.pnl_usd, 100);
  assert.equal(trade.pnl_pct, 0.25);
  const [h] = await db.entities.Portfolio_Holding.list();
  assert.equal(h.quantity, 6);
  assert.equal(h.average_cost, 100);
});

test('full close removes the holding; overselling is refused', async () => {
  const db = createStore(fakeStorage(), 'k', seed);
  await assert.rejects(closePosition(db, { holdingId: 'h1', quantity: 11, exitPrice: 125, date: '2026-02-01' }), /10/);
  assert.equal((await db.entities.Trade_Log.list()).length, 0);
  await closePosition(db, { holdingId: 'h1', quantity: 10, exitPrice: 125, date: '2026-02-01' });
  assert.equal((await db.entities.Portfolio_Holding.list()).length, 0);
  assert.equal((await db.entities.Trade_Log.list()).length, 1);
});

test('buying more merges at the weighted average cost', async () => {
  const db = createStore(fakeStorage(), 'k', seed);
  const { holding, merged } = await buyPosition(db, { userId: 'u1', ticker: 'AAA', quantity: 30, price: 120, date: '2026-02-01' });
  assert.equal(merged, true);
  assert.equal(holding.quantity, 40);
  assert.equal(holding.average_cost, 115);
  assert.equal(holding.first_purchase_date, '2026-01-02');
});
