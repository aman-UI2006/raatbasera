const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const MAX_TELEMETRY_ENTRIES = 50;
const SWR_TTL_MS = 3000;

let telemetrySeq = 0;
let telemetryEntries = [];
const telemetryListeners = new Set();
let defaultTokenGetter = () => "";

const inFlightGets = new Map();
const swrCache = new Map();

const syncChannel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("raatbasera-sync") : null;
const localSyncListeners = new Set();

function resolveEffectiveToken(explicitToken) {
  return explicitToken !== undefined ? explicitToken : defaultTokenGetter();
}

function buildCacheKey(path, effectiveToken) {
  const tokenTag = effectiveToken ? effectiveToken.slice(-16) : "anon";
  return `${path}::${tokenTag}`;
}

/**
 * Reads fresh-enough cached GET payload within SWR window so route transitions paint immediately.
 * @param {string} path
 * @param {string} [explicitToken]
 * @returns {any|null}
 */
export function getCachedGet(path, explicitToken) {
  if (!path) return null;
  const key = buildCacheKey(path, resolveEffectiveToken(explicitToken));
  const hit = swrCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > SWR_TTL_MS * 10) {
    swrCache.delete(key);
    return null;
  }
  return hit.data;
}

/** Clears cached GET entries related to a shelter after mutating holds, heartbeats, or check-ins. */
export function invalidateCacheForShelter(shelterId) {
  for (const key of swrCache.keys()) {
    if (key.startsWith("/shelters?") || key === "/shelters" || (shelterId && key.includes(shelterId))) {
      swrCache.delete(key);
    }
  }
}

/** Clears all cached API responses and in-flight entries (e.g. on sign-out or account switch). */
export function clearApiCache() {
  swrCache.clear();
  inFlightGets.clear();
}

export function publishSyncEvent(type, shelterId, detail = {}) {
  const evt = { type, shelterId, detail, ts: Date.now() };
  localSyncListeners.forEach((cb) => cb(evt));
  try {
    syncChannel?.postMessage(evt);
  } catch {
    // Ignore closed channel errors
  }
}

export function subscribeSyncEvents(listener) {
  localSyncListeners.add(listener);
  const onMessage = (message) => {
    if (message?.data) listener(message.data);
  };
  syncChannel?.addEventListener("message", onMessage);
  return () => {
    localSyncListeners.delete(listener);
    syncChannel?.removeEventListener("message", onMessage);
  };
}

export class ApiError extends Error {
  constructor(status, data, message) {
    super(message || data?.error || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.data = data || {};
  }
}

export function setAuthTokenGetter(fn) {
  defaultTokenGetter = typeof fn === "function" ? fn : () => "";
}

export function getTelemetryLog() {
  return telemetryEntries;
}

export function clearTelemetryLog() {
  telemetryEntries = [];
  telemetryListeners.forEach((cb) => cb(telemetryEntries));
}

export function subscribeTelemetry(listener) {
  telemetryListeners.add(listener);
  return () => telemetryListeners.delete(listener);
}

function recordTelemetry(entry) {
  telemetrySeq += 1;
  telemetryEntries = [{ id: telemetrySeq, ...entry }, ...telemetryEntries].slice(
    0,
    MAX_TELEMETRY_ENTRIES
  );
  telemetryListeners.forEach((cb) => cb(telemetryEntries));
}

function awaitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

async function executeFetch(method, path, { body, authToken, publicRoute, note, signal }) {
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (!publicRoute && authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const start = performance.now();
  let status = 0;
  try {
    const resp = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
    status = resp.status;
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }

    const latencyMs = Math.round(performance.now() - start);
    recordTelemetry({
      timestamp: new Date().toLocaleTimeString(),
      method,
      path,
      status,
      latencyMs,
      note,
    });

    if (!resp.ok) {
      throw new ApiError(status, data, data.error || `Request failed (${status})`);
    }
    return data;
  } catch (err) {
    if (!(err instanceof ApiError) && err?.name !== "AbortError") {
      const latencyMs = Math.round(performance.now() - start);
      recordTelemetry({
        timestamp: new Date().toLocaleTimeString(),
        method,
        path,
        status: status || "ERR",
        latencyMs,
        note: note || err.message,
      });
    }
    throw err;
  }
}

async function request(method, path, { body, token, publicRoute = false, note = "", signal } = {}) {
  if (!API_BASE) {
    throw new Error("VITE_API_URL is not configured");
  }
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const authToken = publicRoute ? "" : resolveEffectiveToken(token);

  if (method !== "GET") {
    return executeFetch(method, path, { body, authToken, publicRoute, note, signal });
  }

  const cacheKey = buildCacheKey(path, authToken);
  const existing = inFlightGets.get(cacheKey);
  if (existing) {
    return awaitWithSignal(existing, signal);
  }

  // Shared GET promise avoids passing a single caller's AbortSignal directly to fetch so other deduplicated subscribers still resolve
  const sharedPromise = executeFetch(method, path, {
    authToken,
    publicRoute,
    note,
  })
    .then((data) => {
      swrCache.set(cacheKey, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      inFlightGets.delete(cacheKey);
    });

  inFlightGets.set(cacheKey, sharedPromise);
  return awaitWithSignal(sharedPromise, signal);
}

/** Public health probe returning service metadata and region. */
export function getHealth({ signal } = {}) {
  return request("GET", "/health", { publicRoute: true, note: "Public health check", signal });
}

/** Returns distance-aware shelter summaries for the given coordinates. */
export function getShelters({ lat, lng, token, note = "List shelters", signal } = {}) {
  const qs =
    lat !== undefined && lat !== null && lng !== undefined && lng !== null
      ? `?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      : "";
  return request("GET", `/shelters${qs}`, { token, note, signal });
}

/** Returns the 12-bed grid for a shelter with privacy filtering applied server-side. */
export function getShelterBeds(shelterId, { token, note = "Inspect bed grid", signal } = {}) {
  return request("GET", `/shelters/${encodeURIComponent(shelterId)}/beds`, { token, note, signal });
}

/** Atomically places a volunteer hold on 1-3 beds and publishes cross-tab sync. */
export async function createHold(shelterId, payload, { token, note = "Hold beds" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/holds`, {
    body: payload,
    token,
    note,
  });
  invalidateCacheForShelter(shelterId);
  publishSyncEvent("HOLD_CREATED", shelterId, { hold_id: data.hold_id, bed_ids: data.bed_ids });
  return data;
}

/** Refreshes a shelter's 2-hour freshness heartbeat (Wardens only). */
export async function sendHeartbeat(shelterId, { token, note = "Warden heartbeat" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/heartbeat`, {
    body: {},
    token,
    note,
  });
  invalidateCacheForShelter(shelterId);
  publishSyncEvent("HEARTBEAT", shelterId, { last_verified_at: data.last_verified_at });
  return data;
}

/** Lists sorted active holds for a shelter (Wardens only; pickup_code stripped server-side). */
export function getActiveHolds(shelterId, { token, note = "List active holds", signal } = {}) {
  return request("GET", `/shelters/${encodeURIComponent(shelterId)}/holds`, { token, note, signal });
}

/** Verifies 4-digit pickup code and marks held beds occupied atomically (Wardens only). */
export async function checkInHold(shelterId, payload, { token, note = "Warden check-in" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/checkin`, {
    body: payload,
    token,
    note,
  });
  invalidateCacheForShelter(shelterId);
  publishSyncEvent("CHECKIN_COMPLETED", shelterId, {
    hold_id: data.hold_id,
    bed_ids: data.bed_ids,
  });
  return data;
}
