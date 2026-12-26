/** The live provider against made-up replies in the documented shapes. No network and no real key. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserLog, createQueue, memoryLog } from '../src/market/live/queue.js';
import { createClient } from '../src/market/live/client.js';
import { createCache, memoryBackend } from '../src/market/live/cache.js';
import { latestSession, previousWeekday, weekdaysBetween } from '../src/market/live/dates.js';
import { isHoliday } from '../src/market/live/holidays.js';
import { createMassive, toCandles } from '../src/market/live/massive.js';
import { createFinnhub, toFundamentals, toInsider, toNews, toNextEarnings, toProfile, toQuote, toStatements } from '../src/market/live/finnhub.js';
import { createLiveMarket } from '../src/market/live/index.js';
import { sectorFromName, sectorFromSic } from '../src/market/live/sectors.js';
import { analyzeStock } from '../src/utils/scoring/analyzeStock.js';

const DAY = 86400000;
const utc = (iso) => Date.parse(iso);
const tick = () => new Promise((r) => setImmediate(r));

/** A clock that only moves when told to. */
function fakeClock(start = utc('2026-12-22T15:00:00Z')) {
  let t = start;
  let timers = [];
  return {
    now: () => t,
    later: (fn, ms) => { timers.push({ at: t + ms, fn }); return timers.length; },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await tick();
        const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((x) => x !== next);
        t = next.at;
        next.fn();
      }
      t = end;
      await tick();
    },
    set: (iso) => { t = utc(iso); },
  };
}

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const freeQueue = () => createQueue({ limits: [{ count: 1e6, ms: 1000 }] });

test('queue: never more than the limit, and the newest request goes first', async () => {
  const clock = fakeClock();
  const q = createQueue({ limits: [{ count: 5, ms: 61000 }], now: clock.now, later: clock.later });
  const done = [];
  for (let i = 1; i <= 12; i++) q.turn().then(() => done.push(i));
  await clock.advance(0);
  assert.deepEqual(done, [1, 2, 3, 4, 5]);
  assert.equal(q.state().waiting, 7);
  assert.equal(q.state().seconds, 122);
  await clock.advance(60000);
  assert.equal(done.length, 5);
  await clock.advance(1500);
  assert.deepEqual(done.slice(5), [12, 11, 10, 9, 8]);
  await clock.advance(61000);
  assert.equal(done.length, 12);
  assert.equal(q.state().waiting, 0);
});

test('queue: a reload or a second tab does not reset the limit', async () => {
  const clock = fakeClock();
  const log = memoryLog();
  const make = () => createQueue({ limits: [{ count: 5, ms: 61000 }], log, now: clock.now, later: clock.later });
  const first = make();
  for (let i = 0; i < 5; i++) first.turn();
  let sent = false;
  make().turn().then(() => { sent = true; });
  await clock.advance(1000);
  assert.equal(sent, false);
  await clock.advance(61000);
  assert.equal(sent, true);
});

test('client: errors are told apart, a refused key is not sent again, and "too many" is retried a limited number of times', async () => {
  const clock = fakeClock();
  let status = 401, calls = 0, key = 'k1';
  const client = createClient({
    name: 'X', base: 'https://x.test', getKey: () => key, auth: (k) => ({ headers: { authorization: k } }),
    queue: createQueue({ limits: [{ count: 100, ms: 1000 }], now: clock.now, later: clock.later }),
    fetchImpl: async () => { calls++; if (status === 0) throw new TypeError('network'); return reply({}, status); },
  });
  await assert.rejects(client.get('/a'), { kind: 'badKey' });
  await assert.rejects(client.get('/a'), { kind: 'badKey' });
  assert.equal(calls, 1);
  assert.equal(client.status().problem, 'badKey');
  key = 'k2'; status = 403;
  await assert.rejects(client.get('/a'), { kind: 'plan' });
  status = 0;
  await assert.rejects(client.get('/a'), { kind: 'offline' });
  status = 200;
  await client.get('/a');
  assert.equal(client.status().problem, null);
  status = 429; calls = 0;
  const failed = assert.rejects(client.get('/a'), { kind: 'quota' });
  await clock.advance(200000);
  await failed;
  assert.equal(calls, 3);
  key = null;
  await assert.rejects(client.get('/a'), { kind: 'noKey' });
});

test('client: errors never contain the key', async () => {
  const client = createClient({ name: 'X', base: 'https://x.test', getKey: () => 'SECRET', auth: (k) => ({ params: { token: k } }), queue: freeQueue(), fetchImpl: async () => { throw new TypeError('failed https://x.test/?token=SECRET'); } });
  await assert.rejects(client.get('/a'), (e) => !JSON.stringify([e.message, e.stack, e.cause]).includes('SECRET'));
});

test('dates: a trading day counts only after its prices are published, in New York time', () => {
  assert.equal(latestSession(utc('2026-12-22T15:00:00Z')), '2026-12-21'); // Tuesday morning
  assert.equal(latestSession(utc('2026-12-23T01:00:00Z')), '2026-12-21'); // Tuesday 20:00
  assert.equal(latestSession(utc('2026-12-23T01:31:00Z')), '2026-12-22'); // Tuesday 20:31
  assert.equal(latestSession(utc('2026-12-21T12:00:00Z')), '2026-12-18'); // Monday morning
  assert.equal(latestSession(utc('2026-07-15T00:31:00Z')), '2026-07-14'); // summer time
  assert.equal(previousWeekday('2026-12-21'), '2026-12-18');
  assert.deepEqual(weekdaysBetween('2026-12-17', '2026-12-22'), ['2026-12-18', '2026-12-21', '2026-12-22']);
});

