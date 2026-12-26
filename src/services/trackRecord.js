/** Stores what each analysis said, and later checks it against the price. */
import { USER_ID, db } from '../data/index.js';
import { market } from '../market/index.js';
import { addDays, todayISO } from '../utils/format.js';
import { buildScoreSnapshot, computeScoreTrackRecord, measureSnapshot } from '../utils/analysis/scoreTrackRecord.js';
import { gradeSnapshot, summarizeAccuracy } from '../utils/analysis/forecastGrading.js';
import { hasTemporaryGap, runAnalysis } from './analysis.js';

const REPLAY_TICKERS = ['ORVANT', 'QUILIX', 'HALVEN', 'PYRELA', 'CORVAK', 'DRAVEN', 'VOLDRA', 'TESSEL', 'MARVOK', 'NIMVEX'];
const REPLAY_DAYS_AGO = [330, 240, 160, 100, 45];

/** One snapshot per stock per day; the first of the day stays, so a score with a passing gap is not written at all. */
export async function recordSnapshot(result) {
  if (result.scores.final === null || hasTemporaryGap(result)) return;
  const snapshot = buildScoreSnapshot({ userId: USER_ID, ticker: result.ticker, result, dateISO: result.asOf });
  await db.transaction((c) => {
    const exists = c.Score_Snapshot.some((s) => s.ticker_symbol === snapshot.ticker_symbol && s.snapshot_date === snapshot.snapshot_date);
    if (!exists) c.Score_Snapshot.push({ id: db.newId(), created_date: new Date().toISOString(), ...snapshot });
  });
}

/** The previous score of a stock, to show what changed. */
export async function previousSnapshot(ticker, beforeISO) {
  const rows = await db.entities.Score_Snapshot.filter({ ticker_symbol: ticker }, '-snapshot_date');
  return rows.find((s) => s.snapshot_date < beforeISO) ?? null;
}

let replaying = null;
/**
 * A new demo has no past, so the engine is run on past dates with only the
 * data that existed then. Nothing is written by hand: misses stay misses.
 */
export function ensureDemoHistory() {
  replaying ??= replay().finally(() => { replaying = null; });
  return replaying;
}

async function replay() {
  if (!market.isDemo) return;
  if ((await db.entities.Score_Snapshot.filter({ replayed: true }, undefined, 1)).length > 0) return;
  const rows = [];
  for (const daysAgo of REPLAY_DAYS_AGO) {
    for (const ticker of REPLAY_TICKERS) {
      const result = await runAnalysis(ticker, { asOf: addDays(todayISO(), -daysAgo), paths: 600 });
      rows.push({ ...buildScoreSnapshot({ userId: USER_ID, ticker, result, dateISO: result.asOf }), replayed: true });
      await new Promise((r) => setTimeout(r)); // let the page breathe
    }
  }
  await db.transaction((c) => {
    c.Score_Snapshot.push(...rows.map((r) => ({ id: db.newId(), created_date: new Date().toISOString(), ...r })));
  });
}

export async function getTrackRecord() {
  await ensureDemoHistory();
  const snapshots = await db.entities.Score_Snapshot.filter({ user_id: USER_ID }, 'snapshot_date');
  const tickers = [...new Set(snapshots.map((s) => s.ticker_symbol))];
  const [marketCandles, ...histories] = await Promise.all([market.market.ticker, ...tickers].map((t) => market.getPriceHistory(t).catch(() => null)));
  const byTicker = Object.fromEntries(tickers.map((t, i) => [t, histories[i]]));
  const measured = snapshots.map((s) => measureSnapshot(s, byTicker[s.ticker_symbol], marketCandles));
  return {
    d30: computeScoreTrackRecord(measured, 30),
    d90: computeScoreTrackRecord(measured, 90),
    accuracy: summarizeAccuracy(snapshots.flatMap((s) => gradeSnapshot(s, byTicker[s.ticker_symbol]))),
    snapshots: snapshots.length,
  };
}
