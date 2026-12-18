import React from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import AppShell from "./components/AppShell.jsx";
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
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  useRouteMemory(location.pathname, isAuthenticated);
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
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getLastValidRoute()} replace />;
}

function RouteRecoveryPage() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  const lastRoute = getLastValidRoute();

  const content = (
    <Card
      title="Route Recovery"
      subtitle={`Requested path "${location.pathname}" did not match an active view`}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <Banner tone="info" title="In-App Navigation Recovery">
          Use the controls below to jump directly to a valid RaatBasera view without relying on browser history.
        </Banner>
        <div className="rb-row">
          {isAuthenticated ? (
            <>
              <Link className="rb-btn rb-btn-primary" to="/map">
                Back to Map
              </Link>
              {lastRoute !== "/map" && (
                <Link className="rb-btn" to={lastRoute}>
                  Return to {formatRouteLabel(lastRoute)}
                </Link>
              )}
              <Link className="rb-btn" to="/war-room">
                Open War Room
              </Link>
              <Link className="rb-btn" to="/warden">
                Open Warden Console
              </Link>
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
