import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { signInDemoAccount, signInWithCognito } from "../api/cognitoAuth.js";
import { setAuthTokenGetter } from "../api/client.js";
import { clearRouteMemory } from "./useRouteMemory.js";

const STORAGE_KEY = "raatbasera_auth_v1";
const AuthContext = createContext(null);

function isSessionValid(session) {
  if (!session?.idToken || !session?.user?.exp) return false;
  return session.user.exp > Math.floor(Date.now() / 1000) + 15;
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

  const persistSession = useCallback((next) => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setAuthTokenGetter(() => (isSessionValid(next) ? next.idToken : ""));
    setSession(next);
    return next;
  }, []);

  const signIn = useCallback(
    async (email, password) => {
      const next = await signInWithCognito(email, password);
      return persistSession(next);
    },
    [persistSession]
  );

  const signInDemo = useCallback(
    async (roleKey) => {
      const next = await signInDemoAccount(roleKey);
      return persistSession(next);
    },
    [persistSession]
  );

  const signOut = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    clearRouteMemory();
    setSession(null);
  }, []);

  const value = {
    session,
    user: session?.user || null,
    idToken: session?.idToken || "",
    isAuthenticated: Boolean(session && isSessionValid(session)),
    isVolunteer: Boolean(session?.user?.groups?.includes("Volunteers")),
    isWarden: Boolean(session?.user?.groups?.includes("Wardens")),
    signIn,
    signInDemo,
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
