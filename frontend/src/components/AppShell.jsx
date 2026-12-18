import React from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import Button from "./ui/Button.jsx";

export default function AppShell({ children }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = () => {
    signOut();
    navigate("/login", { replace: true });
  };

  return (
    <div className="rb-shell">
      <header className="rb-topbar">
        <div className="rb-topbar-inner">
          <div className="rb-row">
            <NavLink to="/map" className="rb-brand">
              <span>RaatBasera</span>
              <span className="rb-brand-code">v1</span>
            </NavLink>
            <nav className="rb-nav" aria-label="Primary navigation">
              <NavLink
                to="/map"
                className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
              >
                Map
              </NavLink>
              <NavLink
                to="/war-room"
                className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
              >
                War Room
              </NavLink>
              <NavLink
                to="/warden"
                className={({ isActive }) => `rb-nav-link ${isActive ? "active" : ""}`.trim()}
              >
                Warden Console
              </NavLink>
            </nav>
          </div>

          {user && (
            <div className="rb-user-bar">
              <div className="rb-user-meta">
                <div>
                  <strong>{user.email}</strong>
                </div>
                <div>Role: {user.groups.join(", ") || "Authenticated"}</div>
              </div>
              <Button size="sm" onClick={handleSignOut}>
                Sign Out
              </Button>
            </div>
          )}
        </div>
      </header>
      <main className="rb-main">{children}</main>
    </div>
  );
}
