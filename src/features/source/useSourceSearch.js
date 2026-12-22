import { useLayoutEffect, useMemo, useRef, useState } from 'react';

const EMPTY = { matches: [] };

export function useSourceSearch(source, query, regex, onReplace) {
  const request = useMemo(() => ({ source, query, regex }), [source, query, regex]);
  const [result, setResult] = useState(EMPTY);
  const send = useRef(null);
  const apply = useRef(onReplace);
  apply.current = onReplace;

  useLayoutEffect(() => {
    if (!query) return;
    // Terminating this worker also interrupts an expensive user-entered expression.
    const worker = new Worker(new URL('./search.worker.js', import.meta.url), { type: 'module' });
    let timeout;
    function stop() {
      clearTimeout(timeout);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      send.current = null;
    }
    function fail(error) {
      stop();
      setResult({ request, matches: [], error });
    }
    send.current = (action) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fail('Search timed out. Try a simpler expression.'), 2000);
      worker.postMessage({ ...request, ...action });
    };
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      if (data.error) fail(data.error);
      else if ('updated' in data) apply.current(data.updated, data.match);
      else setResult({ request, matches: data.matches });
    };
    worker.onerror = () => fail('Search is unavailable.');
    send.current();
    return stop;
  }, [request, query]);

  return {
    ...(result.request === request ? result : EMPTY),
    pending: !!query && result.request !== request,
    replace: (replacement, match) => send.current?.({ replacement, match }),
  };
}
