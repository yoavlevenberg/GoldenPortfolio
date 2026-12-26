/** Weekdays on which the New York exchange is closed. One-off closures are not known here. */
import { shift } from './dates.js';

const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
/** The n-th given weekday of a month. */
const nth = (year, month, day, n) => {
  const first = `${year}-${month}-01`;
  return shift(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7);
};
/** A holiday on a Sunday moves to Monday, and one on a Saturday to Friday. */
const observed = (iso) => shift(iso, { 0: 1, 6: -1 }[weekday(iso)] ?? 0);

function easter(y) { // the anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

const holidays = (y) => [
  weekday(`${y}-01-01`) === 6 ? null : observed(`${y}-01-01`), // on a Saturday it is not moved into the old year
  nth(y, '01', 1, 3), nth(y, '02', 1, 3), shift(easter(y), -2),
  shift(nth(y, '06', 1, 1), -7), // the last Monday of May
  observed(`${y}-06-19`), observed(`${y}-07-04`), nth(y, '09', 1, 1), nth(y, '11', 4, 4), observed(`${y}-12-25`),
];

export const isHoliday = (iso) => holidays(Number(iso.slice(0, 4))).includes(iso);
