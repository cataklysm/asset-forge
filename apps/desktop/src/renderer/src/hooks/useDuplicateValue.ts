import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DuplicateValueReader } from './duplicate-value-reader';

/**
 * Keeps a bounded duplicate IPC value mounted while it updates in the background.
 * @param key current query identity
 * @param request query arguments
 * @param read stable module-level IPC reader
 * @param active whether this value is currently needed
 * @param periodic true for counters only
 * @returns retained data, current error and an internal invalidation callback
 */
export function useDuplicateValue<Request, Value>(
  key: string,
  request: Request,
  read: (request: Request) => Promise<Value>,
  active = true,
  periodic = false,
) {
  const [, setVersion] = useState(0);
  const readerRef = useRef<DuplicateValueReader<Request, Value> | null>(null);
  readerRef.current ??= new DuplicateValueReader(read, () => setVersion((value) => value + 1), periodic);
  const reader = readerRef.current;
  useLayoutEffect(() => {
    reader.setRequest(key, request);
  });
  useEffect(() => {
    reader.setActive(active);
    return () => reader.setActive(false);
  }, [reader, active]);
  const refresh = useCallback(() => reader.refresh(), [reader]);
  return { value: reader.valueFor(key), error: reader.errorFor(key), refresh };
}
