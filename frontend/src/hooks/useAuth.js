import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  confirmSignUpWithCognito,
  resendSignUpCodeWithCognito,
  signInDemoAccount,
  signInWithCognito,
  signUpWithCognito,
} from "../api/cognitoAuth.js";
import { clearApiCache, setAuthTokenGetter } from "../api/client.js";
import { clearRouteMemory } from "./useRouteMemory.js";

const STORAGE_KEY = "raatbasera_auth_v1";
const AUTH_MODE_KEY = "raatbasera_auth_mode_v1";
const LANDING_ROUTE_KEY = "raatbasera_landing_route_v1";
const PROTOTYPE_MODE_KEY = "raatbasera_prototype_mode_v1";
const AuthContext = createContext(null);

function isSessionValid(session) {
  if (!session?.idToken || !session?.user?.exp) return false;
  return session.user.exp > Math.floor(Date.now() / 1000) + 15;
}

function defaultLandingForGroups(groups = []) {
  return groups.includes("Wardens") ? "/warden" : "/map";
}

function loadStoredAuthMode() {
  try {
    const mode = sessionStorage.getItem(AUTH_MODE_KEY);
    return mode === "sandbox" || mode === "real" ? mode : null;
  } catch {
    return null;
  }
}

function loadStoredLandingRoute() {
  try {
    const route = sessionStorage.getItem(LANDING_ROUTE_KEY);
    return route || null;
  } catch {
    return null;
  }
}

function loadStoredPrototypeMode() {
  try {
    const mode = sessionStorage.getItem(PROTOTYPE_MODE_KEY);
    return mode === "live_unlinked" || mode === "simulation" ? mode : null;
  } catch {
    return null;
  }
}

function loadStoredSession() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (isSessionValid(parsed)) {
      return parsed;
    }
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    const initial = loadStoredSession();
    setAuthTokenGetter(() => (isSessionValid(initial) ? initial.idToken : ""));
    return initial;
  });
  const [authMode, setAuthMode] = useState(() => loadStoredAuthMode());
  const [landingRoute, setLandingRoute] = useState(() => loadStoredLandingRoute());
  const [prototypeMode, setPrototypeModeState] = useState(() => loadStoredPrototypeMode());

  useEffect(() => {
    setAuthTokenGetter(() => (isSessionValid(session) ? session.idToken : ""));
  }, [session]);

  useEffect(() => {
    if (!session) return undefined;
    const msLeft = (session.user.exp - Math.floor(Date.now() / 1000)) * 1000;
    if (msLeft <= 0) {
      sessionStorage.removeItem(STORAGE_KEY);
      setSession(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      sessionStorage.removeItem(STORAGE_KEY);
      setSession(null);
    }, Math.min(msLeft, 2147483647));
    return () => clearTimeout(timer);
  }, [session]);

  const persistSession = useCallback((next, mode, explicitLanding) => {
    const resolvedLanding = explicitLanding || defaultLandingForGroups(next.user?.groups);
    const enriched = { ...next, authMode: mode, landingRoute: resolvedLanding };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
    sessionStorage.setItem(AUTH_MODE_KEY, mode);
    sessionStorage.setItem(LANDING_ROUTE_KEY, resolvedLanding);
    if (mode === "real") {
      sessionStorage.setItem(PROTOTYPE_MODE_KEY, "live_unlinked");
      setPrototypeModeState("live_unlinked");
    } else {
      sessionStorage.removeItem(PROTOTYPE_MODE_KEY);
      setPrototypeModeState(null);
    }
    clearApiCache();
    setAuthTokenGetter(() => (isSessionValid(enriched) ? enriched.idToken : ""));
    setAuthMode(mode);
    setLandingRoute(resolvedLanding);
    setSession(enriched);
    return enriched;
  }, []);

  const setPrototypeMode = useCallback((nextMode) => {
    if (nextMode !== "live_unlinked" && nextMode !== "simulation") return;
    sessionStorage.setItem(PROTOTYPE_MODE_KEY, nextMode);
    setPrototypeModeState(nextMode);
  }, []);

  const enterSimulationMode = useCallback(() => {
    setPrototypeMode("simulation");
  }, [setPrototypeMode]);

  const exitSimulationMode = useCallback(() => {
    setPrototypeMode("live_unlinked");
  }, [setPrototypeMode]);

  const signIn = useCallback(
    async (email, password) => {
      const next = await signInWithCognito(email, password);
      return persistSession(next, "real");
    },
    [persistSession]
  );

  const signUp = useCallback((email, password) => signUpWithCognito(email, password), []);

  const confirmSignUp = useCallback(
    (email, code) => confirmSignUpWithCognito(email, code),
    []
  );

  const resendSignUpCode = useCallback(
    (email) => resendSignUpCodeWithCognito(email),
    []
  );

  const signInDemo = useCallback(
    async (roleKey, explicitLanding) => {
      const next = await signInDemoAccount(roleKey);
      return persistSession(next, "sandbox", explicitLanding);
    },
    [persistSession]
  );

  const signOut = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(AUTH_MODE_KEY);
    sessionStorage.removeItem(LANDING_ROUTE_KEY);
    sessionStorage.removeItem(PROTOTYPE_MODE_KEY);
    clearRouteMemory();
    clearApiCache();
    setAuthMode(null);
    setLandingRoute(null);
    setPrototypeModeState(null);
    setSession(null);
  }, []);

  const resolvedAuthMode = authMode || session?.authMode || null;
  const resolvedPrototypeMode =
    resolvedAuthMode === "real"
      ? prototypeMode === "simulation"
        ? "simulation"
        : "live_unlinked"
      : null;

  const resolvedLanding =
    landingRoute ||
    session?.landingRoute ||
    (session?.user ? defaultLandingForGroups(session.user.groups) : null);

  const value = {
    session,
    user: session?.user || null,
    idToken: session?.idToken || "",
    authMode: resolvedAuthMode,
    prototypeMode: resolvedPrototypeMode,
    isLiveUnlinked: resolvedPrototypeMode === "live_unlinked",
    isSimulationMode: resolvedPrototypeMode === "simulation",
    landingRoute: resolvedLanding,
    isAuthenticated: Boolean(session && isSessionValid(session)),
    isVolunteer: Boolean(session?.user?.groups?.includes("Volunteers")),
    isWarden: Boolean(session?.user?.groups?.includes("Wardens")),
    signIn,
    signUp,
    confirmSignUp,
    resendSignUpCode,
    signInDemo,
    setPrototypeMode,
    enterSimulationMode,
    exitSimulationMode,
    signOut,
  };

  return React.createElement(AuthContext.Provider, { value }, children);
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
