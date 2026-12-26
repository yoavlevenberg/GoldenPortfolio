/** The user's own records. Every screen reads and writes through `db`. */
import { createStore } from './store.js';
import { DEMO_USER, makeDemoSeed } from './demoSeed.js';
import { market } from '../market/index.js';

function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // blocked by privacy settings
  }
}

/** The demo portfolio and the real one are two separate documents. The real one starts empty. */
const makeEmpty = () => ({ user: {}, collections: {} });
export const USER_ID = market.isDemo ? DEMO_USER : 'local-user';
export const db = market.isDemo
  ? createStore(browserStorage(), 'gp:demo:v1', makeDemoSeed)
  : createStore(browserStorage(), 'gp:live:v1', makeEmpty);
