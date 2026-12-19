import { useCallback, useEffect, useRef, useState } from "react";
import { getCachedGet } from "../api/client.js";

/**
 * Visibility-aware polling hook with AbortController cancellation and optional SWR cache seeding.
 * @param {(opts: { signal: AbortSignal }) => Promise<any>} fetcher
 * @param {{ intervalMs?: number, enabled?: boolean, cacheKey?: string }} [options]
 */
export function usePolling(fetcher, { intervalMs = 5000, enabled = true, cacheKey = "" } = {}) {
  const initialCached = enabled && cacheKey ? getCachedGet(cacheKey) : null;
  const [data, setData] = useState(initialCached);
  const [loading, setLoading] = useState(Boolean(enabled && !initialCached));
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const dataRef = useRef(data);
  dataRef.current = data;
  const controllerRef = useRef(null);

  const abortInFlight = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }
  }, []);

  const runFetch = useCallback(async () => {
    if (!enabledRef.current) return;
    abortInFlight();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const result = await fetcherRef.current({ signal: controller.signal });
      if (!enabledRef.current || controller.signal.aborted) return;
      setData(result);
      setError(null);
      setLastUpdated(Math.floor(Date.now() / 1000));
    } catch (err) {
      if (err?.name === "AbortError" || !enabledRef.current || controller.signal.aborted) return;
      setError(err);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      setLoading(false);
    }
  }, [abortInFlight]);

  useEffect(() => {
    if (!enabled) {
      abortInFlight();
      setLoading(false);
      return undefined;
    }

    const cached = cacheKey ? getCachedGet(cacheKey) : null;
    if (cached) {
      setData(cached);
      setLoading(false);
    } else if (!dataRef.current) {
      setLoading(true);
    }

    runFetch();

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        runFetch();
      }
    }, intervalMs);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        runFetch();
      } else {
        abortInFlight();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      abortInFlight();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [abortInFlight, cacheKey, enabled, intervalMs, runFetch]);

  return { data, loading, error, lastUpdated, refreshNow: runFetch };
}
