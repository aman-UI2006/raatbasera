import React, { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { getHealth } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import {
  CurvedArrowIcon,
  VanMiniIcon,
  WardenLanternIcon,
  WinterRescueEmblem,
} from "../components/Visuals.jsx";
import { useAuth } from "../hooks/useAuth.js";

export default function LoginPage() {
  const {
    signIn,
    signUp,
    confirmSignUp,
    resendSignUpCode,
    signInDemo,
    isAuthenticated,
    authMode,
    landingRoute,
  } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [health, setHealth] = useState({ state: "loading", detail: "Checking /health..." });
  const [sandboxFocusPulse, setSandboxFocusPulse] = useState(false);
  const [authFocusPulse, setAuthFocusPulse] = useState(false);
  const sandboxRef = useRef(null);
  const authPanelRef = useRef(null);
  const pulseTimerRef = useRef(null);

  const triggerPulse = (setter) => {
    if (pulseTimerRef.current) {
      window.clearTimeout(pulseTimerRef.current);
    }
    setSandboxFocusPulse(false);
    setAuthFocusPulse(false);
    setter(true);
    pulseTimerRef.current = window.setTimeout(() => {
      setter(false);
      pulseTimerRef.current = null;
    }, 950);
  };

  const handlePreviewRaceFlow = () => {
    sandboxRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    triggerPulse(setSandboxFocusPulse);
  };

  const handleInspectRbac = () => {
    authPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    triggerPulse(setAuthFocusPulse);
    const emailInput = document.getElementById("login-email");
    emailInput?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const controller = new AbortController();
    getHealth({ signal: controller.signal })
      .then((res) => {
        const serviceName = String(res.service || "raatbasera").replace(/-v\d+$/i, "");
        setHealth({
          state: "ok",
          detail: `${serviceName} | ${res.region} | ${res.table} | 100% AWS Serverless Native`,
        });
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setHealth({ state: "error", detail: err.message || "API unreachable" });
      });
    return () => {
      controller.abort();
      if (pulseTimerRef.current) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError(null);
    setNotice("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      if (mode === "signin") {
        const next = await signIn(email, password);
        const isWarden = next.user.groups.includes("Wardens");
        navigate(isWarden ? "/warden" : "/map", { replace: true });
      } else if (mode === "signup") {
        const res = await signUp(email, password);
        if (res.userConfirmed) {
          const next = await signIn(email, password);
          const isWarden = next.user.groups.includes("Wardens");
          navigate(isWarden ? "/warden" : "/map", { replace: true });
        } else {
          setVerifyCode("");
          setMode("verify");
          setNotice(
            `Verification code sent to ${res.destination}. Confirm your email to join the Volunteers group.`
          );
        }
      } else if (mode === "verify") {
        await confirmSignUp(email, verifyCode);
        if (password) {
          const next = await signIn(email, password);
          const isWarden = next.user.groups.includes("Wardens");
          navigate(isWarden ? "/warden" : "/map", { replace: true });
        } else {
          setVerifyCode("");
          setMode("signin");
          setNotice("Email verified and Volunteer access enabled. Sign in to continue.");
        }
      }
    } catch (err) {
      const code = err?.code || "";
      setError({ code, message: err?.message || "Authentication failed" });
      if (code === "UserNotConfirmedException") {
        setMode("verify");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendCode = async () => {
    if (!email.trim()) {
      setError({ code: "ValidationError", message: "Enter your email address first." });
      return;
    }
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      const res = await resendSignUpCode(email);
      setNotice(`Fresh verification code sent to ${res.destination}.`);
    } catch (err) {
      setError({ code: err?.code || "", message: err?.message || "Could not resend code" });
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxSignIn = async (roleKey, targetRoute) => {
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      await signInDemo(roleKey, targetRoute);
      navigate(targetRoute, { replace: true });
    } catch (err) {
      setError({ code: err?.code || "", message: err?.message || "Sandbox sign-in failed" });
    } finally {
      setBusy(false);
    }
  };

  if (isAuthenticated && authMode === "real" && landingRoute) {
    return <Navigate to={landingRoute} replace />;
  }

  return (
    <div className="rb-login-wrap">
      {error && (
        <Banner
          tone="danger"
          title={error.code ? `Authentication Error (${error.code})` : "Authentication Error"}
        >
          {error.message}
        </Banner>
      )}

      {notice && (
        <Banner tone="info" title="Account Verification">
          {notice}
        </Banner>
      )}

      <div className="rb-login-editorial">
        <section className="rb-grid-backdrop rb-sticker-host rb-enter rb-enter--1" aria-label="RaatBasera Dispatch Hero">
          <div className="rb-snow-field" aria-hidden="true">
            <span className="rb-hero-sparkle rb-hero-sparkle--1" />
            <span className="rb-hero-sparkle rb-hero-sparkle--2" />
            <span className="rb-hero-sparkle rb-hero-sparkle--3" />
            <span className="rb-hero-sparkle rb-hero-sparkle--4" />
            <span className="rb-hero-sparkle rb-hero-sparkle--5" />
          </div>
          <div className="rb-row" style={{ position: "relative", zIndex: 2, justifyContent: "space-between", alignItems: "center" }}>
            <div className="rb-header-brand">
              <WinterRescueEmblem size={64} />
              <span className="rb-hero-micro-tag">
                Delhi-NCR Night Dispatch · Atomic Bed Locks
              </span>
            </div>
            <span className="rb-region-pill">
              <span className="rb-region-dot" aria-hidden="true" />
              <span>ap-southeast-2</span>
            </span>
          </div>

          <div className="rb-hero-split">
            <div className="rb-hero-left-col">
              <div className="rb-hero-title-row">
                <h1 className="rb-hero-title rb-hero-stacked">
                  <span>Every Bed</span>
                  <span>
                    <span className="rb-highlight-box">VERIFIED.</span>
                  </span>
                  <span>Every Night.</span>
                </h1>

                <div
                  className="rb-bilingual-lockup rb-bilingual-lockup--headline"
                  aria-label="RaatBasera bilingual mark"
                >
                  <div className="rb-bilingual-text">
                    <span className="rb-bilingual-hi">रात बसेरा</span>
                    <span className="rb-bilingual-en">RAATBASERA</span>
                  </div>
                </div>
              </div>

              <div className="rb-hero-copy-block">
                <p className="rb-hero-subtitle">
                  Real-time night shelter bed coordination across Delhi-NCR so outreach vans never arrive to locked doors or stale counts.
                </p>
                <div className="rb-trust-pills" aria-label="Core dispatch guarantees">
                  <span className="rb-trust-pill">Atomic Bed Locks</span>
                  <span className="rb-trust-pill">2-Hr Heartbeat Guard</span>
                  <span className="rb-trust-pill">Step Functions Auto-Release</span>
                </div>
              </div>
            </div>

            <section
              ref={sandboxRef}
              className={`rb-sandbox-spotlight ${sandboxFocusPulse ? "rb-sandbox-spotlight--pulse" : ""}`.trim()}
              aria-label="1-Click Simulation Sandbox"
            >
              <div className="rb-sandbox-header">
                <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                  <h2 className="rb-sandbox-title">1-CLICK SIMULATION SANDBOX</h2>
                  <span className="rb-sandbox-badge">
                    REAL COGNITO JWT AUTHORIZER · FULLY PROVISIONED
                  </span>
                </div>
                <div className="rb-sandbox-callout" aria-hidden="true">
                  <span>TEST ATOMIC LOCKS &amp; RBAC IN 1 CLICK</span>
                  <CurvedArrowIcon />
                </div>
              </div>

              <div className="rb-sandbox-cta-stack">
                <button
                  type="button"
                  className="rb-sandbox-cta rb-sandbox-cta--volunteer"
                  disabled={busy}
                  onClick={() => handleSandboxSignIn("volunteer1", "/map")}
                >
                  <span className="rb-row" style={{ gap: "9px" }}>
                    <VanMiniIcon />
                    <span>Sign In as Patrol Van #1 (Volunteer)</span>
                  </span>
                  <span className="rb-role-chip">ROLE: VOLUNTEER</span>
                </button>

                <button
                  type="button"
                  className="rb-sandbox-cta rb-sandbox-cta--warden"
                  disabled={busy}
                  onClick={() => handleSandboxSignIn("warden", "/warden")}
                >
                  <span className="rb-row" style={{ gap: "9px" }}>
                    <WardenLanternIcon />
                    <span>Sign In as Shelter Warden</span>
                  </span>
                  <span className="rb-role-chip">ROLE: WARDEN</span>
                </button>
              </div>

              <div className="rb-sandbox-footer">
                Concurrency Verified · 15s Demo TTL · 403 Role-Based Guardrails · Step Functions Auto-Release
              </div>
            </section>
          </div>

          <div className="rb-hero-lower-rule">
            <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
              Volunteers self-register via email OTP on an unlinked prototype map with opt-in simulation; Wardens are admin-provisioned.
            </div>
            <div className="rb-preview-triggers">
              <Button type="button" size="sm" onClick={handlePreviewRaceFlow}>
                Preview Race Flow
              </Button>
              <Button type="button" size="sm" onClick={handleInspectRbac}>
                Inspect RBAC
              </Button>
            </div>
          </div>
          <img
            src="/visuals/rb-lantern.png"
            alt=""
            width={92}
            height={92}
            aria-hidden="true"
            className="rb-pixel-sticker rb-pixel-sticker--br"
          />
        </section>

        <div ref={authPanelRef} className="rb-enter rb-enter--2">
          <Card
            className={`rb-auth-dock ${authFocusPulse ? "rb-auth-dock--pulse" : ""}`.trim()}
            title={
              mode === "signin"
                ? "Amazon Cognito Sign In"
                : mode === "signup"
                ? "Create Account (Volunteer)"
                : "Verify Email Code"
            }
            subtitle="Direct Cognito auth against RaatBaseraUserPool (Volunteers self-signup; Wardens admin-provisioned)"
            actions={
              <div className="rb-row">
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "signin" ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => switchMode("signin")}
                >
                  Sign In
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "signup" ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => switchMode("signup")}
                >
                  Create Account (Volunteer)
                </Button>
              </div>
            }
          >
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div className={mode !== "verify" ? "rb-auth-grid" : undefined}>
                <div className="rb-field">
                  <label className="rb-label" htmlFor="login-email">
                    Email Address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    className="rb-input"
                    placeholder="volunteer@raatbasera.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                {mode !== "verify" && (
                  <div className="rb-field">
                    <label className="rb-label" htmlFor="login-password">
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      required
                      className="rb-input"
                      placeholder={
                        mode === "signup"
                          ? "Min 8 chars (upper, lower, number, symbol)"
                          : "Enter Cognito password"
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {mode === "verify" && (
                <div className="rb-field">
                  <label className="rb-label" htmlFor="verify-code">
                    Email Verification Code
                  </label>
                  <input
                    id="verify-code"
                    type="text"
                    inputMode="numeric"
                    required
                    className="rb-input rb-mono"
                    placeholder="6-digit code from email"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value.replace(/\s+/g, ""))}
                  />
                </div>
              )}

              {mode === "signup" && (
                <p className="rb-muted" style={{ margin: 0, fontSize: "12px" }}>
                  Self-signup assigns the <strong>Volunteers</strong> group upon email confirmation. Shelter{" "}
                  <strong>Wardens</strong> are provisioned by an administrator.
                </p>
              )}

              <div className="rb-row">
                <Button type="submit" variant="primary" disabled={busy}>
                  {busy
                    ? "Please wait..."
                    : mode === "signin"
                    ? "Sign In"
                    : mode === "signup"
                    ? "Create Volunteer Account"
                    : "Verify & Sign In"}
                </Button>

                {mode === "verify" && (
                  <>
                    <Button type="button" size="sm" disabled={busy} onClick={handleResendCode}>
                      Resend Code
                    </Button>
                    <Button type="button" size="sm" disabled={busy} onClick={() => switchMode("signin")}>
                      Back to Sign In
                    </Button>
                  </>
                )}

                {mode === "signin" && (
                  <Button type="button" size="sm" disabled={busy} onClick={() => switchMode("verify")}>
                    Have a Code? Verify Email
                  </Button>
                )}
              </div>
            </form>
          </Card>
        </div>
      </div>

      <Card className="rb-health-strip rb-enter rb-enter--3">
        <div className="rb-row" style={{ justifyContent: "space-between" }}>
          <div className="rb-row">
            <StatusTag
              status={health.state === "ok" ? "VERIFIED" : health.state === "error" ? "FULL" : "UNVERIFIED"}
              text={health.state === "ok" ? "API Connected" : health.state === "error" ? "API Offline" : "Checking"}
            />
            <span className="rb-mono rb-tabular" style={{ fontSize: "12px" }}>
              GET /health - {health.detail}
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
