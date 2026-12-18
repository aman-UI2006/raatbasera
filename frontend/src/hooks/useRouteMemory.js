import { useEffect } from "react";

const LAST_ROUTE_KEY = "raatbasera_last_route_v1";
const PREV_ROUTE_KEY = "raatbasera_prev_route_v1";

export function isValidAppRoute(pathname) {
  if (!pathname) return false;
  if (pathname === "/map" || pathname === "/war-room" || pathname === "/warden") {
    return true;
  }
  return /^\/shelters\/[^/]+$/.test(pathname);
}

export function formatRouteLabel(pathname) {
  if (!pathname || pathname === "/map") return "Map";
  if (pathname === "/war-room") return "War Room";
  if (pathname === "/warden") return "Warden Console";
  if (pathname.startsWith("/shelters/")) {
    return `Shelter ${pathname.split("/")[2] || ""}`.trim();
  }
  return "Map";
}

export function getLastValidRoute() {
  try {
    const saved = sessionStorage.getItem(LAST_ROUTE_KEY);
    return isValidAppRoute(saved) ? saved : "/map";
  } catch {
    return "/map";
  }
}

export function getPreviousValidRoute(currentPathname) {
  try {
    const prev = sessionStorage.getItem(PREV_ROUTE_KEY);
    if (isValidAppRoute(prev) && prev !== currentPathname) {
      return prev;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearRouteMemory() {
  try {
    sessionStorage.removeItem(LAST_ROUTE_KEY);
    sessionStorage.removeItem(PREV_ROUTE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function useRouteMemory(pathname, isAuthenticated) {
  useEffect(() => {
    if (!isAuthenticated || !isValidAppRoute(pathname)) return;
    try {
      const last = sessionStorage.getItem(LAST_ROUTE_KEY);
      if (last && isValidAppRoute(last) && last !== pathname) {
        sessionStorage.setItem(PREV_ROUTE_KEY, last);
      }
      sessionStorage.setItem(LAST_ROUTE_KEY, pathname);
    } catch {
      // ignore storage errors
    }
  }, [pathname, isAuthenticated]);
}