test('Massive: both ways it stamps a daily bar give the right date', () => {
  const bar = (t) => ({ t: utc(t), o: 1, h: 1, l: 1, c: 1, v: 1 });
  const dates = toCandles({ results: [bar('2026-12-15T02:00:00Z'), bar('2026-07-14T04:00:00Z'), bar('2026-01-15T05:00:00Z')] }).map((c) => c.date);
  assert.deepEqual(dates, ['2026-01-15', '2026-07-14', '2026-12-15']);
  assert.equal(toCandles({ resultsCount: 0 }), null);
});

/** Massive with invented prices: every stock climbs a little each weekday. */
function massiveSetup(clock, { special = {}, answer = () => null, details = {}, key = 'k' } = {}) {
  const calls = [];
  const price = (day) => 100 + Math.round((utc(`${day}T00:00:00Z`) - utc('2024-12-01T00:00:00Z')) / DAY) * 0.1;
  const fetchImpl = async (url) => {
    const { pathname } = new URL(url);
    calls.push(pathname);
    const own = answer(pathname, clock.now());
    if (own) return own;
    const about = /reference\/tickers\/(.+)$/.exec(pathname)?.[1];
    if (details[about]) return reply({ results: { ticker: about, name: about, ...details[about] } });
    const range = /ticker\/([^/]+)\/range\/1\/day\/([\d-]+)\/([\d-]+)$/.exec(pathname);
    if (range) {
      if (range[1] === 'NOPE') return reply({ status: 'OK', resultsCount: 0 });
      return reply({ results: weekdaysBetween(range[2], range[3]).map((d) => ({ t: utc(`${d}T05:00:00Z`), o: price(d), h: price(d) + 1, l: price(d) - 1, c: price(d), v: 1000 })) });
    }
    const day = /stocks\/([\d-]+)$/.exec(pathname)?.[1];
    if (day) return reply({ results: special[day] ?? ['AAA', 'BBB'].map((T) => ({ T, o: price(day), h: price(day), l: price(day), c: price(day), v: 5 })) });
    return reply({}, 404);
  };
  const cache = createCache({ backend: memoryBackend(), now: clock.now });
  const client = createClient({ name: 'Massive', base: 'https://m.test', getKey: () => key, auth: () => ({}), queue: freeQueue(), fetchImpl });
  return { calls, cache, client, massive: createMassive({ client, cache, now: clock.now }) };
}

test('Massive: history is downloaded once, then one request a day updates every stock', async () => {
  const clock = fakeClock();
  const { massive, calls } = massiveSetup(clock);
  const [a] = await Promise.all([massive.history('AAA'), massive.history('BBB'), massive.history('AAA')]);
  assert.equal(calls.length, 2);
  assert.equal(a.at(-1).date, '2026-12-21');
  assert.ok(a.length > 500);
  await massive.history('AAA');
  assert.equal(calls.length, 2);

  clock.set('2026-12-24T03:00:00Z'); // Wednesday evening: two more days are out
  const [a2, b2] = await Promise.all([massive.history('AAA'), massive.history('BBB')]);
  assert.equal(calls.length, 4);
  assert.deepEqual(a2.slice(-3).map((c) => c.date), ['2026-12-21', '2026-12-22', '2026-12-23']);
  assert.equal(b2.at(-1).date, '2026-12-23');

  clock.set('2027-01-05T03:00:00Z'); // a long break: everything again
  assert.equal((await massive.history('AAA')).at(-1).date, '2027-01-04');
  assert.match(calls.at(-1), /range/);
});

test('Massive: a holiday adds nothing, and a split downloads the history again', async () => {
  const clock = fakeClock();
  const { massive, calls } = massiveSetup(clock, { special: { '2026-12-22': [], '2026-12-23': [{ T: 'AAA', o: 40, h: 40, l: 40, c: 40, v: 5 }] } });
  await massive.history('AAA');
  clock.set('2026-12-23T03:00:00Z');
  assert.equal((await massive.history('AAA')).at(-1).date, '2026-12-21');
  clock.set('2026-12-24T03:00:00Z');
  const after = await massive.history('AAA');
  assert.match(calls.at(-1), /ticker\/AAA\/range/);
  assert.ok(after.every((c) => c.close > 100));
});

test('Finnhub: price, unknown ticker, and market value only in dollars', () => {
  const q = toQuote('AAA', { c: 110, pc: 100, dp: 10, t: utc('2026-12-22T01:00:00Z') / 1000 });
  assert.equal(q.asOf, '2026-12-21'); // still Monday in New York
  assert.ok(Math.abs(q.dailyChangePct - 10) < 1e-9);
  assert.equal(toQuote('NOPE', { c: 0, pc: 0, t: 0 }), null);
  const p = { name: 'X', finnhubIndustry: 'Semiconductors', marketCapitalization: 2000, currency: 'USD' };
  assert.equal(toProfile(p).marketCap, 2e9);
  assert.equal(toProfile(p).sector, 'Technology');
  assert.equal(toProfile({ ...p, currency: 'TWD' }).marketCap, null);
  assert.equal(toProfile({}), null);
});

test('Finnhub: percents become fractions, and a loss is a negative P/E rather than a gap', () => {
  const f = toFundamentals({ metric: { netProfitMarginTTM: 27.5, epsTTM: -2, pfcfShareTTM: 25, 'totalDebt/totalEquityQuarterly': 1.5 }, series: { annual: { pe: [{ period: '2025-12-31', v: 30 }, { period: '2024-12-31', v: 28 }] } } }, 50);
  assert.equal(f.ratios.netMargin, 0.275);
  assert.equal(f.ratios.peRatio, -25);
  assert.equal(f.keyMetrics.fcfYield, 0.04);
  assert.equal(f.ratios.grossMargin, null);
  assert.equal(f.historicalRatios[1].peRatio, 28);
  assert.equal(toFundamentals({ metric: {} }, 50), null);
});

