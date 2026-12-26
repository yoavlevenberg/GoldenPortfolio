/**
 * Number formatting for a right-to-left page.
 *
 * A minus or dollar sign inside a Hebrew sentence jumps to the wrong side of
 * its number unless the number is isolated, so every formatter returns the
 * value wrapped in left-to-right isolate marks.
 */
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const DASH = '—';
const ltr = (s) => `\u2066${s}\u2069`;
const group = (v, digits) =>
  v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const signOf = (text, v, signed) => (v < 0 ? '-' : signed && Number(text.replace(/,/g, '')) !== 0 ? '+' : '');

/** 1234.5 → $1,234.50 */
export function usd(v, { digits = 2, signed = false } = {}) {
  if (!isNum(v)) return DASH;
  const text = group(Math.abs(v), digits);
  return ltr(`${signOf(text, v, signed)}$${text}`);
}

/** 0.123 → 12.3% (the input is a fraction) */
export function pct(v, { digits = 1, signed = false } = {}) {
  if (!isNum(v)) return DASH;
  const text = group(Math.abs(v) * 100, digits);
  const zero = Number(text.replace(/,/g, '')) === 0;
  return ltr(`${zero ? '' : signOf(text, v, signed)}${text}%`);
}

/** A difference between two percentages is measured in points, not percent. */
export function points(v, { digits = 1 } = {}) {
  if (!isNum(v)) return DASH;
  const text = group(Math.abs(v) * 100, digits);
  return `${ltr(`${signOf(text, v, true)}${text}`)} נק' אחוז`;
}

export function num(v, digits = 2) {
  return isNum(v) ? ltr(`${v < 0 ? '-' : ''}${group(Math.abs(v), digits)}`) : DASH;
}

/** 1.2e12 → $1.20T */
export function bigUsd(v, digits = 2) {
  if (!isNum(v)) return DASH;
  const abs = Math.abs(v);
  const [div, unit] = abs >= 1e12 ? [1e12, 'T'] : abs >= 1e9 ? [1e9, 'B'] : abs >= 1e6 ? [1e6, 'M'] : [1, ''];
  return ltr(`${v < 0 ? '-' : ''}$${group(abs / div, unit ? digits : 0)}${unit}`);
}

/** 2026-12-25 → 25.12.2026 */
export function date(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? ltr(`${Number(m[3])}.${Number(m[2])}.${m[1]}`) : DASH;
}

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const daysBetween = (fromISO, toISO) =>
  Math.round((Date.parse(`${toISO}T00:00:00Z`) - Date.parse(`${fromISO}T00:00:00Z`)) / 86400000);

export const addDays = (iso, n) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
