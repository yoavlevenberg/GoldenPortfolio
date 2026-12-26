/**
 * Keeps a provider's request limit. A request over the limit waits its turn
 * instead of failing. The newest request goes first, so the stock on screen
 * does not wait behind a page the person already left.
 *
 * @param {Array<{count:number, ms:number}>} limits at most `count` requests in any `ms`
 * @param {{load:()=>State, save:(s:State)=>void}} log what was sent and until when to stop, shared between tabs and reloads
 * @typedef {{sent:number[], pausedUntil:number}} State
 */
const MAX_PAUSE = 10 * 60000; // a longer one means the device clock was changed

export function createQueue({ limits, log = memoryLog(), now = Date.now, later = setTimeout }) {
  const waiting = [];
  const listeners = new Set();
  const longest = Math.max(...limits.map((l) => l.ms));
  let timer = null;

  function read() {
    const { sent, pausedUntil } = log.load();
    return {
      sent: sent.filter((t) => t <= now() && now() - t < longest),
      pausedUntil: pausedUntil > now() && pausedUntil - now() <= MAX_PAUSE ? pausedUntil : 0,
    };
  }
  function delay({ sent, pausedUntil }) {
    const waits = limits.map((l) => (sent.length >= l.count ? sent.at(-l.count) + l.ms - now() : 0));
    return Math.max(0, pausedUntil - now(), ...waits);
  }

  function pump() {
    while (waiting.length > 0) {
      const state = read();
      const ms = delay(state);
      if (ms > 0) {
        timer ??= later(() => { timer = null; pump(); }, ms);
        break;
      }
      log.save({ ...state, sent: [...state.sent, now()] });
      waiting.pop().resolve();
    }
    listeners.forEach((fn) => fn());
  }

  return {
    /** Resolves when it is this request's turn. `owner` marks requests that may be dropped together. */
    turn: (owner) => new Promise((resolve, reject) => { waiting.push({ owner, resolve, reject }); pump(); }),
    /** Fails the waiting requests of one owner now, so they neither wait nor use up the limit. */
    drop(owner, error) {
      const dropped = waiting.filter((w) => w.owner === owner);
      waiting.splice(0, waiting.length, ...waiting.filter((w) => w.owner !== owner));
      dropped.forEach((w) => w.reject(error));
      listeners.forEach((fn) => fn());
    },
    /** The provider said "too many": stop sending for a while. */
    pause(ms) {
      const state = read();
      log.save({ ...state, pausedUntil: Math.max(state.pausedUntil, now() + ms) });
    },
    state() {
      const rounds = Math.max(...limits.map((l) => Math.floor(Math.max(0, waiting.length - 1) / l.count) * l.ms));
      return { waiting: waiting.length, seconds: waiting.length ? Math.ceil((delay(read()) + rounds) / 1000) : 0 };
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

export function memoryLog() {
  let state = { sent: [], pausedUntil: 0 };
  return { load: () => state, save: (s) => { state = s; } };
}

export function browserLog(name) {
  const fallback = memoryLog();
  return {
    load() {
      try {
        const s = JSON.parse(globalThis.localStorage.getItem(name));
        if (Array.isArray(s)) return { sent: s, pausedUntil: 0 }; // saved by an earlier version
        return { sent: Array.isArray(s?.sent) ? s.sent : [], pausedUntil: Number(s?.pausedUntil) || 0 };
      } catch { return fallback.load(); }
    },
    save(s) {
      fallback.save(s);
      try { globalThis.localStorage.setItem(name, JSON.stringify(s)); } catch { /* memory copy is enough */ }
    },
  };
}