const filing = (year, ic, extra = {}) => ({ startDate: `${year}-01-01 00:00:00`, endDate: `${year}-12-31 00:00:00`, filedDate: `${year + 1}-02-01 00:00:00`, report: { ic }, ...extra });

test('Finnhub reports: the same revenue line in every year, latest correction wins, partial years out', () => {
  const list = (o) => Object.entries(o).map(([k, value]) => ({ concept: `us-gaap_${k}`, value }));
  const rows = toStatements({ data: [
    filing(2025, list({ Revenues: 120, NetIncomeLoss: 12 })),
    filing(2024, list({ Revenues: 90, NetIncomeLoss: 9 })),
    filing(2024, list({ Revenues: 100, NetIncomeLoss: 10 }), { filedDate: '2025-08-01 00:00:00' }),
    filing(2023, { RevenueFromContractWithCustomerExcludingAssessedTax: 60, NetIncomeLoss: 6 }),
    filing(2022, list({ Revenues: 50 })),
    filing(2021, list({ Revenues: 20 }), { startDate: '2021-10-01 00:00:00' }),
  ] });
  assert.deepEqual(rows.map((r) => [r.date.slice(0, 4), r.revenue]), [['2025', 120], ['2024', 100]]);
  assert.equal(toStatements({ data: [] }), null);
});

test('Finnhub: only market purchases and sales by insiders count, and only safe links stay', () => {
  const row = (transactionCode, change, transactionDate) => ({ transactionCode, change, transactionDate, name: 'x' });
  const i = toInsider({ data: [row('P', 100, '2026-12-01'), row('S', -40, '2026-12-02'), row('M', 900, '2026-12-02'), row('F', -10, '2026-12-02'), row('P', 50, '2026-01-02')] }, '2026-12-22');
  assert.deepEqual([i.buyCount, i.sellCount, i.netShares], [1, 1, 60]);
  const news = toNews([{ headline: 'a', datetime: 1, url: 'javascript:alert(1)' }, { headline: 'b', datetime: 2, url: 'https://n.test/b' }, { headline: 'b', datetime: 1 }]);
  assert.deepEqual(news.map((n) => [n.headline, n.url]), [['b', 'https://n.test/b'], ['a', null]]);
});

test('industries of both providers map to the sectors of the app', () => {
  assert.equal(sectorFromName('Banking'), 'Financial Services');
  assert.equal(sectorFromName('Telecommunication'), 'Communication Services');
  assert.equal(sectorFromName('Life Sciences Tools & Services'), 'Healthcare');
  assert.equal(sectorFromName('Something new'), null);
  assert.equal(sectorFromSic('3571'), 'Technology');
  assert.equal(sectorFromSic('2834'), 'Healthcare');
  assert.equal(sectorFromSic('6021'), 'Financial Services');
  assert.equal(sectorFromSic(undefined), null);
});

const FINNHUB = {
  '/quote': (s) => (s === 'NOPE' ? { c: 0, pc: 0, t: 0 } : { c: 180, pc: 175, t: utc('2026-12-21T21:00:00Z') / 1000 }),
  '/stock/profile2': (s) => (s === 'AAA' ? { name: 'Alpha Test', finnhubIndustry: 'Technology', currency: 'USD', marketCapitalization: 5000 } : {}),
  '/stock/metric': () => ({ metric: { peTTM: 24, psTTM: 5, grossMarginTTM: 45, netProfitMarginTTM: 20, roeTTM: 30, currentRatioQuarterly: 1.6, 'totalDebt/totalEquityQuarterly': 0.6, pfcfShareTTM: 26 }, series: { annual: { pe: [30, 28, 26, 25].map((v, i) => ({ period: `${2025 - i}-12-31`, v })) } } }),
  '/stock/financials-reported': () => ({ data: [2025, 2024, 2023, 2022].map((y, i) => filing(y, { Revenues: 100 - i * 10, NetIncomeLoss: 20 - i * 3 })) }),
  '/stock/recommendation': () => ['2026-12-01', '2026-11-01'].map((period) => ({ period, strongBuy: 8, buy: 12, hold: 6, sell: 1, strongSell: 0 })),
  '/company-news': () => [{ headline: 'Alpha beats estimates', datetime: utc('2026-12-20T12:00:00Z') / 1000, url: 'https://n.test/1', source: 'n' }],
  '/stock/insider-transactions': () => ({ data: [] }),
  '/stock/earnings': () => [1, 2, 3, 4].map((i) => ({ period: `2026-0${i}-30`, actual: 1.1, estimate: 1, surprisePercent: 10 })),
  '/calendar/earnings': () => ({ earningsCalendar: [{ date: '2027-01-28' }] }),
};
const FUND = { BBB: { type: 'ETF' }, AAA: { type: 'CS', sic_code: '3571' } };
function liveSetup({ f = true, m = true, fail = {}, quote = {}, ...options } = {}) {
  const clock = fakeClock();
  const { massive, cache, calls } = massiveSetup(clock, { details: FUND, key: m ? 'k' : null, ...options });
  const fc = createClient({
    name: 'Finnhub', base: 'https://f.test', getKey: () => (f ? 'k' : null), auth: () => ({}), queue: freeQueue(),
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname === '/quote' && quote.c) return reply(quote);
      return fail[u.pathname] ? reply({}, fail[u.pathname]) : reply(FINNHUB[u.pathname](u.searchParams.get('symbol')));
    },
  });
  const market = createLiveMarket({ finnhub: createFinnhub({ client: fc, cache, now: clock.now }), massive });
  return Object.assign(market, { clock, calls, fail, quote });
}
const score = (i) => analyzeStock(i, { ticker: 'AAA', asOf: i.quote.asOf, riskFree: 0.04, longRate: 0.05, paths: 300 });

