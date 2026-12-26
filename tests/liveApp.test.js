/**
 * The whole app in real-data mode: the real queues, keys, records and services,
 * against made-up provider replies. The clock and the browser storage are fake.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { weekdaysBetween } from '../src/market/live/dates.js';
import { groupGaps, newsNote } from '../src/utils/missing.js';

mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-22T15:00:00Z') }); // Tuesday, 10:00 in New York
const stored = new Map([['gp:mode', 'live'], ['gp:keys', JSON.stringify({ finnhub: 'fake-f', massive: 'fake-m' })]]);
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };

const DAY = 86400000;
const calls = [];
let fail = () => 0;
let price = 180;
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const closeOf = (day, s) => {
  const n = Date.parse(day) / DAY - 20000;
  return s === 'SPY' || s === 'QQQ' || s === 'XLK' ? 400 + n * 0.2 + 3 * Math.sin(n) : 150 + n * 0.05 + 4 * Math.sin(n / 3);
};
globalThis.fetch = async (address, init) => {
  const url = new URL(address);
  const path = url.pathname.replace('/api/v1', '');
  const symbol = url.searchParams.get('symbol') ?? /ticker(?:s)?\/([^/]+)/.exec(path)?.[1];
  calls.push({ host: url.hostname, path, symbol, sent: `${address} ${JSON.stringify(init?.headers ?? {})}` });
  const status = fail(path, symbol);
  if (status) return reply({}, status);
  const range = /range\/1\/day\/([\d-]+)\/([\d-]+)$/.exec(path);
  if (range) return reply({ results: weekdaysBetween(range[1], range[2]).map((d) => { const c = closeOf(d, symbol); return { t: Date.parse(`${d}T05:00:00Z`), o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }; }) });
  if (path === '/quote') return reply({ c: price, pc: price * 0.99, t: Date.now() / 1000 });
  if (path === '/stock/profile2') return reply({ name: `Co ${symbol}`, finnhubIndustry: 'Technology', currency: 'USD', marketCapitalization: 5000 });
  if (path === '/stock/metric') return reply({ metric: { peTTM: 24, psTTM: 5, grossMarginTTM: 45, netProfitMarginTTM: 20, roeTTM: 30, currentRatioQuarterly: 1.6, 'totalDebt/totalEquityQuarterly': 0.6, pfcfShareTTM: 26, forwardPE: 22 }, series: { annual: { pe: [30, 28, 26, 25].map((v, i) => ({ period: `${2025 - i}-12-31`, v })) } } });
  if (path === '/stock/financials-reported') return reply({ data: [2025, 2024, 2023, 2022].map((y, i) => ({ startDate: `${y}-01-01`, endDate: `${y}-12-31`, filedDate: 'x', report: { ic: { Revenues: 100 - i * 10, NetIncomeLoss: 20 - i } } })) });
  if (path === '/stock/recommendation') return reply(['2026-12-01', '2026-11-01'].map((period) => ({ period, strongBuy: 8, buy: 12, hold: 6, sell: 1, strongSell: 0 })));
  if (path === '/stock/earnings') return reply([1, 2, 3, 4].map((i) => ({ period: `2026-0${i}-30`, actual: 1.1, estimate: 1, surprisePercent: 10 })));
  return reply(path === '/company-news' ? [] : { data: [], earningsCalendar: [] });
};

const settings = await import('../src/settings.js');
const { market } = await import('../src/market/index.js');
const { cache, clients, testKey } = await import('../src/market/live/index.js');
const { db, USER_ID } = await import('../src/data/index.js');
const { hasTemporaryGap, runAnalysis, scanOpportunities } = await import('../src/services/analysis.js');
const { loadPortfolio } = await import('../src/services/portfolio.js');
const { recordSnapshot } = await import('../src/services/trackRecord.js');
const { checkAlerts, createAlert, isAfterAlert } = await import('../src/services/alerts.js');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
/** Waits for work that may stand in a queue, moving the clock minute by minute. */
async function finish(promise) {
  let done = false;
  const mark = () => { done = true; };
  promise.then(mark, mark);
  for (let i = 0; i < 40 && !done; i++) { await settle(); if (!done) mock.timers.tick(61000); }
  return promise;
}
/** Past the time a finished analysis is kept, with nothing saved from before. */
async function startOver({ keepPrices = false } = {}) {
  if (!keepPrices) await cache.clear();
  mock.timers.tick(6 * 60000);
  fail = () => 0;
  price = 180;
  calls.length = 0;
}
const snapshots = () => db.entities.Score_Snapshot.list();
const part = (r, name) => r.missing.find((m) => m.part === name);

