import React, { Suspense, lazy, useEffect, useRef } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import AppShell from "./components/AppShell.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import SnowfallLayer from "./components/SnowfallLayer.jsx";
import Banner from "./components/ui/Banner.jsx";
import Card from "./components/ui/Card.jsx";
import { AuthProvider, useAuth } from "./hooks/useAuth.js";
import {
  formatRouteLabel,
  getLastValidRoute,
  useRouteMemory,
} from "./hooks/useRouteMemory.js";

const CHUNK_RELOAD_KEY = "rb_chunk_reload_once";

function isChunkFetchError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  const name = String(error?.name || "").toLowerCase();
  return (
    name === "chunkloaderror" ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("loading chunk") ||
    msg.includes("loading css chunk")
  );
}

function getCurrentBundleToken() {
  try {
    const entryScript = document.querySelector('script[type="module"][src*="/assets/"]');
    return entryScript?.getAttribute("src") || "active-build";
  } catch {
    return "active-build";
  }
}

function clearChunkReloadGuard() {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // Ignore storage errors
  }
}

function lazyWithRecovery(importer) {
  return lazy(async () => {
    try {
      const mod = await importer();
      clearChunkReloadGuard();
      return mod;
    } catch (firstErr) {
      if (!isChunkFetchError(firstErr)) {
        throw firstErr;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      try {
        const mod = await importer();
        clearChunkReloadGuard();
        return mod;
      } catch (secondErr) {
        if (isChunkFetchError(secondErr)) {
          const buildToken = getCurrentBundleToken();
          let alreadyReloaded = false;
          try {
            alreadyReloaded = sessionStorage.getItem(CHUNK_RELOAD_KEY) === buildToken;
            if (!alreadyReloaded) {
              sessionStorage.setItem(CHUNK_RELOAD_KEY, buildToken);
            }
          } catch {
            alreadyReloaded = true;
          }
          if (!alreadyReloaded) {
            window.location.reload();
            return new Promise(() => {});
          }
        }
        throw secondErr;
      }
    }
  });
}

const LoginPage = lazyWithRecovery(() => import("./pages/LoginPage.jsx"));
const MapPage = lazyWithRecovery(() => import("./pages/MapPage.jsx"));
const ShelterDetailPage = lazyWithRecovery(() => import("./pages/ShelterDetailPage.jsx"));
const WarRoomPage = lazyWithRecovery(() => import("./pages/WarRoomPage.jsx"));
const WardenPage = lazyWithRecovery(() => import("./pages/WardenPage.jsx"));

function RouteSkeleton({ isShell = true }) {
  const skeleton = (
    <div className="rb-card rb-route-skeleton" role="status" aria-label="Loading view">
      <div className="rb-skeleton-line rb-skeleton-line--title" />
      <div className="rb-skeleton-line rb-skeleton-line--sub" />
      <div className="rb-skeleton-block" />
    </div>
  );
  return isShell ? skeleton : <div className="rb-login-wrap">{skeleton}</div>;
}

function RouteTracker() {
  const { isAuthenticated, authMode, landingRoute } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const prevPathRef = useRef(location.pathname);

  useRouteMemory(location.pathname, isAuthenticated);

  useEffect(() => {
    if (isAuthenticated && landingRoute && location.pathname === landingRoute) {
      if (!window.history.state?.rbGuard) {
        if (!window.history.state?.rbGuardBase) {
          window.history.replaceState(
            { ...(window.history.state || {}), rbGuardBase: true },
            "",
            landingRoute
          );
        }
        window.history.pushState(
          { ...(window.history.state || {}), rbGuard: true, rbGuardBase: false },
          "",
          landingRoute
        );
      }
    }
    prevPathRef.current = location.pathname;
  }, [isAuthenticated, landingRoute, location.pathname]);

  useEffect(() => {
    if (!isAuthenticated || !landingRoute) return undefined;

    const handlePopState = () => {
      const leavingLanding =
        prevPathRef.current === landingRoute && !window.history.state?.rbGuard;
      if (!leavingLanding) return;

      if (authMode === "sandbox") {
        navigate("/login", { replace: true });
      } else if (authMode === "real") {
        window.history.pushState(
          { ...(window.history.state || {}), rbGuard: true, rbGuardBase: false },
          "",
          landingRoute
        );
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isAuthenticated, authMode, landingRoute, navigate]);

  return null;
}

function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <AppShell>{children}</AppShell>;
}

function RootRedirect() {
  const { isAuthenticated, landingRoute } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getLastValidRoute() || landingRoute || "/map"} replace />;
}

function RouteRecoveryPage() {
  const { isAuthenticated, landingRoute, isWarden } = useAuth();
  const location = useLocation();
  const lastRoute = getLastValidRoute();
  const fallbackTarget = lastRoute || landingRoute || "/map";

  const content = (
    <Card
      title="In-App Route Recovery"
      subtitle={`Redirecting from "${location.pathname}" to an active dispatch view`}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <Banner tone="info" title="Active Session Preserved">
          Use the controls below to jump directly to any RaatBasera view without leaving the app.
        </Banner>
        <div className="rb-row">
          {isAuthenticated ? (
            <>
              <Link className="rb-btn rb-btn-primary" to="/map">
                Back to Map
              </Link>
              {fallbackTarget !== "/map" && (
                <Link className="rb-btn" to={fallbackTarget}>
                  Return to {formatRouteLabel(fallbackTarget)}
                </Link>
              )}
              <Link className="rb-btn" to="/war-room">
                Open War Room
              </Link>
              {isWarden && (
                <Link className="rb-btn" to="/warden">
                  Open Warden Console
                </Link>
              )}
            </>
          ) : (
            <Link className="rb-btn rb-btn-primary" to="/login">
              Go to Sign In
            </Link>
          )}
        </div>
      </div>
    </Card>
  );

  return isAuthenticated ? (
    <AppShell>{content}</AppShell>
  ) : (
    <div className="rb-login-wrap">{content}</div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <SnowfallLayer />
          <RouteTracker />
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route
              path="/login"
              element={
                <Suspense fallback={<RouteSkeleton isShell={false} />}>
                  <LoginPage />
                </Suspense>
              }
            />
            <Route
              path="/map"
              element={
                <ProtectedRoute>
                  <Suspense fallback={<RouteSkeleton />}>
                    <MapPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/shelters/:id"
              element={
                <ProtectedRoute>
                  <Suspense fallback={<RouteSkeleton />}>
                    <ShelterDetailPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/war-room"
              element={
                <ProtectedRoute>
                  <Suspense fallback={<RouteSkeleton />}>
                    <WarRoomPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/warden"
              element={
                <ProtectedRoute>
                  <Suspense fallback={<RouteSkeleton />}>
                    <WardenPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<RouteRecoveryPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
