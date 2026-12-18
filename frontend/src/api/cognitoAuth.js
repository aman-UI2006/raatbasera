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

const COGNITO_ERROR_MESSAGES = {
  UsernameExistsException:
    "An account with this email already exists. Switch to Sign In or verify your pending email code.",
  CodeMismatchException:
    "The verification code is incorrect. Double-check the 6-digit code from your email and try again.",
  ExpiredCodeException:
    "That verification code has expired. Click Resend Code to request a fresh verification email.",
  InvalidPasswordException:
    "Password does not meet requirements: at least 8 characters with uppercase, lowercase, number, and symbol.",
  UserNotConfirmedException:
    "Your email is not verified yet. Enter the verification code sent to your email to confirm your account.",
  NotAuthorizedException: "Incorrect email or password.",
  LimitExceededException: "Too many attempts. Please wait a moment before trying again.",
  TooManyRequestsException: "Too many requests. Please wait a moment before trying again.",
};

export class CognitoAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CognitoAuthError";
    this.code = code;
  }
}

function parseCognitoErrorCode(data) {
  const raw = data?.__type || data?.code || data?.Code || "";
  const afterHash = String(raw).split("#").pop() || "";
  return afterHash.split(":")[0].trim() || "CognitoError";
}

async function callCognito(target, payload) {
  if (!COGNITO_CLIENT_ID) {
    throw new CognitoAuthError("ConfigError", "VITE_COGNITO_CLIENT_ID is not configured");
  }

  const endpoint = `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const code = parseCognitoErrorCode(data);
    const serverMsg = data.message || data.Message || "Cognito request failed";
    const friendlyMsg = COGNITO_ERROR_MESSAGES[code] || serverMsg;
    throw new CognitoAuthError(code, friendlyMsg);
  }
  return data;
}

export async function signInWithCognito(email, password) {
  const cleanEmail = email.trim();
  const data = await callCognito("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: COGNITO_CLIENT_ID,
    AuthParameters: {
      USERNAME: cleanEmail,
      PASSWORD: password,
    },
  });

  const auth = data.AuthenticationResult;
  if (!auth?.IdToken) {
    throw new CognitoAuthError("CognitoError", "Cognito did not return an IdToken");
  }

  const claims = decodeJwtPayload(auth.IdToken);
  return {
    idToken: auth.IdToken,
    accessToken: auth.AccessToken || "",
    refreshToken: auth.RefreshToken || "",
    user: {
      sub: claims.sub,
      email: claims.email || cleanEmail,
      groups: normalizeGroups(claims["cognito:groups"]),
      exp: Number(claims.exp || 0),
    },
  };
}

export async function signUpWithCognito(email, password) {
  const cleanEmail = email.trim();
  const data = await callCognito("SignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: cleanEmail,
    Password: password,
    UserAttributes: [{ Name: "email", Value: cleanEmail }],
  });
  return {
    userConfirmed: Boolean(data.UserConfirmed),
    userSub: data.UserSub || "",
    destination: data.CodeDeliveryDetails?.Destination || cleanEmail,
  };
}

export async function confirmSignUpWithCognito(email, confirmationCode) {
  await callCognito("ConfirmSignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email.trim(),
    ConfirmationCode: String(confirmationCode || "").trim(),
  });
  return { confirmed: true };
}

export async function resendSignUpCodeWithCognito(email) {
  const data = await callCognito("ResendConfirmationCode", {
    ClientId: COGNITO_CLIENT_ID,
    Username: email.trim(),
  });
  return {
    destination: data.CodeDeliveryDetails?.Destination || email.trim(),
  };
}

export async function signInDemoAccount(roleKey) {
  const account = DEMO_ACCOUNTS[roleKey];
  if (!account) {
    throw new Error(`Unknown demo account: ${roleKey}`);
  }
  return signInWithCognito(account.email, account.password);
}
