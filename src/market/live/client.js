/** One HTTP client per provider: request limit, timeout, and errors a person can act on. */
const TIMEOUT = 20000;
const PAUSE = 61000;
const MAX_TRIES = 3;

const TEXT = {
  noKey: (n) => `צריך מפתח ${n}`,
  badKey: (n) => `המפתח של ${n} לא התקבל`,
  quota: (n) => `נגמרה המכסה של ${n} כרגע`,
  plan: (n) => `לא כלול בתוכנית שלכם ב-${n}`,
  offline: (n) => `אין חיבור ל-${n} כרגע`,
  other: (n) => `${n} החזיר שגיאה`,
  empty: (n) => `${n} לא החזיר נתונים`,
  split: (n) => `נראה שהמניה פוצלה, וההיסטוריה המעודכנת עוד לא הגיעה מ-${n}`,
};

export class ProviderError extends Error {
  constructor(kind, name) {
    super(TEXT[kind](name));
    this.name = 'ProviderError';
    this.kind = kind;
  }
}

/** @param {(key:string)=>{headers?:object, params?:object}} auth how the key is sent; only ever to `base` */
export function createClient({ name, base, auth, queue, getKey, fetchImpl = (...a) => fetch(...a) }) {
  const listeners = new Set();
  let problem = null; // what the banner shows; cleared by the next success
  let rejected = null; // a key the provider refused is not tried again
  const report = (kind) => { problem = kind; listeners.forEach((fn) => fn()); };

  async function send(path, params, key) {
    const { headers, params: extra } = auth(key);
    const query = new URLSearchParams({ ...params, ...extra }).toString();
    let res;
    try {
      res = await fetchImpl(`${base}${path}${query && `?${query}`}`, { headers, signal: AbortSignal.timeout(TIMEOUT), referrerPolicy: 'no-referrer' });
    } catch {
      throw new ProviderError('offline', name);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new ProviderError({ 401: 'badKey', 402: 'plan', 403: 'plan', 429: 'quota' }[res.status] ?? 'other', name);
    try { return await res.json(); } catch { throw new ProviderError('other', name); }
  }

  return {
    name,
    hasKey: () => Boolean(getKey()),
    /** Parsed JSON, or null when the provider does not know the thing asked for. */
    async get(path, params = {}) {
      for (let attempt = 1; ; attempt++) {
        const key = getKey();
        if (!key) throw new ProviderError('noKey', name);
        if (key === rejected) throw new ProviderError('badKey', name);
        await queue.turn(key);
        if (key === rejected) throw new ProviderError('badKey', name); // refused while this one waited
        try {
          const data = await send(path, params, key);
          if (problem) report(null);
          return data;
        } catch (e) {
          if (e.kind === 'quota') {
            queue.pause(PAUSE);
            if (attempt < MAX_TRIES) continue;
          }
          if (e.kind === 'badKey') { rejected = key; queue.drop(key, e); }
          if (e.kind !== 'plan') report(e.kind); // one closed endpoint is not a general problem
          throw e;
        }
      }
    },
    /** Checks a key, saved or not, within the same limit. Resolves if it works, throws ProviderError if not. */
    async tryKey(key, path, params = {}) {
      await queue.turn('check'); // not the key itself: a refusal elsewhere must not cancel the check
      let data;
      try { data = await send(path, params, key); } catch (e) {
        if (e.kind === 'quota') queue.pause(PAUSE);
        throw e;
      }
      if (key === rejected) {
        rejected = null;
        if (problem === 'badKey') report(null);
      }
      return data;
    },
    status: () => ({ problem, message: problem && new ProviderError(problem, name).message, ...queue.state() }),
    onChange(fn) {
      listeners.add(fn);
      const off = queue.onChange(fn);
      return () => { listeners.delete(fn); off(); };
    },
  };
}
