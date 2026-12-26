/** Days when Massive's long history is late: not adjusted to a split yet, or without a quiet stock's last days. All answers are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../src/market/live/queue.js';
import { createClient } from '../src/market/live/client.js';
import { createCache, memoryBackend } from '../src/market/live/cache.js';
import { latestSession, shift, weekdaysBetween } from '../src/market/live/dates.js';
import { isHoliday } from '../src/market/live/holidays.js';
import { createMassive } from '../src/market/live/massive.js';
import { createFinnhub } from '../src/market/live/finnhub.js';
import { createLiveMarket } from '../src/market/live/index.js';

const utc = (iso) => Date.parse(iso);
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const bar = (c) => ({ o: c, h: c, l: c, c, v: 5 });

/** One stock, AAA, and ZZZ that never moves. `price(day)` is its close, or null on a day without trades; `status(day)` is what Massive answers about a day. */
function setup({ price = () => 180, status = () => 200, late = () => false } = {}) {
  const s = { price, status, late, calls: [], quote: {}, t: 0 };
  const now = () => s.t;
  const out = (d) => d <= latestSession(s.t) && !isHoliday(d) && !s.late(d);
  const client = (name, fetchImpl) => createClient({ name, base: 'https://x.test', getKey: () => 'k', auth: () => ({}), queue: createQueue({ limits: [{ count: 1e6, ms: 1000 }] }), fetchImpl });
  const massiveClient = client('Massive', async (url) => {
    const p = new URL(url).pathname;
    const [, ticker, from, to] = /ticker\/(AAA|ZZZ)\/range\/1\/day\/([\d-]+)\/([\d-]+)$/.exec(p) ?? [];
    const day = to ?? /stocks\/([\d-]+)$/.exec(p)?.[1];
    if (!day) return reply({}, 404);
    s.calls.push(to ? 'range' : day);
    if (s.status(day, to) !== 200) return reply({}, s.status(day, to));
    const close = (d) => (ticker === 'ZZZ' ? 9 : s.price(d));
    if (to) return reply({ results: weekdaysBetween(shift(from, -1), to).filter((d) => out(d) && close(d)).map((d) => ({ t: utc(`${d}T05:00:00Z`), ...bar(close(d)) })) });
    return reply({ results: out(day) ? [{ T: 'ZZZ', ...bar(9) }, ...(s.price(day) ? [{ T: 'AAA', ...bar(s.price(day)) }] : [])] : [] });
  });
  const finnhubClient = client('Finnhub', async (url) => {
    const { pathname } = new URL(url);
    if (pathname === '/quote') return reply(s.quote);
    return pathname === '/stock/profile2' ? reply({ name: 'Alpha Test', finnhubIndustry: 'Technology', currency: 'USD' }) : reply({}, 500);
  });
  const cache = createCache({ backend: memoryBackend(), now });
  s.massive = createMassive({ client: massiveClient, cache, now });
  s.market = createLiveMarket({ finnhub: createFinnhub({ client: finnhubClient, cache, now }), massive: s.massive });
  /** Opens the analysis: the last closes, what is said about the history, and the requests it took. */
  s.look = async (at, c, pc, traded = at) => {
    s.t = utc(at);
    s.quote = { c, pc, t: utc(traded) / 1000 };
    s.calls.length = 0;
    const i = await s.market.getAnalysisInputs('AAA');
    return { closes: i.candles.slice(-3).map((x) => x.close), said: i.missing.filter((m) => m.part === 'history').map((m) => m.kind), calls: [...s.calls] };
  };
  return s;
}

const CLOSE = '2026-12-22T21:00:00Z'; // Tuesday 22 December, the day of the split or the fall
const EVENING = '2026-12-23T02:00:00Z';
const HELD = { closes: [], said: ['split'] };
/** 10:1. Until `adjusted`, the days before the split keep the old price. */
const splitStock = (day = '2026-12-22') => {
  const s = setup({ price: (d) => (d >= day || s.adjusted ? 18 : 180) });
  return s;
};

test('late split: refused during the day, still refused that evening, and repaired at the first check after Massive adjusts', async () => {
  const s = splitStock();
  assert.deepEqual(await s.look('2026-12-22T16:00:00Z', 18.2, 18), { ...HELD, calls: ['range'] });
  assert.deepEqual(await s.look(EVENING, 18, 18.1, CLOSE), { ...HELD, calls: ['range'] });
  for (let n = 0; n < 3; n++) assert.deepEqual(await s.look('2026-12-23T02:30:00Z', 18, 18.1, CLOSE), { ...HELD, calls: [] });
  assert.equal(await s.massive.savedHistory('AAA'), null); // the screens that only read what is saved
  await assert.rejects(s.market.getPriceHistory('AAA'), { kind: 'split' });
  assert.deepEqual(await s.look('2026-12-23T16:00:00Z', 18.3, 18), { ...HELD, calls: ['range'] }); // the day after
  s.adjusted = true;
  assert.deepEqual(await s.look('2026-12-23T16:40:00Z', 18.3, 18), { ...HELD, calls: [] });
  assert.deepEqual(await s.look('2026-12-23T17:05:00Z', 18.3, 18), { closes: [18, 18, 18], said: [], calls: ['range'] });
  assert.deepEqual(await s.look('2026-12-24T03:00:00Z', 18, 18.1, '2026-12-23T21:00:00Z'), { closes: [18, 18, 18], said: [], calls: ['2026-12-23'] });
});

