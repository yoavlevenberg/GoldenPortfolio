/**
 * User records: holdings, trades, watchlist, alerts and score snapshots.
 *
 * Everything lives in one JSON document per namespace, so a change that touches
 * two collections (closing a position) is a single write and cannot half-happen.
 * A Supabase version only has to offer the same methods.
 */

export const COLLECTIONS = [
  'Portfolio_Holding',
  'Trade_Log',
  'Watchlist_Item',
  'Price_Alert',
  'Score_Snapshot',
];

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function matches(row, query = {}) {
  return Object.entries(query).every(([field, want]) => {
    if (want && typeof want === 'object') {
      if ('$ne' in want) return row[field] !== want.$ne;
      if ('$in' in want) return want.$in.includes(row[field]);
      throw new Error(`Unsupported query on "${field}"`);
    }
    return row[field] === want;
  });
}

function sortRows(rows, sort) {
  if (!sort) return rows;
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  return [...rows].sort((a, b) => {
    const x = a[field];
    const y = b[field];
    if (x === y) return 0;
    if (x === undefined || x === null) return 1; // missing values last, both ways
    if (y === undefined || y === null) return -1;
    return (x < y ? -1 : 1) * (desc ? -1 : 1);
  });
}

function isDocument(doc) {
  return doc !== null && typeof doc === 'object' && doc.collections !== null && typeof doc.collections === 'object';
}

/**
 * @param {Storage|null} storage localStorage, or null where the browser blocks it
 * @param {string} key storage key
 * @param {() => object} makeSeed returns { user, collections } for a first visit
 */
export function createStore(storage, key, makeSeed) {
  let memory = null; // used only when the browser cannot keep data
  let persistent = true;
  const listeners = new Set();
  const watchers = new Set();

  function fresh() {
    const seed = makeSeed();
    const collections = {};
    for (const name of COLLECTIONS) {
      collections[name] = (seed.collections?.[name] ?? []).map((row, i) => ({
        id: newId(),
        created_date: new Date(Date.now() - i).toISOString(),
        ...clone(row),
      }));
    }
    return { user: clone(seed.user ?? {}), collections };
  }

  function save(doc) {
    if (persistent) {
      try {
        storage.setItem(key, JSON.stringify(doc));
        return;
      } catch {
        persistent = false; // full or blocked: keep working until the tab closes
        listeners.forEach((fn) => fn({ persistent }));
      }
    }
    memory = doc;
  }

  function load() {
    if (!persistent) return memory ?? (memory = fresh());
    let raw;
    try {
      raw = storage.getItem(key);
    } catch {
      persistent = false;
      return (memory = fresh());
    }
    if (raw) {
      try {
        const doc = JSON.parse(raw);
        if (isDocument(doc)) {
          for (const name of COLLECTIONS) {
            if (!Array.isArray(doc.collections[name])) doc.collections[name] = [];
          }
          return doc;
        }
      } catch {
        // Unreadable document: keep a copy aside, then start over.
      }
      try { storage.setItem(`${key}:unreadable`, raw); } catch { /* nothing more to do */ }
    }
    const doc = fresh();
    save(doc);
    return doc;
  }

  /** Runs `fn` on a working copy. If it throws, nothing is saved. */
  function transaction(fn) {
    const doc = clone(load());
    const result = fn(doc.collections, doc);
    save(doc);
    watchers.forEach((fn) => fn());
    return clone(result);
  }

  function entity(name) {
    return {
      async filter(query = {}, sort, limit) {
        const rows = sortRows(load().collections[name].filter((r) => matches(r, query)), sort);
        return clone(limit ? rows.slice(0, limit) : rows);
      },
      async list(sort, limit) {
        return this.filter({}, sort, limit);
      },
      async create(data) {
        return transaction((c) => {
          const now = new Date().toISOString();
          const row = { ...clone(data), id: newId(), created_date: now, updated_date: now };
          c[name].push(row);
          return row;
        });
      },
      async update(id, patch) {
        return transaction((c) => {
          const row = c[name].find((r) => r.id === id);
          if (!row) throw new Error(`${name} ${id} not found`);
          Object.assign(row, clone(patch), { id, updated_date: new Date().toISOString() });
          return row;
        });
      },
      async updateMany(query, change) {
        return transaction((c) => {
          const rows = c[name].filter((r) => matches(r, query));
          rows.forEach((r) => Object.assign(r, clone(change.$set)));
          return { updated: rows.length };
        });
      },
      async delete(id) {
        return transaction((c) => {
          const at = c[name].findIndex((r) => r.id === id);
          if (at === -1) throw new Error(`${name} ${id} not found`);
          c[name].splice(at, 1);
          return { deleted: id };
        });
      },
    };
  }

  return {
    entities: Object.fromEntries(COLLECTIONS.map((name) => [name, entity(name)])),
    auth: {
      async me() {
        return clone(load().user);
      },
      async updateMe(patch) {
        return transaction((_c, doc) => Object.assign(doc.user, clone(patch)));
      },
    },
    transaction: async (fn) => transaction(fn),
    newId,
    /** Throws away every change and brings the starting data back. */
    async reset() {
      const user = load().user;
      const doc = fresh();
      doc.user = { ...doc.user, ...user };
      save(doc);
      watchers.forEach((fn) => fn());
    },
    /** Called after every change, so open screens can refresh. */
    onChange(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    isPersistent: () => persistent,
    onStatus(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
