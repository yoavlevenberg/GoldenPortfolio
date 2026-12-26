/** US market days. Everything is in New York time, whatever the device says. */
const DAY = 86400000;
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function newYork(ms) {
  const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

export const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const isWeekend = (iso) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

export function previousWeekday(iso) {
  let d = shift(iso, -1);
  while (isWeekend(d)) d = shift(d, -1);
  return d;
}

/**
 * The last day whose closing prices the free plan already serves. Massive
 * publishes a day at 20:15 New York time; 20:30 leaves a margin. Holidays are
 * not known here: such a day comes back empty, and so does a day that is late.
 */
export function latestSession(ms) {
  const { date, minutes } = newYork(ms);
  return !isWeekend(date) && minutes >= 20 * 60 + 30 ? date : previousWeekday(date);
}

/** Weekdays after `from`, up to and including `to`. */
export function weekdaysBetween(from, to) {
  const out = [];
  for (let d = shift(from, 1); d <= to; d = shift(d, 1)) if (!isWeekend(d)) out.push(d);
  return out;
}
