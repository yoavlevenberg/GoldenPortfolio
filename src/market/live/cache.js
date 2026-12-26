/**
 * Downloaded market data, kept in this browser so a limited plan is not spent
 * twice. It lives in IndexedDB, apart from the portfolio, so a full cache can
 * never stop the portfolio from being saved.
 */
const STORE = 'cache';
const STALE_LIMIT = 14 * 86400000;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('gp-market', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => reject(r.error);
  });
}

function browserBackend() {
  let opening;
  const run = async (mode, work) => {
    const store = (await (opening ??= open())).transaction(STORE, mode).objectStore(STORE);
    return new Promise((resolve, reject) => {
      const r = work(store);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    list: (prefix) => run('readonly', (s) => s.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`))),
    clear: () => run('readwrite', (s) => s.clear()),
  };
}

export function memoryBackend() {
  const map = new Map();
  return {
    get: async (k) => structuredClone(map.get(k)),
    set: async (k, v) => { map.set(k, structuredClone(v)); },
    list: async (prefix) => [...map].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v)),
    clear: async () => map.clear(),
  };
}

export function createCache({ backend, now = Date.now } = {}) {
  const spare = memoryBackend();
  let main = backend ?? (globalThis.indexedDB ? browserBackend() : spare);
  const inflight = new Map();
  /** A browser that blocks IndexedDB still works, with memory until the tab closes. */
  const safe = async (op, ...args) => {
    try { return await main[op](...args); } catch { main = spare; return spare[op](...args); }
  };
  const share = (key, make) => {
    if (!inflight.has(key)) inflight.set(key, make().finally(() => inflight.delete(key)));
    return inflight.get(key);
  };
  return {
    get: (k) => safe('get', k),
    set: (k, v) => safe('set', k, v),
    list: (prefix) => safe('list', prefix),
    clear: () => safe('clear'),
    share,
    /** The saved value while it is younger than `ttl`; otherwise loads. If loading fails, a recent old value is better than none. */
    through: (key, ttl, load) => share(key, async () => {
      const hit = await safe('get', key);
      const age = hit ? now() - hit.at : Infinity;
      if (age < ttl) return hit.value;
      try {
        const value = (await load()) ?? null;
        await safe('set', key, { at: now(), value });
        return value;
      } catch (e) {
        if (age < STALE_LIMIT) return hit.value;
        throw e;
      }
    }),
  };
}