test('late split: noticed when the stock is opened only that evening', async () => {
  const s = splitStock();
  assert.deepEqual((await s.look('2026-12-22T14:00:00Z', 180, 179, '2026-12-21T21:00:00Z')).said, []);
  assert.deepEqual(await s.look(EVENING, 18, 18.1, CLOSE), { ...HELD, calls: ['2026-12-22', 'range'] });
  assert.deepEqual(await s.look('2026-12-23T02:30:00Z', 18, 18.1, CLOSE), { ...HELD, calls: [] });
  s.adjusted = true;
  assert.deepEqual(await s.look('2026-12-23T03:05:00Z', 18, 18.1, CLOSE), { closes: [18, 18, 18], said: [], calls: ['range'] });
});

test('late split: noticed when the stock is opened for the first time ever that evening, also after a holiday', async () => {
  const s = splitStock('2026-11-27'); // the day after Thanksgiving
  assert.deepEqual(await s.look('2026-11-28T02:00:00Z', 18, 18.1, '2026-11-27T18:00:00Z'), { ...HELD, calls: ['range'] });
});

test('late split: a reverse split too', async () => {
  const s = setup({ price: (d) => (d >= '2026-12-22' ? 50 : 5) });
  assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 50, 51)).said, ['split']);
  assert.deepEqual((await s.look(EVENING, 50, 51, CLOSE)).said, ['split']);
});

test('late split: a failed download is a split line, not the old history', async () => {
  const s = splitStock();
  await s.look('2026-12-22T16:00:00Z', 18.2, 18);
  s.status = () => 500;
  assert.deepEqual((await s.look(EVENING, 18, 18.1, CLOSE)).said, ['split']);
});

test('late split: the history is held back for a week at most, even when the price never moves on', async () => {
  for (const halted of [false, true]) {
    const s = splitStock();
    const quote = halted ? [18, 18.1, CLOSE] : [18.2, 18];
    if (halted) s.price = (d) => (d > '2026-12-22' ? null : d === '2026-12-22' ? 18 : 180); // its last price keeps proving the same close
    await s.look('2026-12-22T16:00:00Z', 18.2, 18);
    assert.deepEqual((await s.look('2026-12-28T16:00:00Z', ...quote)).said, ['split']);
    const after = await s.look('2026-12-29T16:05:00Z', ...quote);
    assert.deepEqual([after.said, after.closes], [[], halted ? [180, 180, 18] : [18, 18, 18]]);
    assert.ok(after.calls.length <= 2);
    assert.deepEqual((await s.look('2026-12-30T16:05:00Z', ...quote)).said, []);
  }
});

test('a real fall in one day is kept, whether it was seen during the day or only that evening', async () => {
  const fall = () => setup({ price: (d) => (d >= '2026-12-22' ? 108 : 180) });
  const s = fall();
  await s.look('2026-12-21T16:00:00Z', 180, 180);
  assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 110, 180)).said, []);
  assert.deepEqual(await s.look(EVENING, 108, 180, CLOSE), { closes: [180, 180, 108], said: [], calls: ['2026-12-22'] });

  const e = fall();
  await e.look('2026-12-22T14:00:00Z', 180, 179, '2026-12-21T21:00:00Z');
  assert.deepEqual(await e.look(EVENING, 108, 180, CLOSE), { closes: [180, 180, 108], said: [], calls: ['2026-12-22', 'range'] });
  assert.deepEqual(await e.look('2026-12-23T03:30:00Z', 108, 180, CLOSE), { closes: [180, 180, 108], said: [], calls: [] });
  // Before the next open a provider may already give the last close as the previous one. That proves nothing.
  assert.deepEqual((await e.look('2026-12-23T13:00:00Z', 108, 108, CLOSE)).said, []);
});

