import React, { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { getHealth } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import { useAuth } from "../hooks/useAuth.js";

export default function LoginPage() {
  const { signIn, signInDemo, isAuthenticated, authMode, landingRoute } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState({ state: "loading", detail: "Checking /health..." });

  useEffect(() => {
    let active = true;
    getHealth()
      .then((res) => {
        if (!active) return;
        setHealth({
          state: "ok",
          detail: `${res.service} | ${res.region} | ${res.table}`,
        });
      })
      .catch((err) => {
        if (!active) return;
        setHealth({ state: "error", detail: err.message || "API unreachable" });
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const next = await signIn(email, password);
      const isWarden = next.user.groups.includes("Wardens");
      navigate(isWarden ? "/warden" : "/map", { replace: true });
    } catch (err) {
      setError(err.message || "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxSignIn = async (roleKey, targetRoute) => {
    setError("");
    setBusy(true);
    try {
      await signInDemo(roleKey, targetRoute);
      navigate(targetRoute, { replace: true });
    } catch (err) {
      setError(err.message || "Sandbox sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  if (isAuthenticated && authMode === "real" && landingRoute) {
    return <Navigate to={landingRoute} replace />;
  }

  return (
    <div className="rb-login-wrap">
      <div className="rb-row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px" }}>RaatBasera v1</h1>
          <p className="rb-muted" style={{ margin: "4px 0 0" }}>
            Delhi-NCR Night Shelter Atomic Bed Dispatch &amp; Verification
          </p>
        </div>
        <span className="rb-brand-code">ap-southeast-2</span>
      </div>

      {error && (
        <Banner tone="danger" title="Authentication Error">
          {error}
        </Banner>
      )}

      <div className="rb-grid-2">
        <Card title="Amazon Cognito Sign In" subtitle="Direct USER_PASSWORD_AUTH against Cognito User Pool">
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div className="rb-field">
              <label className="rb-label" htmlFor="login-email">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                className="rb-input"
                placeholder="volunteer-demo@raatbasera.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="rb-field">
              <label className="rb-label" htmlFor="login-password">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                className="rb-input"
                placeholder="Enter Cognito password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Signing In..." : "Sign In"}
            </Button>
          </form>
        </Card>

        <Card
          title="1-Click Judge Sandbox"
          subtitle="Signs in using real provisioned Cognito accounts & JWT Authorizer"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => handleSandboxSignIn("volunteer1", "/map")}
            >
              Sign In as Patrol Van #1 (Volunteer)
            </Button>
            <Button
              disabled={busy}
              onClick={() => handleSandboxSignIn("warden", "/warden")}
            >
              Sign In as Shelter Warden
            </Button>
            <Button
              disabled={busy}
              onClick={() => handleSandboxSignIn("volunteer1", "/war-room")}
            >
              Launch Race-Condition War Room
            </Button>
            <p className="rb-muted" style={{ margin: "6px 0 0", fontSize: "12px" }}>
              Sandbox roles enforce real HTTP API JWT checks and DynamoDB atomic locking.
            </p>
          </div>
        </Card>
      </div>

      <Card>
        <div className="rb-row" style={{ justifyContent: "space-between" }}>
          <div className="rb-row">
            <StatusTag
              status={health.state === "ok" ? "VERIFIED" : health.state === "error" ? "FULL" : "UNVERIFIED"}
              text={health.state === "ok" ? "API Connected" : health.state === "error" ? "API Offline" : "Checking"}
            />
            <span className="rb-mono" style={{ fontSize: "12px" }}>
              GET /health — {health.detail}
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
