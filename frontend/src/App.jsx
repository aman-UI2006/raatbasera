import React, { useEffect, useRef } from "react";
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
import SnowfallLayer from "./components/SnowfallLayer.jsx";
import Banner from "./components/ui/Banner.jsx";
import Card from "./components/ui/Card.jsx";
import { AuthProvider, useAuth } from "./hooks/useAuth.js";
import {
  formatRouteLabel,
  getLastValidRoute,
  useRouteMemory,
} from "./hooks/useRouteMemory.js";
import LoginPage from "./pages/LoginPage.jsx";
import MapPage from "./pages/MapPage.jsx";
import ShelterDetailPage from "./pages/ShelterDetailPage.jsx";
import WarRoomPage from "./pages/WarRoomPage.jsx";
import WardenPage from "./pages/WardenPage.jsx";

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
    <AuthProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SnowfallLayer />
        <RouteTracker />
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/map"
            element={
              <ProtectedRoute>
                <MapPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/shelters/:id"
            element={
              <ProtectedRoute>
                <ShelterDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/war-room"
            element={
              <ProtectedRoute>
                <WarRoomPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/warden"
            element={
              <ProtectedRoute>
                <WardenPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<RouteRecoveryPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