test('live market: two keys give a full analysis with an overall score', async () => {
  const i = await liveSetup().getAnalysisInputs('AAA');
  assert.deepEqual(i.missing, []);
  assert.equal(i.profile.name, 'Alpha Test');
  const r = score(i);
  assert.ok(r.scores.final > 0);
  for (const k of ['fundamentals', 'technical', 'sentiment']) assert.ok(r.scores[k] > 0, k);
  assert.ok(Math.abs(r.derived.revenueGrowth - 100 / 90 + 1) < 1e-9);
});

test('live market: one failing request is reported and the rest still works', async () => {
  const i = await liveSetup({ fail: { '/stock/metric': 403, '/company-news': 500 } }).getAnalysisInputs('AAA');
  assert.deepEqual(i.missing.map((x) => [x.part, x.kind]), [['metrics', 'plan'], ['news', 'other']]);
  assert.ok(i.missing.every((x) => /[א-ת]/.test(x.label) && /[א-ת]/.test(x.reason)));
  assert.ok(score(i).pricing.currentPrice === 180);
});

test('live market: with Massive only, the price is the last close and the gaps are explained', async () => {
  const i = await liveSetup({ f: false }).getAnalysisInputs('AAA');
  assert.equal(i.quote.source, 'massive');
  assert.equal(i.quote.asOf, '2026-12-21');
  assert.ok(i.missing.length >= 5 && i.missing.every((x) => x.kind === 'noKey'));
  const r = score(i);
  assert.equal(r.scores.final, null);
  assert.ok(r.scores.technical > 0);
});

test('live market: an unknown ticker is null, and Massive says whether a ticker without a company profile is a fund', async () => {
  const market = liveSetup();
  assert.equal(await market.getAnalysisInputs('NOPE'), null);
  assert.equal((await market.getQuickInputs('AAA')).candles.length, 0);
  await market.getPriceHistory('AAA');
  assert.equal(await market.getQuickInputs('AAA'), null); // already saved, so there is nothing to wait for
  assert.equal((await market.getAnalysisInputs('BBB')).profile.isEtf, true);
  assert.equal((await market.getProfile('BBB')).isEtf, true);
  assert.equal((await market.getProfile('SPY')).sector, 'Broad Market');
});

test('analysis without any price history does not break', async () => {
  const i = await liveSetup().getAnalysisInputs('AAA');
  const r = score({ ...i, candles: [] });
  assert.equal(r.indicators, null);
  assert.equal(r.tradeSetup, null);
  assert.equal(r.projection, null);
  assert.equal(r.scores.technical, null);
  assert.ok(r.scores.final > 0); // two of three parts are enough
});

const tail = (candles, n = 3) => candles.slice(-n).map((c) => c.date);
const bar = (T, c) => ({ T, o: c, h: c, l: c, c, v: 5 });

test('Massive: a newest day the plan refuses is asked for again after an hour, and no day is lost', async () => {
  const clock = fakeClock(utc('2026-12-23T01:40:00Z')); // Tuesday 20:40 in New York
  let closed = true;
  const { massive, calls } = massiveSetup(clock, { answer: (p) => (closed && p.endsWith('/2026-12-22') ? reply({}, 403) : null) });
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-21']);
  assert.equal(calls.length, 2);
  await massive.history('BBB'); // the refusal is known, so only one request
  assert.equal(calls.length, 3);
  for (let i = 0; i < 5; i++) { await massive.history('AAA'); await massive.history('BBB'); }
  assert.equal(calls.length, 3);
  clock.set('2026-12-23T02:45:00Z');
  for (let i = 0; i < 5; i++) await massive.history('AAA');
  assert.equal(calls.length, 4); // one more try in the next hour
  closed = false;
  clock.set('2026-12-24T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA')), ['2026-12-21', '2026-12-22', '2026-12-23']);
  assert.deepEqual(tail(await massive.history('BBB')), ['2026-12-21', '2026-12-22', '2026-12-23']);
});

test('Massive: a download without the newest day does not claim to have it', async () => {
  const clock = fakeClock(utc('2026-12-23T01:40:00Z'));
  let late = true;
  const { massive, calls } = massiveSetup(clock, {
    answer: (p) => (late && p.endsWith('/2026-12-22') ? reply({ results: [{ t: utc('2026-12-21T05:00:00Z'), o: 170, h: 170, l: 170, c: 170, v: 1 }] }) : null),
  });
  await massive.history('AAA');
  await massive.history('AAA');
  assert.equal(calls.length, 1);
  late = false;
  clock.set('2026-12-23T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA'), 2), ['2026-12-21', '2026-12-22']);
});

test('Massive: an empty recent day is late until a later day has prices, or three days pass', async () => {
  const clock = fakeClock();
  let empty = ['2026-12-22'];
  const { massive, calls } = massiveSetup(clock, { answer: (p) => (empty.some((d) => p.endsWith(`/stocks/${d}`)) ? reply({ resultsCount: 0 }) : null) });
  await massive.history('AAA');
  clock.set('2026-12-23T01:40:00Z');
  for (let i = 0; i < 4; i++) await massive.history('AAA');
  assert.equal(calls.length, 2);
  empty = [];
  clock.set('2026-12-24T03:00:00Z'); // it was only late
  assert.deepEqual(tail(await massive.history('AAA')), ['2026-12-21', '2026-12-22', '2026-12-23']);

  empty = ['2026-12-25'];
  clock.set('2026-12-26T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-24']);
  clock.set('2026-12-29T03:00:00Z'); // Monday has prices, so Friday was a holiday
  assert.deepEqual(tail(await massive.history('AAA'), 2), ['2026-12-24', '2026-12-28']);
  const before = calls.length;
  await massive.history('AAA');
  assert.equal(calls.length, before);
});

