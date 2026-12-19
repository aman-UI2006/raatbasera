import React from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import {
  formatRouteLabel,
  getPreviousValidRoute,
  isValidAppRoute,
} from "../hooks/useRouteMemory.js";
import Button from "./ui/Button.jsx";
import StatusTag from "./ui/StatusTag.jsx";
import { WinterRescueEmblem } from "./Visuals.jsx";

export default function AppShell({ children }) {
  const {
    user,
    isWarden,
    authMode,
    isLiveUnlinked,
    isSimulationMode,
    exitSimulationMode,
    signOut,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const stateFrom = location.state?.from;
  const candidateReturn =
    isValidAppRoute(stateFrom) && stateFrom !== location.pathname
      ? stateFrom
      : getPreviousValidRoute(location.pathname);
  const returnTarget = candidateReturn === "/warden" && !isWarden ? null : candidateReturn;

  const handleSignOut = () => {
    signOut();
    navigate("/login", { replace: true });
  };

  return (
    <div className="rb-shell">
      <header className="rb-topbar">
        <div className="rb-topbar-inner">
          <div className="rb-row">
            <NavLink to="/map" state={{ from: location.pathname }} className="rb-brand">
              <WinterRescueEmblem size={30} />
              <span>RaatBasera</span>
              <span className="rb-brand-code">v1</span>
            </NavLink>
            <nav className="rb-nav" aria-label="Primary navigation">
              <NavLink
                to="/map"
                state={{ from: location.pathname }}
                className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
              >
                Map
              </NavLink>
              <NavLink
                to="/war-room"
                state={{ from: location.pathname }}
                className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
              >
                War Room
              </NavLink>
              {isWarden && (
                <NavLink
                  to="/warden"
                  state={{ from: location.pathname }}
                  className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
                >
                  Warden Console
                </NavLink>
              )}
            </nav>
          </div>

          {user && (
            <div className="rb-user-bar">
              {authMode === "real" && isLiveUnlinked && (
                <StatusTag status="UNVERIFIED" text="UNLINKED REAL MAP" />
              )}
              {authMode === "real" && isSimulationMode && (
                <div className="rb-row">
                  <StatusTag status="SIMULATION" text="SIMULATION" />
                  <Button size="sm" onClick={exitSimulationMode}>
                    Exit Simulation
                  </Button>
                </div>
              )}
              {authMode === "sandbox" && (
                <StatusTag status="SIMULATION" text="JUDGE SANDBOX" />
              )}
              <div className="rb-user-meta">
                <div>
                  <strong className="rb-display">{user.email}</strong>
                </div>
                <div className="rb-mono rb-tabular">Role: {user.groups.join(", ") || "Authenticated"}</div>
              </div>
              <Button size="sm" onClick={handleSignOut}>
                Sign Out
              </Button>
            </div>
          )}
        </div>
      </header>
      <main className="rb-main">
        {(returnTarget || location.pathname !== "/map") && (
          <div className="rb-row" style={{ justifyContent: "space-between" }}>
            <div className="rb-row">
              {returnTarget && (
                <Link
                  className="rb-btn rb-btn-sm"
                  to={returnTarget}
                  state={{ from: location.pathname }}
                >
                  Return to {formatRouteLabel(returnTarget)}
                </Link>
              )}
              {location.pathname !== "/map" && returnTarget !== "/map" && (
                <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: location.pathname }}>
                  Back to Map
                </Link>
              )}
            </div>
            <span className="rb-muted rb-mono" style={{ fontSize: "11px" }}>
              Route: {location.pathname}
            </span>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