test('live mode: real records are a separate, empty document, and the demo is not touched', async () => {
  assert.equal(market.isDemo, false);
  assert.deepEqual(await db.entities.Portfolio_Holding.list(), []);
  await db.entities.Watchlist_Item.create({ user_id: USER_ID, ticker_symbol: 'TMP' });
  assert.match(stored.get('gp:live:v1'), /TMP/);
  assert.equal(stored.has('gp:demo:v1'), false);
  await db.reset();
});

test('live mode needs a key: without one the app is in demo mode', () => {
  const keys = stored.get('gp:keys');
  assert.equal(settings.getMode(), 'live');
  stored.delete('gp:keys');
  assert.equal(settings.getMode(), 'demo');
  stored.set('gp:keys', keys);
});

test('each key is sent only to the address of its own provider, over https', async () => {
  await startOver();
  await finish(runAnalysis('ZZZK'));
  await finish(Promise.all([testKey('finnhub', 'new-f'), testKey('massive', 'new-m')]));
  const hosts = (key) => [...new Set(calls.filter((c) => c.sent.includes(key)).map((c) => `${c.host} ${c.sent.startsWith('https://')}`))];
  for (const key of ['fake-f', 'new-f']) assert.deepEqual(hosts(key), ['finnhub.io true']);
  for (const key of ['fake-m', 'new-m']) assert.deepEqual(hosts(key), ['api.massive.com true']);
  assert.ok(calls.filter((c) => c.host === 'api.massive.com').every((c) => !c.sent.split(' ')[0].includes('-m')), 'never in the address');
});

test('Massive gets five requests a minute at most, key checks included', async () => {
  await startOver();
  const work = Promise.all(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((t) => clients.massive.get(`/x/${t}`)).concat(testKey('massive', 'new-m')));
  await settle();
  assert.equal(calls.length, 5);
  mock.timers.tick(59000);
  await settle();
  assert.equal(calls.length, 5);
  mock.timers.tick(2000);
  await settle();
  assert.equal(calls.length, 8);
  await work;
});

test('after "too many requests" nothing is sent for a minute, by any tab', async () => {
  await startOver();
  fail = () => 429;
  const work = clients.finnhub.get('/x').catch(() => {});
  await settle();
  fail = () => 0;
  assert.equal(calls.length, 1);
  assert.ok(JSON.parse(stored.get('gp:sent:finnhub')).pausedUntil > Date.now()); // where another tab reads it
  mock.timers.tick(59000);
  await settle();
  assert.equal(calls.length, 1);
  await finish(work);
  assert.equal(calls.length, 2);
});

test('a failed market or sector download is reported, not kept, and not written to the journal', async () => {
  await startOver();
  fail = (path, s) => (['SPY', 'QQQ', 'XLK'].includes(s) ? 500 : 0);
  const r = await finish(runAnalysis('ZZZA'));
  assert.ok(r.scores.final > 0);
  assert.deepEqual(r.missing.map((m) => [m.part, m.kind]), [['market', 'other'], ['tech', 'other'], ['sector', 'other']]);
  for (const m of r.missing) assert.ok(/[א-ת]/.test(m.label) && /[א-ת]/.test(m.reason));
  assert.equal(hasTemporaryGap(r), true);
  await recordSnapshot(r);
  assert.equal((await snapshots()).length, 0);

  fail = () => 0;
  const again = await finish(runAnalysis('ZZZA')); // at once, without waiting for the saved result to expire
  assert.deepEqual(again.missing, []);
  assert.ok(again.chartAnalysis.beta && again.regime);
  await recordSnapshot(again);
  assert.equal((await snapshots()).length, 1);
});

test('one failed sector fund, or a market closed to the plan, is enough to keep the score out of the journal', async () => {
  await startOver();
  fail = (path, s) => (s === 'XLK' ? 500 : 0);
  const sector = await finish(runAnalysis('ZZZB'));
  assert.deepEqual(sector.missing.map((m) => m.part), ['sector']);
  await startOver();
  fail = (path, s) => (s === 'SPY' && path.includes('/range/') ? 403 : 0);
  const closed = await finish(runAnalysis('ZZZB'));
  assert.deepEqual(closed.missing.map((m) => [m.part, m.kind]), [['market', 'plan']]);
  const before = (await snapshots()).length;
  await recordSnapshot(sector);
  await recordSnapshot(closed);
  assert.equal((await snapshots()).length, before);
});