test('Massive: a day that stays empty stops being asked for after three days', async () => {
  const clock = fakeClock(utc('2026-12-26T03:00:00Z')); // Friday, a holiday
  const { massive, calls } = massiveSetup(clock, { answer: (p) => {
    if (p.includes('/stocks/')) return reply({ resultsCount: 0 });
    return p.includes('/range/') ? reply({ results: [{ t: utc('2026-12-24T05:00:00Z'), o: 9, h: 9, l: 9, c: 9, v: 1 }] }) : null;
  } });
  await massive.history('AAA');
  clock.set('2026-12-28T15:00:00Z');
  await massive.history('AAA');
  const before = calls.length;
  clock.set('2026-12-28T18:00:00Z');
  await massive.history('AAA');
  assert.equal(calls.length, before);
});

test('Massive: the daily update keeps and returns the days before a refused one, without a request per call', async () => {
  const clock = fakeClock();
  const { massive, calls } = massiveSetup(clock, { answer: (p) => (p.endsWith('/stocks/2026-12-23') ? reply({}, 403) : null) });
  await massive.history('AAA');
  await massive.history('BBB');
  clock.set('2026-12-24T03:00:00Z');
  calls.length = 0;
  assert.deepEqual(tail(await massive.history('AAA'), 2), ['2026-12-21', '2026-12-22']);
  await massive.history('AAA');
  await massive.history('BBB');
  assert.equal(calls.length, 2); // the 22nd, and the refused 23rd once
});

test('Massive: a failure in the middle of the update still returns what arrived', async () => {
  const clock = fakeClock();
  const { massive } = massiveSetup(clock, { answer: (p) => (p.endsWith('/stocks/2026-12-23') ? reply({}, 500) : null) });
  await massive.history('AAA');
  clock.set('2026-12-24T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-22']);
});

test('Massive: after a split the old prices are not returned, even when the new download fails', async () => {
  const clock = fakeClock();
  let broken = true;
  const { massive } = massiveSetup(clock, {
    special: { '2026-12-22': [bar('AAA', 17)] },
    answer: (p, t) => (broken && p.includes('/range/') && t > utc('2026-12-23') ? reply({}, 500) : null),
  });
  await massive.history('AAA');
  clock.set('2026-12-23T03:00:00Z');
  await assert.rejects(massive.history('AAA'), { kind: 'split' });
  assert.equal(await massive.savedHistory('AAA'), null);
  broken = false;
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-22']);
});

test('Massive: a real fall of 40% is accepted after one new download', async () => {
  const clock = fakeClock();
  let open = false; // the range does not have the new day yet, the daily summary does
  const { massive, calls } = massiveSetup(clock, {
    special: { '2026-12-22': [bar('AAA', 105)] },
    answer: (p) => (!open && p.includes('/range/') && p.endsWith('/2026-12-22') ? reply({}, 403) : null),
  });
  await massive.history('AAA');
  clock.set('2026-12-23T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-21']);
  open = true;
  clock.set('2026-12-23T05:00:00Z');
  const candles = await massive.history('AAA');
  assert.equal(candles.at(-1).close, 105);
  assert.equal(calls.filter((p) => p.includes('/range/')).length, 3); // first download, then refused and fallback once
});

test('Massive: the week-old history is downloaded again, and an old copy covers a passing failure', async () => {
  const clock = fakeClock();
  let status = 200;
  const { massive, calls } = massiveSetup(clock, { answer: () => (status === 200 ? null : reply({}, status)) });
  await massive.history('AAA');
  for (const day of ['24', '26', '29']) { clock.set(`2026-12-${day}T03:00:00Z`); await massive.history('AAA'); }
  assert.match(calls.at(-1), /stocks/);
  clock.set('2026-12-30T03:00:00Z');
  await massive.history('AAA');
  assert.match(calls.at(-1), /range/);
  status = 500;
  clock.set('2026-12-31T03:00:00Z');
  assert.deepEqual(tail(await massive.history('AAA'), 1), ['2026-12-29']);
  clock.set('2027-01-20T03:00:00Z');
  await assert.rejects(massive.history('AAA'), { kind: 'other' });
});

test('Massive: prices are asked for adjusted to splits, in both kinds of request', async () => {
  const clock = fakeClock();
  const urls = [];
  const cache = createCache({ backend: memoryBackend(), now: clock.now });
  const client = createClient({ name: 'Massive', base: 'https://m.test', getKey: () => 'k', auth: () => ({}), queue: freeQueue(), fetchImpl: async (u) => {
    urls.push(new URL(u));
    return reply({ results: [{ T: 'AAA', t: utc('2026-12-21T05:00:00Z'), o: 9, h: 9, l: 9, c: 9, v: 1 }] });
  } });
  const massive = createMassive({ client, cache, now: clock.now });
  await massive.history('AAA');
  clock.set('2026-12-23T03:00:00Z');
  await massive.history('AAA');
  assert.deepEqual(urls.map((u) => [u.pathname.includes('grouped'), u.searchParams.get('adjusted')]), [[false, 'true'], [true, 'true']]);
});

const NOW = utc('2026-12-22T15:00:00Z') / 1000; // Tuesday; the last saved close is Monday's 175
const lastClose = async (market) => (await market.getPriceHistory('AAA')).at(-1).close;

