/** What this browser remembers besides the portfolio: provider keys, and demo or real data. */
const KEYS = 'gp:keys';
const MODE = 'gp:mode';

export const PROVIDERS = ['finnhub', 'massive'];

function read(name) {
  try { return globalThis.localStorage?.getItem(name) ?? null; } catch { return null; }
}

function readKeys() {
  try { return JSON.parse(read(KEYS)) ?? {}; } catch { return {}; }
}

export const getKey = (provider) => readKeys()[provider] || null;
export const hasAnyKey = () => PROVIDERS.some((p) => getKey(p));

/** An empty value deletes the key. Throws where the browser blocks storage. */
export function setKey(provider, value) {
  const keys = readKeys();
  if (value?.trim()) keys[provider] = value.trim();
  else delete keys[provider];
  globalThis.localStorage.setItem(KEYS, JSON.stringify(keys));
}

/** Real data needs at least one key, so without one the app always falls back to the demo. */
export const getMode = () => (read(MODE) === 'live' && hasAnyKey() ? 'live' : 'demo');
export const setMode = (mode) => globalThis.localStorage.setItem(MODE, mode);