test('without a Massive key the market is a known gap: reported, and the score is still written', async () => {
  await startOver();
  const keys = stored.get('gp:keys');
  stored.set('gp:keys', JSON.stringify({ finnhub: 'fake-f' }));
  try {
    const r = await finish(runAnalysis('ZZZC'));
    for (const name of ['market', 'tech', 'sector', 'history']) assert.equal(part(r, name)?.kind, 'noKey', name);
    assert.equal(hasTemporaryGap(r), false);
    assert.ok(r.scores.final > 0);
    await recordSnapshot(r);
    assert.equal((await snapshots()).filter((s) => s.ticker_symbol === 'ZZZC').length, 1);
    assert.equal(calls.some((c) => c.host === 'api.massive.com'), false);
  } finally { stored.set('gp:keys', keys); }
});

test('the scan names a stock that failed or is ranked on partial data, and tries again next time', async () => {
  await startOver();
  await db.reset();
  for (const t of ['ZZZD', 'ZZZE', 'ZZZF']) await db.entities.Watchlist_Item.create({ user_id: USER_ID, ticker_symbol: t, company_name: t });
  fail = (path, s) => ((s === 'ZZZE') || (s === 'ZZZF' && path.includes('financials')) ? 500 : 0);
  const { rows, missing } = await finish(scanOpportunities());
  assert.deepEqual(rows.map((r) => r.ticker).sort(), ['ZZZD', 'ZZZF']);
  assert.deepEqual(missing.map((m) => [m.ticker, m.kind]).sort(), [['ZZZE', 'other'], ['ZZZF', 'other']]);
  const lines = groupGaps(missing);
  assert.ok(lines.some((l) => l.tickers.includes('ZZZE') && /Massive החזיר שגיאה/.test(l.text)));
  assert.ok(lines.some((l) => l.tickers.includes('ZZZF') && /דוחות/.test(l.text)));
  fail = () => 0;
  const again = await finish(scanOpportunities());
  assert.deepEqual([again.rows.length, again.missing], [3, []]);
});

test('an alert is not set off by an old close that stands in for the live price', async () => {
  await startOver();
  await db.reset();
  const last = (await finish(market.getPriceHistory('ZZZG'))).at(-1).close;
  price = 140;
  mock.timers.tick(61000);
  await createAlert(USER_ID, { ticker: 'ZZZG', companyName: 'x', targetPrice: Math.floor(last) - 5, currentPrice: 140 });
  fail = (path) => (path === '/quote' ? 500 : 0);
  assert.equal((await market.getQuote('ZZZG')).source, 'massive');
  assert.deepEqual(await finish(checkAlerts(USER_ID)), []);
  fail = () => 0;
  price = last;
  mock.timers.tick(61000);
  assert.equal((await finish(checkAlerts(USER_ID))).length, 1);
});

test('a close that stands in for the live price does not set off an alert, even when it is newer than the alert', async () => {
  await startOver();
  await db.reset();
  const last = (await finish(market.getPriceHistory('ZZZL'))).at(-1);
  await createAlert(USER_ID, { ticker: 'ZZZL', companyName: 'x', targetPrice: Math.floor(last.close) - 5, currentPrice: 140 });
  const [alert] = await db.entities.Price_Alert.list();
  fail = (path) => (path === '/quote' ? 500 : 0);
  const quote = await finish(market.getQuote('ZZZL'));
  assert.equal(isAfterAlert({ ...alert, created_date: '2026-12-01T15:00:00Z' }, quote), false);
  assert.equal(isAfterAlert({ ...alert, created_date: '2026-12-01T15:00:00Z' }, { ...quote, fallback: false }), true); // with Massive only, closes do count
});

test('a portfolio with part of its price histories shows no return yet', async () => {
  await startOver();
  await db.reset();
  for (const t of ['ZZZM', 'ZZZN']) await db.entities.Portfolio_Holding.create({ user_id: USER_ID, ticker_symbol: t, quantity: 1, average_cost: 150, first_purchase_date: '2026-06-01' });
  await finish(Promise.all([market.getPriceHistory('ZZZM'), market.getPriceHistory('SPY')]));
  let early;
  const full = await finish(loadPortfolio((data) => { early = data; }));
  assert.deepEqual(early.pending, ['ZZZN']);
  assert.equal(early.performance, null);
  assert.ok(full.performance);
});

