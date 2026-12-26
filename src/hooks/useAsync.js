import { useCallback, useEffect, useState } from 'react';
import { db } from '@/data';

/**
 * Runs `load` when `deps` change. Old data stays on screen while new data loads.
 * `load` receives a function it may call with an early, partial result.
 */
export function useAsync(load, deps) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    load((data) => live && set({ data, error: null, loading: true })).then(
      (data) => live && set({ data, error: null, loading: false }),
      (error) => live && set({ data: null, error, loading: false }),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, turn]);
  return { ...state, reload: useCallback(() => setTurn((t) => t + 1), []) };
}

/** Changes whenever stored data changes; use it as a dependency. */
export function useDbVersion() {
  const [v, set] = useState(0);
  useEffect(() => db.onChange(() => set((x) => x + 1)), []);
  return v;
}