test('live market: a price from after a split is not combined with prices from before it', async () => {
  let split = false;
  const market = liveSetup({ answer: (p) => (split && p.includes('/range/') ? reply({}, 500) : null) });
  const old = await lastClose(market);
  market.clock.set('2026-12-22T17:00:00Z');
  Object.assign(market.quote, { c: 18, pc: old / 10, t: NOW });
  split = true;
  const i = await market.getAnalysisInputs('AAA');
  assert.deepEqual(i.candles, []);
  assert.deepEqual(i.missing.map((m) => [m.part, m.kind]), [['history', 'split']]);
  assert.match(i.missing[0].reason, /פוצלה/);
  assert.equal(score(i).indicators, null);
  await assert.rejects(market.getPriceHistory('AAA'), { kind: 'split' }); // other screens too
});

test('live market: history that is still from before the split after a new download is refused, once an hour', async () => {
  const market = liveSetup();
  const old = await lastClose(market);
  market.clock.set('2026-12-22T17:00:00Z');
  Object.assign(market.quote, { c: 18, pc: old / 10, t: NOW });
  market.calls.length = 0;
  for (let n = 0; n < 3; n++) assert.equal((await market.getAnalysisInputs('AAA')).missing[0].kind, 'split');
  assert.equal(market.calls.length, 1);
});

test('live market: a real fall of 40% in a day keeps its history, with one new download', async () => {
  const market = liveSetup();
  const old = await lastClose(market);
  market.clock.set('2026-12-22T17:00:00Z');
  Object.assign(market.quote, { c: old * 0.6, pc: old, t: NOW });
  market.calls.length = 0;
  for (const time of ['17:00', '17:30', '19:30']) {
    market.clock.set(`2026-12-22T${time}:00Z`);
    const i = await market.getAnalysisInputs('AAA');
    assert.deepEqual(i.missing, []);
    assert.ok(i.candles.length > 500);
  }
  assert.equal(market.calls.length, 1);
});

/** AAA on the day of a 10:1 split. Massive gives the old prices until `adjusted`. */
function splitDay(now, { closed = [] } = {}) {
  const state = { adjusted: false };
  const old = (d) => 180 + (utc(`${d}T00:00:00Z`) % 7) / 10;
  const market = liveSetup({ answer: (p) => {
    const [, from, to] = /ticker\/AAA\/range\/1\/day\/([\d-]+)\/([\d-]+)$/.exec(p) ?? [];
    const day = /stocks\/([\d-]+)$/.exec(p)?.[1];
    if (closed.includes(to ?? day)) return reply({}, 403);
    if (day) return reply({ results: day === '2026-11-26' ? [] : [bar('AAA', 18)] });
    if (!to) return null;
    const close = (d) => (d >= '2026-11-27' && state.after?.(d) ? 18 : state.adjusted ? old(d) / 10 : old(d));
    return reply({ results: weekdaysBetween(from, to).filter((d) => d !== '2026-11-26').map((d) => ({ t: utc(`${d}T05:00:00Z`), o: close(d), h: close(d), l: close(d), c: close(d), v: 1 })) });
  } });
  market.clock.set(now);
  Object.assign(market.quote, { c: 18, pc: 18, t: utc(now) / 1000 });
  return Object.assign(market, { state });
}
const kinds = (i) => i.missing.map((m) => [m.part, m.kind]);

test('live market: a split on the day after a holiday is noticed, and repairs itself the same evening', async () => {
  const market = splitDay('2026-11-27T16:00:00Z'); // Friday; the last close is Wednesday's
  for (let n = 0; n < 3; n++) {
    const i = await market.getAnalysisInputs('AAA');
    assert.deepEqual([i.candles, kinds(i)], [[], [['history', 'split']]]);
  }
  assert.equal(market.calls.filter((p) => p.includes('/range/')).length, 1);
  Object.assign(market.state, { adjusted: true, after: (d) => d >= '2026-11-27' });
  market.clock.set('2026-11-28T02:00:00Z');
  const i = await market.getAnalysisInputs('AAA');
  assert.deepEqual(kinds(i), []);
  assert.equal(i.candles.at(-1).date, '2026-11-27');
  assert.ok(i.candles.every((c) => c.close < 20));
});

test('live market: a split is noticed when yesterday is refused, and is accepted within the hour after Massive adjusts', async () => {
  const market = splitDay('2026-12-22T16:00:00Z', { closed: ['2026-12-21'] }); // the last close is Friday's
  assert.deepEqual(kinds(await market.getAnalysisInputs('AAA')), [['history', 'split']]);
  market.state.adjusted = true;
  const before = market.calls.length;
  await market.getAnalysisInputs('AAA');
  assert.equal(market.calls.length, before); // not on every call
  market.clock.set('2026-12-22T17:05:00Z');
  const i = await market.getAnalysisInputs('AAA');
  assert.deepEqual(kinds(i), []);
  assert.ok(i.candles.length > 400 && i.candles.every((c) => c.close < 20));
});

test('live market: a real fall of 40% after a holiday keeps its history', async () => {
  const market = splitDay('2026-11-27T16:00:00Z');
  const last = (await market.getPriceHistory('AAA')).at(-1);
  assert.equal(last.date, '2026-11-25');
  Object.assign(market.quote, { c: last.close * 0.6, pc: last.close });
  const i = await market.getAnalysisInputs('AAA');
  assert.deepEqual(kinds(i), []);
  assert.ok(i.candles.length > 400);
});

test('live market: without a previous close nothing was compared, so the history is held back and checked again', async () => {
  const market = splitDay('2026-12-22T16:00:00Z');
  market.quote.pc = 0;
  assert.deepEqual(kinds(await market.getAnalysisInputs('AAA')), [['history', 'split']]);
  market.state.adjusted = true;
  market.clock.set('2026-12-22T17:05:00Z');
  assert.deepEqual(kinds(await market.getAnalysisInputs('AAA')), []); // the day was not marked as checked
});

