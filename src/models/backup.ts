import {
  clearFirefoxDriveAccess,
  readFirefoxDriveCredentials,
} from "./drive-oauth-firefox";
import { cloudBackupAllowed } from "../utils";
import { isFirefox } from "../browser";
import { Encryption } from "./encryption";
import { UserSettings } from "./settings";
import { EntryStorage, ManagedStorage } from "./storage";

declare const __FIREFOX_RELEASE__: boolean;

export const DRIVE_ORIGIN = "https://www.googleapis.com/*";
export const DRIVE_REVOKE_ORIGIN = "https://oauth2.googleapis.com/*";
const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_KEY = "googleDriveSession";
const driveAvailable = !__FIREFOX_RELEASE__ && !isFirefox;

type DriveSession = { token: string; expiresAt: number };

export async function saveICloudBackup(encryption: Encryption) {
  if (!cloudBackupAllowed(encryption)) {
    return;
  }
  const data = await EntryStorage.backupGetExport(encryption, true);
  const json = encodeURIComponent(JSON.stringify(data, null, 2));
  const date = new Date().toISOString().slice(0, 10);
  await chrome.downloads.download({
    url: `data:application/json;charset=utf-8,${json}`,
    filename: `Authenticator-${date}.json`,
    saveAs: true,
  });
}

export async function driveConfigured() {
  if (!driveAvailable) {
    return false;
  }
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
  const redirect = chrome.identity.getRedirectURL();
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
  const response = await chrome.identity.launchWebAuthFlow({
    url: url.href,
    interactive,
  });
  const session =
    response && parseDriveOAuthCallback(response, redirect, state);
  if (!session) {
    return undefined;
  }
  await chrome.storage.session.set({ [TOKEN_KEY]: session });
  return session.token;
}

export async function connectDrive() {
  if (!driveAvailable) {
    return false;
  }
  const { cachedPassphrase, cachedKeyId } = await chrome.storage.session.get();
  const disabled = await ManagedStorage.get("disableBackup", false);
  if (!cachedPassphrase || !cachedKeyId || disabled) {
    return false;
  }
  await UserSettings.updateItems();
  const token = await getDriveToken(true);
  if (!token) {
    return false;
  }
  const current = await chrome.storage.session.get();
  await UserSettings.updateItems();
  if (
    cachedPassphrase !== current.cachedPassphrase ||
    cachedKeyId !== current.cachedKeyId
  ) {
    await clearDriveToken(token);
    return false;
  }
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

export async function disconnectDrive(removeClient = false) {
  await UserSettings.updateItems();
  delete UserSettings.items.driveConnected;
  delete UserSettings.items.driveFolder;
  if (driveAvailable || removeClient) {
    delete UserSettings.items.firefoxDriveCredentials;
  }
  await UserSettings.commitItems();
  if (!driveAvailable) {
    await clearFirefoxDriveAccess();
    return;
  }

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

export async function reencryptFirefoxDriveCredentials(
  previous: Encryption | undefined,
  next: Encryption,
) {
  if (!isFirefox) {
    return;
  }
  await UserSettings.updateItems();
  const encrypted = UserSettings.items.firefoxDriveCredentials;
  if (!encrypted) {
    return;
  }
  const credentials = await readFirefoxDriveCredentials(encrypted, previous);
  if (credentials) {
    UserSettings.items.firefoxDriveCredentials = await next.getEncryptedString(
      JSON.stringify(credentials),
    );
  } else {
    delete UserSettings.items.firefoxDriveCredentials;
    delete UserSettings.items.driveConnected;
    await clearFirefoxDriveAccess();
  }
  await UserSettings.commitItems();
}

export class Drive {
  private async getFolder(
    request: (url: string, init?: RequestInit) => Promise<Response | undefined>,
  ) {
    return navigator.locks.request("authenticator-drive-folder", async () => {
      await UserSettings.updateItems();
      if (!UserSettings.items.driveConnected) {
        return undefined;
      }
      const current = UserSettings.items.driveFolder;
      if (current) {
        const result = await request(
          `${DRIVE_FILES_URL}/${encodeURIComponent(current)}?fields=trashed`,
        );
        if (result?.ok) {
          const folder = await result.json();
          if (!folder.trashed) {
            return current;
          }
        } else if (result?.status !== 404) {
          return undefined;
        }
      }

      const result = await request(`${DRIVE_FILES_URL}?fields=id`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Authenticator Backups",
          mimeType: "application/vnd.google-apps.folder",
        }),
      });
      const folder = result?.ok ? await result.json() : undefined;
      if (typeof folder?.id !== "string" || !folder.id) {
        return undefined;
      }

      await UserSettings.updateItems();
      if (!UserSettings.items.driveConnected) {
        return undefined;
      }
      UserSettings.items.driveFolder = folder.id;
      await UserSettings.commitItems();
      return folder.id as string;
    });
  }

  async upload(encryption?: Encryption) {
    if (!driveAvailable || !encryption || !cloudBackupAllowed(encryption)) {
      return false;
    }
    const disabled = await ManagedStorage.get("disableBackup", false);
    await UserSettings.updateItems();
    if (disabled || !UserSettings.items.driveConnected) {
      return false;
    }

    const getUploadToken = () => getDriveToken(false).catch(() => undefined);
    let token = await getUploadToken();
    const request = async (url: string, init?: RequestInit) => {
      const send = (accessToken: string) => {
        const headers = new Headers(init?.headers);
        headers.set("Authorization", `Bearer ${accessToken}`);
        return fetch(url, { ...init, headers });
      };
      if (!token) {
        return undefined;
      }
      const response = await send(token);
      if (response.status !== 401) {
        return response;
      }

      await clearDriveToken(token);
      token = await getUploadToken();
      return token ? send(token) : undefined;
    };

    const folderId = await this.getFolder(request);
    if (!folderId) {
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
        parents: [folderId],
      }),
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`,
      JSON.stringify(data),
      `\r\n--${boundary}--\r\n`,
    ]);

    const response = await request(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    return Boolean(response?.ok && (await response.json()).id);
  }
}
