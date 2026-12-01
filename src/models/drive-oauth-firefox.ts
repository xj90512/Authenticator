import type { Encryption } from "./encryption";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SESSION_KEY = "firefoxDriveSession";

export type FirefoxDriveClient = { clientId: string; clientSecret: string };
type Credentials = FirefoxDriveClient & { refreshToken?: string };
type Access = { accessToken: string; expiresAt: number };

export function firefoxDriveRedirect() {
  const identityHost = new URL(chrome.identity.getRedirectURL()).hostname;
  return `http://127.0.0.1/mozoauth2/${identityHost.split(".")[0]}`;
}

export function isFirefoxDriveClient(
  value: unknown,
): value is FirefoxDriveClient {
  if (!value || typeof value !== "object") {
    return false;
  }
  const { clientId, clientSecret } = value as Partial<FirefoxDriveClient>;
  return (
    typeof clientId === "string" &&
    /^[a-z\d-]+\.apps\.googleusercontent\.com$/i.test(clientId) &&
    typeof clientSecret === "string" &&
    /^[\x21-\x7e]{1,512}$/.test(clientSecret)
  );
}

function toBase64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function readFirefoxDriveCode(
  response: string,
  redirect: string,
  state: string,
) {
  const result = new URL(response);
  const expected = new URL(redirect);
  if (
    result.origin !== expected.origin ||
    result.pathname !== expected.pathname ||
    result.searchParams.get("state") !== state ||
    result.searchParams.has("error")
  ) {
    return undefined;
  }
  return result.searchParams.get("code") || undefined;
}

async function googlePost(url: string, fields: Record<string, string>) {
  return fetch(url, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(15_000),
  });
}

async function exchangeToken(
  client: FirefoxDriveClient,
  form: Record<string, string>,
) {
  const response = await googlePost(TOKEN_ENDPOINT, {
    client_id: client.clientId,
    client_secret: client.clientSecret,
    ...form,
  });
  if (!response.ok) {
    // The response can contain app or request details. Do not log it.
    return undefined;
  }
  const data = await response.json();
  if (
    typeof data.access_token !== "string" ||
    !data.access_token ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0 ||
    (data.scope && !data.scope.split(" ").includes(DRIVE_SCOPE))
  ) {
    return undefined;
  }
  return {
    access: {
      accessToken: data.access_token as string,
      expiresAt: Date.now() + Number(data.expires_in) * 1000,
    },
    refreshToken:
      typeof data.refresh_token === "string" ? data.refresh_token : undefined,
  };
}

export async function authorizeFirefoxDrive(client: FirefoxDriveClient) {
  if (!isFirefoxDriveClient(client)) {
    return undefined;
  }
  const redirectUri = firefoxDriveRedirect();
  const state = crypto.randomUUID();
  const verifier = toBase64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: toBase64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  }).toString();
  // Firefox reads the redirect URI from the authorization URL.
  const callback = await chrome.identity.launchWebAuthFlow({
    url: url.href,
    interactive: true,
  });
  const code = callback && readFirefoxDriveCode(callback, redirectUri, state);
  if (!code) {
    return undefined;
  }
  const result = await exchangeToken(client, {
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  if (!result?.refreshToken) {
    return undefined;
  }
  return {
    access: result.access,
    credentials: {
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      refreshToken: result.refreshToken,
    },
  };
}

export async function readFirefoxDriveCredentials(
  encrypted: string | undefined,
  encryption?: Encryption,
): Promise<Credentials | undefined> {
  if (!encrypted || !encryption?.getEncryptionStatus()) {
    return undefined;
  }
  const text = await encryption.getDecryptedString(encrypted);
  if (!text) {
    return undefined;
  }
  try {
    const data = JSON.parse(text);
    if (isFirefoxDriveClient(data)) {
      return {
        clientId: data.clientId,
        clientSecret: data.clientSecret,
        refreshToken:
          typeof (data as Credentials).refreshToken === "string"
            ? (data as Credentials).refreshToken
            : undefined,
      };
    }
  } catch {
    // A malformed local credential record needs a new sign-in.
  }
  return undefined;
}

export function rememberFirefoxDrive(access: Access) {
  return chrome.storage.session.set({ [SESSION_KEY]: access });
}

export async function firefoxDriveToken(
  encrypted?: string,
  encryption?: Encryption,
) {
  const { [SESSION_KEY]: current } =
    await chrome.storage.session.get(SESSION_KEY);
  const cached = current as Access | undefined;
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return cached.accessToken;
  }
  const credentials = await readFirefoxDriveCredentials(encrypted, encryption);
  if (!credentials?.refreshToken) {
    return undefined;
  }
  const result = await exchangeToken(credentials, {
    refresh_token: credentials.refreshToken,
    grant_type: "refresh_token",
  });
  if (!result) {
    return undefined;
  }
  await rememberFirefoxDrive(result.access);
  return result.access.accessToken;
}

export function clearFirefoxDriveAccess() {
  return chrome.storage.session.remove(SESSION_KEY);
}

export async function revokeFirefoxDrive(refreshToken: string) {
  await googlePost(REVOKE_ENDPOINT, { token: refreshToken }).catch(
    () => undefined,
  );
}