test('live market: the history alone is compared with the last price a screen showed', async () => {
  const market = splitDay('2026-12-22T16:00:00Z');
  await market.getQuote('AAA');
  await assert.rejects(market.getPriceHistory('AAA'), { kind: 'split' });
});

test('dates: the exchange holidays, with the days they move to', () => {
  const closed = ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
    '2027-03-26', '2027-06-18', '2027-07-05', '2027-12-24'];
  assert.deepEqual(weekdaysBetween('2025-12-31', '2026-12-31').filter(isHoliday), closed.slice(0, 10));
  for (const d of closed) assert.equal(isHoliday(d), true, d);
  for (const d of ['2021-12-31', '2027-12-31', '2026-05-18', '2026-11-27']) assert.equal(isHoliday(d), false, d);
});

const historyLine = (i) => i.missing.filter((m) => m.part === 'history').map((m) => [m.kind, m.reason.replace(/[\u2066\u2069]/g, '')]);

test('live market: an old saved history is used, and its last day is reported', async () => {
  let down = false;
  const market = liveSetup({ answer: () => (down ? reply({}, 500) : null) });
  market.clock.set('2026-12-22T15:00:00Z');
  await market.getPriceHistory('AAA');
  down = true;
  market.clock.set('2026-12-31T15:00:00Z');
  Object.assign(market.quote, { c: 180, pc: 178, t: utc('2026-12-31T15:00:00Z') / 1000 });
  const i = await market.getAnalysisInputs('AAA');
  assert.equal(i.candles.at(-1).date, '2026-12-21');
  assert.equal(historyLine(i).length, 1);
  assert.equal(historyLine(i)[0][0], 'stale');
  assert.match(historyLine(i)[0][1], /21\.12\.2026/);
  down = false;
  assert.deepEqual(historyLine(await market.getAnalysisInputs('AAA')), []);
});

test('live market: weekends, holidays and a newest day that is not out yet are not reported as old history', async () => {
  const cases = [ // saved at, looked at, days without prices, does Massive fail meanwhile
    ['2026-12-19T03:00:00Z', '2026-12-21T15:00:00Z', [], true], // Monday morning
    ['2026-12-25T03:00:00Z', '2026-12-28T15:00:00Z', ['2026-12-25'], false], // Monday after a Friday holiday
    ['2026-12-25T03:00:00Z', '2026-12-28T15:00:00Z', ['2026-12-25'], true],
    ['2026-12-25T03:00:00Z', '2026-12-29T02:00:00Z', ['2026-12-25', '2026-12-28'], false], // that evening, Monday still late
    ['2026-11-26T03:00:00Z', '2026-11-27T15:00:00Z', ['2026-11-26'], true], // the day after Thanksgiving
    ['2026-12-22T15:00:00Z', '2026-12-23T02:00:00Z', ['2026-12-22'], false], // Tuesday evening, still late
  ];
  for (const [saved, at, empty, fails] of cases) {
    let down = false;
    const market = liveSetup({ answer: (p) => (down ? reply({}, 500) : empty.some((d) => p.endsWith(`/stocks/${d}`)) ? reply({ resultsCount: 0 }) : null) });
    market.clock.set(saved);
    await market.getPriceHistory('AAA');
    down = fails;
    market.clock.set(at);
    assert.deepEqual(historyLine(await market.getAnalysisInputs('AAA')), [], at);
  }
});

test('live market: one refused day is normal, two are reported, and a day Massive failed to answer about is too', async () => {
  let status = (d) => (d === '2026-12-22' ? 403 : 0);
  const market = liveSetup({ answer: (p) => { const s = status(p.slice(-10)); return s ? reply({}, s) : null; } });
  await market.getPriceHistory('AAA');
  market.clock.set('2026-12-23T15:00:00Z');
  assert.deepEqual(historyLine(await market.getAnalysisInputs('AAA')), []);
  market.clock.set('2026-12-24T15:00:00Z');
  assert.match(historyLine(await market.getAnalysisInputs('AAA'))[0][1], /21\.12\.2026/);
  status = (d) => (d >= '2026-12-23' ? 500 : 0);
  market.clock.set('2026-12-24T17:00:00Z');
  assert.match(historyLine(await market.getAnalysisInputs('AAA'))[0][1], /22\.12\.2026/);
});

test('live market: a failed profile is a line in "missing", not the end of the analysis', async () => {
  const market = liveSetup({ m: false, fail: { '/stock/profile2': 500 } });
  const i = await market.getAnalysisInputs('AAA');
  assert.equal(i.quote.currentPrice, 180);
  assert.deepEqual(i.missing.slice(0, 1).map((m) => [m.part, m.kind]), [['profile', 'other']]);
  assert.ok(i.incomeStatements.length > 0);
  assert.equal(i.profile.name, 'AAA');
  const both = await liveSetup({ fail: { '/stock/profile2': 500 }, answer: (p) => (p.includes('/reference/') ? reply({}, 500) : null) }).getAnalysisInputs('AAA');
  assert.equal(both.missing[0].part, 'profile');
  assert.ok(both.candles.length > 0);
});

