import { cloudBackupAllowed } from "../utils";
import { isFirefox } from "../browser";
import { Encryption } from "./encryption";
import { UserSettings } from "./settings";
import { EntryStorage, ManagedStorage } from "./storage";

export const DRIVE_ORIGIN = "https://www.googleapis.com/*";
export const DRIVE_REVOKE_ORIGIN = "https://oauth2.googleapis.com/*";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_KEY = "googleDriveSession";

type DriveSession = { token: string; expiresAt: number };

export function driveOAuthRedirect() {
  const redirect = chrome.identity.getRedirectURL();
  return isFirefox
    ? `http://127.0.0.1/mozoauth2/${new URL(redirect).hostname.split(".")[0]}`
    : redirect;
}

export async function driveConfigured() {
  if (chrome.runtime.getManifest().oauth2?.client_id) {
    return true;
  }
  return Boolean(await webClientId());
}

async function webClientId(): Promise<string | undefined> {
  try {
    const response = await fetch(chrome.runtime.getURL("drive-oauth.json"));
    if (response.ok) {
      return (await response.json()).clientId;
    }
  } catch {
    // The package was built without a web OAuth client.
  }
  return undefined;
}

export function parseDriveOAuthCallback(
  response: string,
  redirect: string,
  state: string,
): DriveSession | undefined {
  const url = new URL(response);
  const expected = new URL(redirect);
  const params = new URLSearchParams(url.hash.slice(1));
  const token = params.get("access_token");
  const expiresIn = Number(params.get("expires_in"));
  if (
    url.origin !== expected.origin ||
    url.pathname !== expected.pathname ||
    params.get("state") !== state ||
    !token ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0
  ) {
    return undefined;
  }
  return { token, expiresAt: Date.now() + expiresIn * 1000 };
}

async function getDriveToken(
  interactive: boolean,
): Promise<string | undefined> {
  if (chrome.runtime.getManifest().oauth2?.client_id) {
    const result = await chrome.identity.getAuthToken({ interactive });
    return result.token;
  }
  const clientId = await webClientId();
  if (!clientId) {
    return undefined;
  }
  if (!interactive) {
    const { [TOKEN_KEY]: session } =
      await chrome.storage.session.get(TOKEN_KEY);
    const cached = session as DriveSession | undefined;
    if (cached && cached.expiresAt > Date.now() + 30_000) {
      return cached.token;
    }
  }
  const redirect = driveOAuthRedirect();
  const state = crypto.randomUUID();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "token",
    scope: DRIVE_SCOPE,
    state,
    prompt: interactive ? "select_account" : "none",
  }).toString();
  // Firefox requires the explicit redirect_uri option for its loopback URL.
  const details = isFirefox
    ? { url: url.href, interactive, redirect_uri: redirect }
    : { url: url.href, interactive };
  const response = await chrome.identity.launchWebAuthFlow(details);
  const session =
    response && parseDriveOAuthCallback(response, redirect, state);
  if (!session) {
    return undefined;
  }
  await chrome.storage.session.set({ [TOKEN_KEY]: session });
  return session.token;
}

export async function connectDrive() {
  const { cachedPassphrase, cachedKeyId } = await chrome.storage.session.get();
  const disabled = await ManagedStorage.get("disableBackup", false);
  if (!cachedPassphrase || !cachedKeyId || disabled) {
    return false;
  }
  const token = await getDriveToken(true);
  if (!token) {
    return false;
  }
  const current = await chrome.storage.session.get();
  if (
    cachedPassphrase !== current.cachedPassphrase ||
    cachedKeyId !== current.cachedKeyId
  ) {
    await clearDriveToken(token);
    return false;
  }
  await UserSettings.updateItems();
  UserSettings.items.driveConnected = true;
  await UserSettings.commitItems();
  return true;
}

async function clearDriveToken(token?: string) {
  await chrome.storage.session.remove(TOKEN_KEY);
  if (token && chrome.runtime.getManifest().oauth2?.client_id) {
    await chrome.identity
      .removeCachedAuthToken({ token })
      .catch(() => undefined);
  }
}

export async function disconnectDrive() {
  await UserSettings.updateItems();
  delete UserSettings.items.driveConnected;
  await UserSettings.commitItems();

  const { [TOKEN_KEY]: session } = await chrome.storage.session.get(TOKEN_KEY);
  const token: string | undefined =
    (session as DriveSession | undefined)?.token ??
    (chrome.runtime.getManifest().oauth2?.client_id
      ? await getDriveToken(false).catch(() => undefined)
      : undefined);
  await clearDriveToken(token);
  if (token) {
    void fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      body: new URLSearchParams({ token }),
    }).catch(() => undefined);
  }
}

export class Drive {
  async upload(encryption?: Encryption) {
    if (!encryption || !cloudBackupAllowed(encryption)) {
      return false;
    }
    const disabled = await ManagedStorage.get("disableBackup", false);
    await UserSettings.updateItems();
    if (disabled || !UserSettings.items.driveConnected) {
      return false;
    }

    const data = await EntryStorage.backupGetExport(encryption, true);
    const date = new Date().toISOString().slice(0, 10);
    const boundary = crypto.randomUUID();
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({
        name: `Authenticator-${date}.json`,
        mimeType: "application/json",
      }),
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`,
      JSON.stringify(data),
      `\r\n--${boundary}--\r\n`,
    ]);

    const upload = async (token: string) =>
      fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": `multipart/related; boundary=${boundary}`,
          },
          body,
        },
      );

    let token = await getDriveToken(false).catch(() => undefined);
    if (!token) {
      return false;
    }
    let response = await upload(token);
    if (response.status === 401) {
      await clearDriveToken(token);
      token = await getDriveToken(false).catch(() => undefined);
      if (!token) {
        return false;
      }
      response = await upload(token);
    }
    return response.ok && Boolean((await response.json()).id);
  }
}