test('a real fall over two days is kept, also when its first day was refused', async () => {
  const price = (d) => (d >= '2026-12-22' ? 70 : d >= '2026-12-21' ? 108 : 180);
  const s = setup({ price });
  assert.deepEqual((await s.look('2026-12-21T16:00:00Z', 108, 180)).said, []);
  assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 70, 108)).said, []);
  assert.deepEqual(await s.look(EVENING, 70, 108, CLOSE), { closes: [180, 108, 70], said: [], calls: ['2026-12-22'] });

  let refused = true;
  const r = setup({ price, status: (d) => (refused && d === '2026-12-21' ? 403 : 200) });
  assert.deepEqual((await r.look('2026-12-22T16:00:00Z', 70, 108)).said, ['split']); // 180 and 108 cannot be told from a split
  refused = false;
  assert.deepEqual((await r.look('2026-12-22T17:05:00Z', 70, 108)).said, []); // back at the first check, not after a week
  assert.deepEqual((await r.look(EVENING, 70, 108, CLOSE)).closes, [180, 108, 70]);
});

test('a real fall after a holiday is kept', async () => {
  const s = setup({ price: (d) => (d >= '2026-11-27' ? 108 : 180) });
  assert.deepEqual((await s.look('2026-11-27T16:00:00Z', 108.5, 180)).said, []);
  assert.deepEqual((await s.look('2026-11-28T02:00:00Z', 108, 180, '2026-11-27T18:00:00Z')).closes, [180, 180, 108]);
});

test('without a previous close a real fall is held back only until that evening', async () => {
  const s = setup({ price: (d) => (d >= '2026-12-22' ? 108 : 180) });
  assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 108.5, 0)).said, ['split']);
  assert.deepEqual((await s.look(EVENING, 108, 0, CLOSE)).closes, [180, 180, 108]);
});

test('a wrong previous close, or a price from before the split, does not hide a good history', async () => {
  const s = setup();
  assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 181, 18)).said, []);
  assert.deepEqual((await s.look(EVENING, 180, 18, CLOSE)).said, []);

  for (const refused of [null, '2026-12-21']) { // a screen left open since Monday, and a history adjusted meanwhile
    const old = splitStock();
    old.adjusted = true;
    old.status = (d) => (d === refused ? 403 : 200);
    old.t = utc('2026-12-21T16:00:00Z');
    old.quote = { c: 180, pc: 179, t: old.t / 1000 };
    await old.market.getQuote('AAA');
    old.t = utc('2026-12-22T14:00:00Z');
    await assert.rejects(old.market.getPriceHistory('AAA'), { kind: 'split' }); // for as long as that price stands there
    assert.deepEqual((await old.look('2026-12-22T16:00:00Z', 18.2, 18)).said, []);
  }
});

const fallOf40 = () => setup({ price: (d) => (d >= '2026-12-22' ? 108 : 180) });

test('a real fall comes back at the first look after a wrong previous close is corrected, without a new download', async () => {
  for (const [at, calls] of [['2026-12-22T16:05:00Z', []], ['2026-12-22T18:00:00Z', []], [EVENING, ['2026-12-22']]]) {
    const s = fallOf40();
    assert.deepEqual((await s.look('2026-12-22T16:00:00Z', 110, 108)).said, ['split']);
    const traded = at === EVENING ? CLOSE : at;
    const seen = await s.look(at, 108, 180, traded);
    assert.deepEqual([seen.said, seen.closes, seen.calls], [[], at === EVENING ? [180, 180, 108] : [180, 180, 180], calls], at);
    assert.deepEqual((await s.look('2026-12-23T16:00:00Z', 109, 108)).said, []);
  }
});

test('a real fall comes back without a new download also when another stock brought the evening prices first', async () => {
  const s = fallOf40();
  await s.look('2026-12-22T16:00:00Z', 110, 108);
  await s.massive.history('ZZZ');
  s.t = utc(EVENING);
  await s.massive.history('ZZZ');
  assert.deepEqual(await s.look(EVENING, 108, 180, CLOSE), { closes: [180, 180, 108], said: [], calls: ['2026-12-22'] });
});

test('a real fall over two days: a previous close that is corrected only after the open hides the history only until then', async () => {
  const s = setup({ price: (d) => (d >= '2026-12-22' ? 70 : d >= '2026-12-21' ? 108 : 180) });
  assert.deepEqual((await s.look('2026-12-22T14:31:00Z', 70, 180)).said, ['split']);
  assert.deepEqual(await s.look('2026-12-22T14:40:00Z', 70, 108), { closes: [180, 180, 108], said: [], calls: [] });
  assert.deepEqual(await s.look(EVENING, 70, 108, CLOSE), { closes: [180, 108, 70], said: [], calls: ['2026-12-22'] });
});

