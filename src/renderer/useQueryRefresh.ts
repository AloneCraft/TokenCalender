import { useEffect, useState } from 'react';
import { QueryRefresh } from '../shared/queryRefresh.ts';

export function useQueryRefresh<T>(read: (() => Promise<T>) | null, version: number) {
  const [queue] = useState(() => new QueryRefresh<T>());
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState<(() => Promise<T>) | null>(null);

  useEffect(() => {
    if (!read) return;
    queue.update({
      read,
      version,
      publish: (value) => {
        setData(value);
        setError(null);
        setSettled(() => read);
      },
      fail: (cause) => {
        setError(String(cause));
        setSettled(() => read);
      },
    });
    return () => queue.clear();
  }, [queue, read, version]);

  return { data, error: settled === read ? error : null, loading: read !== null && settled !== read };
}
