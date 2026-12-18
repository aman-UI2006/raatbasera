const COGNITO_REGION = import.meta.env.VITE_COGNITO_REGION || "ap-southeast-2";
const COGNITO_CLIENT_ID = import.meta.env.VITE_COGNITO_CLIENT_ID || "";
const DEMO_PASSWORD = import.meta.env.VITE_DEMO_PASSWORD || "RaatBasera#2026";

export const DEMO_ACCOUNTS = {
  volunteer1: {
    key: "volunteer1",
    label: "Patrol Van #1 (Volunteer)",
    email: "volunteer-demo@raatbasera.in",
    password: DEMO_PASSWORD,
    expectedGroup: "Volunteers",
  },
  volunteer2: {
    key: "volunteer2",
    label: "Patrol Van #2 (Volunteer)",
    email: "volunteer2-demo@raatbasera.in",
    password: DEMO_PASSWORD,
    expectedGroup: "Volunteers",
  },
  warden: {
    key: "warden",
    label: "Shelter Warden",
    email: "warden-demo@raatbasera.in",
    password: DEMO_PASSWORD,
    expectedGroup: "Wardens",
  },
};

export function decodeJwtPayload(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid JWT token format");
  }
  const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json);
}

function normalizeGroups(rawGroups) {
  if (!rawGroups) return [];
  if (Array.isArray(rawGroups)) return rawGroups.map((g) => String(g).trim()).filter(Boolean);
  if (typeof rawGroups === "string") {
    return rawGroups
      .replace(/^\[|\]$/g, "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export async function signInWithCognito(email, password) {
  if (!COGNITO_CLIENT_ID) {
    throw new Error("VITE_COGNITO_CLIENT_ID is not configured");
  }

  const endpoint = `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
    },
    body: JSON.stringify({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: COGNITO_CLIENT_ID,
      AuthParameters: {
        USERNAME: email.trim(),
        PASSWORD: password,
      },
    }),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data.message || data.Message || "Cognito sign-in failed";
    throw new Error(msg);
  }

  const auth = data.AuthenticationResult;
  if (!auth?.IdToken) {
    throw new Error("Cognito did not return an IdToken");
  }

  const claims = decodeJwtPayload(auth.IdToken);
  return {
    idToken: auth.IdToken,
    accessToken: auth.AccessToken || "",
    refreshToken: auth.RefreshToken || "",
    user: {
      sub: claims.sub,
      email: claims.email || email.trim(),
      groups: normalizeGroups(claims["cognito:groups"]),
      exp: Number(claims.exp || 0),
    },
  };
}

export async function signInDemoAccount(roleKey) {
  const account = DEMO_ACCOUNTS[roleKey];
  if (!account) {
    throw new Error(`Unknown demo account: ${roleKey}`);
  }
  return signInWithCognito(account.email, account.password);
}
