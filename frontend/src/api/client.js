const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const MAX_TELEMETRY_ENTRIES = 50;

let telemetrySeq = 0;
let telemetryEntries = [];
const telemetryListeners = new Set();
let defaultTokenGetter = () => "";
const syncChannel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("raatbasera-sync") : null;
const localSyncListeners = new Set();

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
  telemetryEntries = [
    { id: telemetrySeq, ...entry },
    ...telemetryEntries,
  ].slice(0, MAX_TELEMETRY_ENTRIES);
  telemetryListeners.forEach((cb) => cb(telemetryEntries));
}

async function request(method, path, { body, token, publicRoute = false, note = "", signal } = {}) {
  if (!API_BASE) {
    throw new Error("VITE_API_URL is not configured");
  }

  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (!publicRoute) {
    const authToken = token !== undefined ? token : defaultTokenGetter();
    if (authToken) {
      headers["Authorization"] = `Bearer ${authToken}`;
    }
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

export function getHealth() {
  return request("GET", "/health", { publicRoute: true, note: "Public health check" });
}

export function getShelters({ lat, lng, token, note = "List shelters", signal } = {}) {
  const qs =
    lat !== undefined && lat !== null && lng !== undefined && lng !== null
      ? `?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      : "";
  return request("GET", `/shelters${qs}`, { token, note, signal });
}

export function getShelterBeds(shelterId, { token, note = "Inspect bed grid" } = {}) {
  return request("GET", `/shelters/${encodeURIComponent(shelterId)}/beds`, { token, note });
}

export async function createHold(shelterId, payload, { token, note = "Hold beds" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/holds`, {
    body: payload,
    token,
    note,
  });
  publishSyncEvent("HOLD_CREATED", shelterId, { hold_id: data.hold_id, bed_ids: data.bed_ids });
  return data;
}

export async function sendHeartbeat(shelterId, { token, note = "Warden heartbeat" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/heartbeat`, {
    body: {},
    token,
    note,
  });
  publishSyncEvent("HEARTBEAT", shelterId, { last_verified_at: data.last_verified_at });
  return data;
}

export function getActiveHolds(shelterId, { token, note = "List active holds" } = {}) {
  return request("GET", `/shelters/${encodeURIComponent(shelterId)}/holds`, { token, note });
}

export async function checkInHold(shelterId, payload, { token, note = "Warden check-in" } = {}) {
  const data = await request("POST", `/shelters/${encodeURIComponent(shelterId)}/checkin`, {
    body: payload,
    token,
    note,
  });
  publishSyncEvent("CHECKIN_COMPLETED", shelterId, {
    hold_id: data.hold_id,
    bed_ids: data.bed_ids,
  });
  return data;
}