test('an alert counts only prices from after it was made, by the New York clock', () => {
  const at = (created_date) => ({ created_date });
  const close = (asOf) => ({ asOf, time: null });
  const live = (iso) => ({ asOf: '2026-12-22', time: Date.parse(iso) });
  assert.equal(isAfterAlert(at('2026-12-22T15:00:00Z'), live('2026-12-22T14:59:00Z')), false);
  assert.equal(isAfterAlert(at('2026-12-22T15:00:00Z'), live('2026-12-22T15:01:00Z')), true);
  assert.equal(isAfterAlert(at('2026-12-22T15:00:00Z'), close('2026-12-21')), false);
  assert.equal(isAfterAlert(at('2026-12-22T15:00:00Z'), close('2026-12-22')), true); // made in the morning, closed later
  assert.equal(isAfterAlert(at('2026-12-22T22:00:00Z'), close('2026-12-22')), false); // made after the close
  // 01:00 on the 23rd in Israel is still the evening of the 22nd in New York
  assert.equal(isAfterAlert(at('2026-12-22T23:00:00Z'), close('2026-12-22')), false);
  assert.equal(isAfterAlert(at('2026-12-23T02:00:00Z'), close('2026-12-23')), true);
  assert.equal(isAfterAlert(at('2026-12-21T15:00:00Z'), { ...close('2026-12-22'), fallback: true }), false);
  assert.equal(isAfterAlert({}, close('2026-12-22')), false);
  assert.equal(isAfterAlert(at('2026-12-22T15:00:00Z'), null), false);
});

test('"no news" is said only when the provider answered', async () => {
  await startOver();
  fail = (path) => (path === '/company-news' ? 500 : 0);
  const failed = await finish(runAnalysis('ZZZH'));
  const text = newsNote({ news: failed.sentiment.news, missing: failed.missing });
  assert.match(text, /לא התקבלו.*Finnhub החזיר שגיאה/);
  assert.doesNotMatch(text, /אין חדשות/);
  fail = () => 0;
  const quiet = await finish(runAnalysis('ZZZH'));
  assert.equal(newsNote({ news: quiet.sentiment.news, missing: quiet.missing }), 'אין חדשות מהשבועיים האחרונים.');
  assert.equal(newsNote({ news: [{}], missing: [] }), null);
});

test('old saved prices of the stock, the market or the sector are used, reported, and keep the score out of the journal', async () => {
  await startOver();
  await db.reset();
  await finish(runAnalysis('ZZZP'));
  mock.timers.tick(5 * DAY);
  for (const [failing, parts] of [[['ZZZP', 'SPY', 'QQQ', 'XLK'], ['history', 'market', 'tech', 'sector']], [['XLK'], ['sector']]]) {
    // The daily update serves every stock at once, so it fails too.
    fail = (path, s) => (path.includes('/grouped/') || failing.includes(s) && path.includes('/range/') ? 500 : 0);
    if (parts.length === 1) { // only the fund stays old
      for (const t of ['ZZZP', 'SPY', 'QQQ']) { const row = await cache.get(`history:${t}`); await cache.set(`history:${t}`, { ...row, fullAt: 0 }); }
    }
    const r = await finish(runAnalysis('ZZZP'));
    assert.deepEqual(r.missing.map((m) => [m.part, m.kind]), parts.map((p) => [p, 'stale']));
    assert.ok(r.scores.final > 0 && r.candles.length > 400);
    assert.equal(hasTemporaryGap(r), true);
    await recordSnapshot(r);
    assert.equal((await snapshots()).length, 0);
  }
});

test('the early view of the portfolio claims no split, and the final one still does', async () => {
  await startOver();
  await db.reset();
  const load = async (average_cost) => {
    await db.reset();
    await db.entities.Portfolio_Holding.create({ user_id: USER_ID, ticker_symbol: 'ZZZQ', quantity: 1, average_cost, first_purchase_date: '2026-06-01' });
    let early;
    const full = await finish(loadPortfolio((data) => { early = data; }));
    return [early.splits, full.splits.map((x) => [x.ticker, x.reverse])];
  };
  await finish(Promise.all(['ZZZQ', 'SPY'].map((t) => market.getPriceHistory(t))));
  const close = (await market.getSavedHistory('ZZZQ')).find((c) => c.date === '2026-06-01').close;
  assert.deepEqual(await load(close / 10), [[], [['ZZZQ', true]]]);
});
