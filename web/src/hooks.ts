import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/** Loads a resource, and runs changes that reload it afterwards. */
export function useResource<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');

  const reload = useCallback(async () => setData(await api<T>(path)), [path]);

  useEffect(() => {
    reload().catch((e: Error) => setError(e.message));
  }, [reload]);

  /** Returns true when the change was saved, so forms know whether to clear. */
  const run = async (change: () => Promise<unknown>) => {
    setError('');
    try {
      await change();
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return { data, error, run };
}