test('live market: without a company profile the type is unknown until Massive answers', async () => {
  const alone = await liveSetup({ m: false }).getAnalysisInputs('BBB');
  assert.equal(alone.profile.isEtf, null);
  assert.deepEqual([alone.missing[0].part, alone.missing[0].kind], ['type', 'noKey']);

  let release;
  const slow = new Promise((r) => { release = r; });
  const market = liveSetup({ details: { BBB: { type: 'ETF' }, CCC: { type: 'CS' }, DDD: {} }, answer: (p) => (p.includes('/reference/') ? slow : null) });
  await market.getPriceHistory('BBB');
  const quick = await market.getQuickInputs('BBB'); // resolves although Massive has not answered
  assert.equal(quick.profile.isEtf, null);
  assert.equal(quick.missing[0].part, 'type');
  assert.equal((await market.getProfile('BBB')).isEtf, null);
  release(null);
  for (const [ticker, isEtf] of [['CCC', false], ['DDD', null]]) {
    const i = await liveSetup({ details: { CCC: { type: 'CS' }, DDD: {} } }).getAnalysisInputs(ticker);
    assert.equal(i.profile.isEtf, isEtf, ticker);
    assert.equal(i.missing.some((m) => m.part === 'type'), isEtf === null);
  }
});

test('client: requests that wait stop when the key is refused, and a successful check clears the refusal', async () => {
  const clock = fakeClock();
  let status = 401, sent = 0;
  const client = createClient({
    name: 'X', base: 'https://x.test', getKey: () => 'k', auth: () => ({}),
    queue: createQueue({ limits: [{ count: 5, ms: 61000 }], now: clock.now, later: clock.later }),
    fetchImpl: async () => { sent++; return reply({}, status); },
  });
  const kinds = [];
  for (let n = 0; n < 20; n++) client.get('/a').catch((e) => kinds.push(e.kind));
  await clock.advance(0); // no minute has passed
  assert.equal(sent, 5);
  assert.deepEqual(kinds, Array(20).fill('badKey'));
  assert.equal(client.status().waiting, 0);
  status = 200;
  const check = client.tryKey('k', '/a');
  await clock.advance(61000);
  await check;
  assert.equal(client.status().problem, null);
  const again = client.get('/a');
  await clock.advance(61000);
  await again;
});

test('client: checking a key counts in the limit, and its "too many" pauses everyone', async () => {
  const clock = fakeClock();
  const log = memoryLog();
  let status = 200, sent = 0;
  const make = () => createClient({
    name: 'X', base: 'https://x.test', getKey: () => 'k', auth: () => ({}),
    queue: createQueue({ limits: [{ count: 5, ms: 61000 }], log, now: clock.now, later: clock.later }),
    fetchImpl: async () => { sent++; return reply({}, status); },
  });
  const client = make();
  for (let n = 0; n < 5; n++) client.get('/a');
  const check = client.tryKey('new', '/a');
  await clock.advance(1000);
  assert.equal(sent, 5);
  await clock.advance(61000);
  await check;
  assert.equal(sent, 6);
  status = 429;
  await assert.rejects(client.tryKey('new', '/a'), { kind: 'quota' });
  status = 200; sent = 0;
  const other = make().get('/a'); // a second tab
  await clock.advance(60000);
  assert.equal(sent, 0);
  await clock.advance(2000);
  await other;
  assert.equal(sent, 1);
});

test('queue: send times and the pause are kept in the browser, and an older saved form is still read', async () => {
  const clock = fakeClock();
  const saved = new Map([['log', JSON.stringify([1, 2, clock.now() - 10])]]);
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  try {
    const make = () => createQueue({ limits: [{ count: 3, ms: 61000 }], log: browserLog('log'), now: clock.now, later: clock.later });
    const sent = [];
    make().turn().then(() => sent.push('a'));
    make().turn().then(() => sent.push('b'));
    make().turn().then(() => sent.push('c')); // the fourth, counting the one that was saved
    await clock.advance(0);
    assert.deepEqual(sent, ['a', 'b']);
    await clock.advance(61000);
    assert.equal(sent.length, 3);
    await clock.advance(61000);
    make().pause(61000);
    make().turn().then(() => sent.push('d'));
    await clock.advance(60000);
    assert.equal(sent.length, 3);
    await clock.advance(1001);
    assert.equal(sent.length, 4);
    clock.set('2026-12-20T00:00:00Z'); // the device clock went back two days
    make().turn().then(() => sent.push('e'));
    await clock.advance(0);
    assert.equal(sent.length, 5);
  } finally { delete globalThis.localStorage; }
});

test('cache: a saved value is used while it is young, and an old one only when loading fails', async () => {
  const clock = fakeClock();
  const cache = createCache({ backend: memoryBackend(), now: clock.now });
  let n = 0, broken = false;
  const get = () => cache.through('k', DAY, async () => { if (broken) throw new Error('down'); return ++n; });
  assert.deepEqual([await get(), await get()], [1, 1]);
  clock.set('2026-12-24T15:00:00Z');
  assert.equal(await get(), 2);
  broken = true;
  clock.set('2026-12-27T15:00:00Z');
  assert.equal(await get(), 2);
  clock.set('2027-01-20T15:00:00Z');
  await assert.rejects(get());
});

test('Finnhub: every percent that is scored becomes a fraction, and a past report date is not "next"', () => {
  const f = toFundamentals({ metric: { roeTTM: 30, dividendYieldIndicatedAnnual: 2.5, revenueGrowthTTMYoy: 9, grossMarginTTM: 45, roaTTM: 12 } }, 50);
  assert.deepEqual([f.keyMetrics.roe, f.ratios.dividendYield, f.growthFallback.revenueGrowthYoy, f.ratios.grossMargin, f.keyMetrics.roa], [0.3, 0.025, 0.09, 0.45, 0.12]);
  const next = (...dates) => toNextEarnings({ earningsCalendar: dates.map((date) => ({ date })) }, '2026-12-22');
  assert.equal(next('2026-10-28'), null);
  assert.deepEqual(next('2026-10-28', '2027-01-28', '2026-12-24'), { date: '2026-12-24', daysUntil: 2 });
});