test('after the close, a previous close that is really the close of that day does not mark the history', async () => {
  const kept = [[180, 180, 108], []];
  const looks = [ // when, the price, and the time it carries
    ['2026-12-22T21:30:00Z', 108.01, '2026-12-22T21:30:00Z'], // 16:30, the day itself is not out yet
    [EVENING, 108.01, CLOSE],
    ['2026-12-23T13:00:00Z', 108.01, CLOSE], // 08:00 the next morning
    ['2026-12-23T13:00:00Z', 105, CLOSE], // the same, with a price that already moved
  ];
  for (const [at, c, traded] of looks) {
    const s = fallOf40();
    await s.look('2026-12-22T14:00:00Z', 180, 179, '2026-12-21T21:00:00Z');
    const seen = await s.look(at, c, 108, traded);
    if (at >= EVENING) assert.deepEqual([seen.closes, seen.said], kept, `${at} ${c}`);
    const next = await s.look('2026-12-23T16:00:00Z', 109, 108);
    assert.deepEqual([next.closes, next.said], kept, `${at} ${c}`);
  }
});

test('late split: a quote that proves nothing does not bring the old history back', async () => {
  const s = splitStock();
  await s.look('2026-12-22T16:00:00Z', 18.2, 18);
  assert.deepEqual((await s.look('2026-12-22T16:05:00Z', 18.2, 0)).said, ['split']); // no previous close
  assert.deepEqual((await s.look('2026-12-22T16:10:00Z', 180, 179, '2026-12-21T21:00:00Z')).said, ['split']); // Monday's quote again
  assert.deepEqual((await s.look('2026-12-23T16:00:00Z', 18.3, 180)).said, ['split']); // the close of another session
  assert.deepEqual((await s.look('2026-12-23T16:05:00Z', 18.3, 18)).said, ['split']);
});

/** Trades on Mondays only. Opened on Thursday 24 December, when Tuesday and Wednesday are out. */
const THURSDAY = '2026-12-24T16:00:00Z';
const quiet = (more) => setup({ price: (d) => (new Date(d).getUTCDay() === 1 ? 180 : null), ...more });

test('quiet stock: published days without a trade in it are not reported as missing', async () => {
  const s = quiet();
  assert.deepEqual(await s.look(THURSDAY, 180, 180, '2026-12-21T21:00:00Z'), { closes: [180, 180, 180], said: [], calls: ['range', '2026-12-22'] });
  assert.deepEqual(await s.look('2026-12-24T16:30:00Z', 180, 180, '2026-12-21T21:00:00Z'), { closes: [180, 180, 180], said: [], calls: [] });
  assert.deepEqual((await s.look('2026-12-24T17:30:00Z', 180, 180, '2026-12-21T21:00:00Z')).calls, ['2026-12-23']); // only the newest day
  assert.deepEqual((await s.look('2026-12-31T16:00:00Z', 180, 180, '2026-12-28T21:00:00Z')).said, []); // a week later, a new download
});

test('quiet stock: a holiday between the days changes nothing', async () => {
  const s = quiet({ price: (d) => (d <= '2027-01-15' ? 180 : null) }); // Friday; Monday the 18th is a holiday
  const seen = await s.look('2027-01-21T02:00:00Z', 180, 180, '2027-01-15T21:00:00Z'); // Wednesday evening
  assert.deepEqual([seen.said, seen.calls], [[], ['range', '2027-01-19']]);
});

test('days that are refused, failed or not published are still reported, and asked for again', async () => {
  const cases = {
    refused: { status: (d, range) => (!range && d >= '2026-12-22' ? 403 : 200) },
    failed: { status: (d, range) => (!range && d >= '2026-12-22' ? 500 : 200) },
    unpublished: { late: (d) => d >= '2026-12-22' },
  };
  for (const [name, answers] of Object.entries(cases)) {
    const s = setup(name === 'unpublished' ? answers : { ...answers, price: quiet().price });
    const seen = await s.look(THURSDAY, 180, 180);
    assert.deepEqual([seen.said, seen.calls], [['stale'], ['range', '2026-12-22']], name);
    assert.deepEqual(await s.look('2026-12-24T16:30:00Z', 180, 180), { ...seen, calls: [] }, name);
    Object.assign(s, { status: () => 200, late: () => false, price: () => 181 });
    const later = await s.look('2026-12-24T17:30:00Z', 180, 180);
    assert.deepEqual([later.said, later.closes.slice(-2), later.calls], [[], [181, 181], ['2026-12-22', '2026-12-23']], name);
  }
});

test('a day the summary has and the long history does not is not counted as covered', async () => {
  let behind = true;
  const s = setup();
  s.price = (d) => (behind && d >= '2026-12-22' && s.calls.at(-1) === 'range' ? null : 180);
  assert.deepEqual((await s.look(THURSDAY, 180, 180)).said, ['stale']);
  behind = false;
  assert.deepEqual((await s.look('2026-12-24T17:30:00Z', 180, 180)).calls, ['2026-12-22', '2026-12-23']);
  assert.equal((await s.massive.savedHistory('AAA')).at(-1).date, '2026-12-23');
});
