import { Encryption } from "./models/encryption";
import { BrowserStorage, EntryStorage, ManagedStorage } from "./models/storage";
import { connectDrive } from "./models/backup";
import {
  getSiteNameFromTab,
  getMatchedEntries,
  getCurrentTab,
  okToInjectContentScript,
} from "./utils";
import { CodeState } from "./models/otp";
import { autofillTab } from "./autofill";

import { getOTPAuthPerLineFromOPTAuthMigration } from "./models/migration";
import { isFirefox } from "./browser";
import { UserSettings } from "./models/settings";
import { decodeQrFromImageData, computeQrCropRegion } from "./qr-decoder";
import {
  claimQrCapture,
  lockVaultAndStopQrCapture,
  startQrCapture,
} from "./qr-capture";
// Put back data a clearLogs rewrite left half done when the worker stopped.
void BrowserStorage.restoreInterruptedClearLogs().catch((error) =>
  console.error(
    "Restoring storage after an interrupted clearLogs failed",
    error,
  ),
);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only act on messages from our own extension pages / content scripts, never
  // another extension. (No externally_connectable is set, so web pages can't
  // reach here, but this is cheap defense-in-depth for the sensitive actions
  // below — cache passphrase, cloud backup, lock.)
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  // Content scripts run inside web pages and only ever send getCapture. Every
  // other action (cache passphrase, lock, cloud backup, ...) must come from an
  // extension page, so a compromised content script can't drive them.
  const fromExtensionPage =
    sender.url?.startsWith(chrome.runtime.getURL("")) === true;
  if (message.action !== "getCapture" && !fromExtensionPage) {
    return false;
  }

  // The popup waits for the rewrite to finish before it continues.
  if (message.action === "clearLogs") {
    BrowserStorage.clearLogs()
      .catch((error) => console.error("clearLogs failed", error))
      .finally(() => sendResponse(true));
    return true;
  }

  if (message.action === "connectDrive") {
    void connectDrive()
      .catch(() => false)
      .then((connected) =>
        chrome.runtime.sendMessage({ action: "driveAuthDone", connected }),
      )
      .catch(() => undefined);
    return false;
  }

  if (["cachePassphrase", "lock", "resetAutolock"].includes(message.action)) {
    void navigator.locks
      .request("authenticator-autolock", async () => {
        if (message.action === "lock") {
          await lockVaultAndStopQrCapture();
          await chrome.alarms.clear("autolock");
        } else {
          if (message.action === "cachePassphrase") {
            await chrome.storage.session.set({
              cachedPassphrase: message.value,
              cachedKeyId: message.keyId,
            });
          }
          await setAutolock();
        }
      })
      .then(
        () => sendResponse(true),
        () => sendResponse(false),
      );
    return true;
  }

  // None of these handlers send a response, so do the async work fire-and-forget
  // and DON'T return true. Returning true kept the message channel open waiting
  // for a sendResponse that never came, so the sender's sendMessage promise
  // rejected with "message channel closed before a response was received"
  // (e.g. when a QR capture finds no code).
  void (async () => {
    await UserSettings.updateItems();

    if (message.action === "getCapture") {
      // Use sender.tab, not a module-level tab ref: in MV3 the service worker
      // can be torn down between framing the QR region and this message
      // arriving, leaving such a ref undefined -- so the capture reply was
      // never sent back and the scan silently did nothing. sender.tab is the
      // content script that asked, so it is always the right (and live) tab.
      if (
        !sender.tab ||
        sender.tab.id === undefined ||
        sender.frameId !== 0 ||
        typeof message.captureId !== "string"
      ) {
        return;
      }
      if (!(await claimQrCapture(sender.tab.id, message.captureId))) {
        return;
      }
      // Decode the QR here in the background rather than round-tripping the PNG
      // data URL back to the content script, so the QR decoder stays out of the
      // injected bundle.
      await decodeCapture(
        sender.tab,
        message.info,
        hostnameFromTab(sender.tab),
      );
    } else if (message.action === "updateContextMenu") {
      refreshContextMenu();
    }
  })();
  return false;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "autolock") {
    return;
  }
  void navigator.locks.request("authenticator-autolock", async () => {
    // An earlier alarm may have fired while a new one was being scheduled.
    if (await chrome.alarms.get("autolock")) {
      return;
    }
    await lockVaultAndStopQrCapture();
    chrome.runtime.sendMessage({ action: "stopImport" }).catch(() => undefined);
  });
});

// The host of the tab a QR scan was initiated from, used to pre-bind a newly
// imported entry to the site the user scanned it on.
function hostnameFromTab(tab?: chrome.tabs.Tab): string | undefined {
  if (!tab || !tab.url) {
    return undefined;
  }
  try {
    return new URL(tab.url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

// Turn a base64 data: URL (as captureVisibleTab returns) into a Blob without a
// network request. fetch(dataUrl) would be simpler but is blocked by the
// extension's `default-src 'none'` / narrow connect-src CSP in the service
// worker; atob is CSP-agnostic.
function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(",");
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const binary = atob(dataUrl.slice(commaIdx + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

// Capture the visible tab, crop the user's drag-selected region, and decode the
// QR — all in the background. On success feed the decoded otpauth string into
// the existing import path; on any failure tell the content script to show the
// "no QR" alert. createImageBitmap + OffscreenCanvas 2D are supported in both
// the Chrome MV3 service worker and the Firefox MV3 event page, so no DOM canvas
// is needed.
async function decodeCapture(
  tab: chrome.tabs.Tab,
  info: {
    captureBoxLeft: number;
    captureBoxTop: number;
    captureBoxWidth: number;
    captureBoxHeight: number;
    windowInnerWidth: number;
  },
  host?: string,
) {
  const tabId = tab.id;
  if (tabId === undefined) {
    return;
  }
  // The content tab may have navigated/closed; swallow a dead-channel rejection.
  const notifyError = () =>
    chrome.tabs
      .sendMessage(tabId, { action: "errorqr" })
      .catch(() => undefined);
  const isScanTabCurrent = async () => {
    const currentTab = await chrome.tabs.get(tabId);
    return (
      currentTab.active &&
      currentTab.windowId === tab.windowId &&
      (!tab.url || !currentTab.url || currentTab.url === tab.url)
    );
  };

  try {
    // The browser captures the window's active tab. The user may have changed
    // tabs while the overlay was waiting for its final repaint.
    if (!(await isScanTabCurrent())) {
      return;
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
    if (!(await isScanTabCurrent())) {
      return;
    }
    // Decode the base64 PNG dataURL to a Blob by hand rather than fetch(dataUrl):
    // the extension CSP is `default-src 'none'` with a narrow connect-src, so
    // fetching a data: URL from the service worker throws "Failed to fetch".
    const blob = dataUrlToBlob(dataUrl);
    const bitmap = await createImageBitmap(blob);
    const region = computeQrCropRegion(
      bitmap.width,
      bitmap.height,
      info.windowInnerWidth,
      info.captureBoxLeft,
      info.captureBoxTop,
      info.captureBoxWidth,
      info.captureBoxHeight,
    );
    if (!region) {
      notifyError();
      return;
    }
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      notifyError();
      return;
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(
      region.sx,
      region.sy,
      region.sw,
      region.sh,
    );
    const qrText = decodeQrFromImageData(imageData);
    if (!qrText) {
      notifyError();
      return;
    }
    await getTotp(qrText, tabId, false, host);
  } catch (error) {
    console.error(error);
    notifyError();
  }
}

async function getTotp(
  text: string,
  tabId?: number,
  silent = false,
  host?: string,
) {
  // tabId is the content tab that initiated the scan (sender.tab.id). Relying on
  // a module-level tab ref here broke scans whenever the MV3 service worker had
  // been recycled (it was undefined -> silent return).
  if (tabId === undefined || !text) {
    return false;
  }
  const id = tabId;

  if (text.indexOf("otpauth://") !== 0) {
    if (text.indexOf("otpauth-migration://") === 0) {
      const otpUrls = getOTPAuthPerLineFromOPTAuthMigration(text);
      if (otpUrls.length === 0) {
        !silent && chrome.tabs.sendMessage(id, { action: "errorenc" });
        return false;
      }

      const getTotpPromises: Array<Promise<boolean>> = [];
      for (const otpUrl of otpUrls) {
        getTotpPromises.push(getTotp(otpUrl, id, true, host));
      }

      const getTotpResults = await Promise.allSettled(getTotpPromises);
      // allSettled entries are always-truthy {status,value} objects, so the
      // old `!res` test was never true and every import reported success.
      const failedCount = getTotpResults.filter(
        (res) => res.status !== "fulfilled" || !res.value,
      ).length;
      if (failedCount === otpUrls.length) {
        !silent && chrome.tabs.sendMessage(id, { action: "migrationfail" });
        return false;
      }

      if (failedCount > 0) {
        !silent &&
          chrome.tabs.sendMessage(id, { action: "migrationpartlyfail" });
        return true;
      }

      !silent && chrome.tabs.sendMessage(id, { action: "migrationsuccess" });
      return true;
    } else if (text === "error decoding QR Code") {
      !silent && chrome.tabs.sendMessage(id, { action: "errorqr" });
      return false;
    } else {
      !silent &&
        chrome.tabs.sendMessage(id, {
          action: "text",
          text: chrome.i18n.getMessage("error_not_otpauth"),
        });
      return true;
    }
  } else {
    let uri = text.split("otpauth://")[1];
    let type = uri.substr(0, 4).toLowerCase();
    uri = uri.substr(5);
    let label = uri.split("?")[0];
    const parameterPart = uri.split("?")[1];
    if (!label || !parameterPart) {
      !silent && chrome.tabs.sendMessage(id, { action: "errorqr" });
      return false;
    } else {
      let secret = "";
      let account: string | undefined;
      let issuer: string | undefined;
      let algorithm: string | undefined;
      let period: number | undefined;
      let digits: number | undefined;

      try {
        label = decodeURIComponent(label);
      } catch (error) {
        console.error(error);
      }
      if (label.indexOf(":") !== -1) {
        issuer = label.split(":")[0];
        account = label.split(":")[1];
      } else {
        account = label;
      }
      const parameters = parameterPart.split("&");
      const { cachedPassphrase, cachedKeyId } =
        await chrome.storage.session.get();
      parameters.forEach((item) => {
        const parameter = item.split("=");
        if (parameter[0].toLowerCase() === "secret") {
          secret = parameter[1];
        } else if (parameter[0].toLowerCase() === "issuer") {
          try {
            issuer = decodeURIComponent(parameter[1]);
          } catch {
            issuer = parameter[1];
          }
          issuer = issuer.replace(/\+/g, " ");
        } else if (parameter[0].toLowerCase() === "counter") {
          // let counter = Number(parameter[1]);
          // counter = isNaN(counter) || counter < 0 ? 0 : counter;
        } else if (parameter[0].toLowerCase() === "period") {
          period = Number(parameter[1]);
          period =
            isNaN(period) || period < 0 || period > 60 || 60 % period !== 0
              ? undefined
              : period;
        } else if (parameter[0].toLowerCase() === "digits") {
          digits = Number(parameter[1]);
          digits = isNaN(digits) || digits === 0 ? 6 : digits;
        } else if (parameter[0].toLowerCase() === "algorithm") {
          algorithm = parameter[1];
        }
      });

      if (!secret) {
        !silent && chrome.tabs.sendMessage(id, { action: "errorqr" });
        return false;
      } else if (
        !/^[0-9a-f]+$/i.test(secret) &&
        !/^[2-7a-z]+=*$/i.test(secret)
      ) {
        !silent && chrome.tabs.sendMessage(id, { action: "secretqr", secret });
        return false;
      } else {
        const encryption = new Encryption(
          cachedPassphrase as string,
          cachedKeyId as string,
        );
        const hash = crypto.randomUUID();
        if (
          !/^[2-7a-z]+=*$/i.test(secret) &&
          /^[0-9a-f]+$/i.test(secret) &&
          type === "totp"
        ) {
          type = "hex";
        } else if (
          !/^[2-7a-z]+=*$/i.test(secret) &&
          /^[0-9a-f]+$/i.test(secret) &&
          type === "hotp"
        ) {
          type = "hhex";
        }
        const entryData: { [hash: string]: RawOTPStorage } = {};
        entryData[hash] = {
          account,
          hash,
          issuer,
          host,
          secret,
          type,
          encrypted: false,
          index: 0,
          counter: 0,
          pinned: false,
        };
        if (period) {
          entryData[hash].period = period;
        }
        if (digits) {
          entryData[hash].digits = digits;
        }
        if (algorithm) {
          entryData[hash].algorithm = algorithm;
        }
        if (
          // If the entries are encrypted and we aren't unlocked, error.
          (await EntryStorage.hasEncryptionKey()) !==
          encryption.getEncryptionStatus()
        ) {
          !silent && chrome.tabs.sendMessage(id, { action: "errorenc" });
          return false;
        }
        if (await EntryStorage.isPasswordRequiredByPolicy()) {
          !silent &&
            chrome.tabs.sendMessage(id, {
              action: "text",
              text: chrome.i18n.getMessage("import_requires_password"),
            });
          return false;
        }
        await EntryStorage.import(encryption, entryData);
        !silent && chrome.tabs.sendMessage(id, { action: "added", account });
        return true;
      }
    }
  }
}

chrome.commands.onCommand.addListener(async (command, commandTab) => {
  switch (command) {
    case "scan-qr": {
      const tab = commandTab ?? (await getCurrentTab());
      if (tab && okToInjectContentScript(tab)) {
        await startQrCapture(tab.id);
      }
      break;
    }

    case "autofill": {
      await UserSettings.updateItems();
      if (UserSettings.items.autofill !== true) {
        break;
      }
      const tab = commandTab ?? (await getCurrentTab());
      if (!tab || !okToInjectContentScript(tab)) {
        break;
      }
      const { cachedPassphrase, cachedKeyId } =
        await chrome.storage.session.get(["cachedPassphrase", "cachedKeyId"]);
      const encryption = new Encryption(
        cachedPassphrase as string,
        cachedKeyId as string,
      );
      // With a master password set, a locked vault never autofills, even an
      // entry that happens to be stored in plaintext.
      if (await EntryStorage.requiresUnlock(encryption)) {
        break;
      }
      const entries = await EntryStorage.get();
      // Encrypted entries keep their issuer and bound host inside the
      // ciphertext, so decrypt before matching.
      for (const entry of entries) {
        await entry.applyEncryption(encryption);
      }
      // strict=true: autofill pastes a live OTP, so don't trust the page title
      const matchedEntries = getMatchedEntries(
        getSiteNameFromTab(tab),
        entries,
        true,
      );
      if (!matchedEntries || matchedEntries.length !== 1) {
        break;
      }
      const entry = matchedEntries[0];
      if (
        entry.code === CodeState.Encrypted ||
        entry.code === CodeState.Invalid
      ) {
        break;
      }
      await autofillTab(tab, entry.code);
      break;
    }

    default:
      break;
  }

  // https://stackoverflow.com/a/56483156
  return true;
});

async function setAutolock() {
  await chrome.alarms.clear("autolock");
  const { cachedPassphrase } =
    await chrome.storage.session.get("cachedPassphrase");
  if (!cachedPassphrase) {
    return;
  }

  await UserSettings.updateItems();
  const enforced = Number(await ManagedStorage.get("enforceAutolock", false));
  const minutes =
    enforced > 0 ? enforced : Number(UserSettings.items.autolock ?? 30);
  if (Number.isFinite(minutes) && minutes > 0) {
    await chrome.alarms.create("autolock", { delayInMinutes: minutes });
  }
}

const CONTEXT_MENU_ID = "otpContextMenu";

function openPopupFromContextMenu(
  _info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab,
) {
  const params = new URLSearchParams({ popup: "true" });
  if (tab?.url) {
    params.set("url", tab.url);
  }
  if (tab?.title) {
    params.set("title", tab.title);
  }
  if (tab?.id !== undefined) {
    params.set("tabId", String(tab.id));
  }
  const windowType = isFirefox ? "detached_panel" : "panel";
  void chrome.windows
    .create({
      url: chrome.runtime.getURL(`view/popup.html?${params}`),
      type: windowType as chrome.windows.CreateType,
      height: 400,
      width: 320,
    })
    .catch((error) =>
      console.error("Opening the popup from the context menu failed", error),
    );
}

// A click on the menu wakes a stopped worker, and Chrome only hands that event
// to listeners added synchronously while the worker script first runs. The
// contextMenus API exists only once the optional permission is granted, so
// this also runs again when the permission is granted later.
function listenForContextMenuClicks() {
  if (
    chrome.contextMenus &&
    !chrome.contextMenus.onClicked.hasListener(openPopupFromContextMenu)
  ) {
    chrome.contextMenus.onClicked.addListener(openPopupFromContextMenu);
  }
}

// Chrome keeps menu items while the worker is stopped, so they are only
// rebuilt on install, update, browser start and when the setting changes. The
// settings must be read first: UserSettings.items is empty in a fresh worker,
// and acting on it would remove the menu the user turned on. Updates run one
// at a time so two removeAll/create pairs can't interleave into a duplicate
// id.
let contextMenuUpdates: Promise<unknown> = Promise.resolve();

function updateContextMenu(): Promise<void> {
  const update = contextMenuUpdates.then(async () => {
    if (
      !(await chrome.permissions.contains({ permissions: ["contextMenus"] }))
    ) {
      return;
    }
    listenForContextMenuClicks();
    await UserSettings.updateItems();
    await chrome.contextMenus.removeAll();
    if (UserSettings.items.enableContextMenu === true) {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: chrome.i18n.getMessage("extName"),
        contexts: ["all"],
      });
    }
  });
  contextMenuUpdates = update.catch(() => undefined);
  return update;
}

function refreshContextMenu() {
  updateContextMenu().catch((error) =>
    console.error("Updating the context menu failed", error),
  );
}

listenForContextMenuClicks();
chrome.runtime.onInstalled.addListener(refreshContextMenu);
chrome.runtime.onStartup.addListener(refreshContextMenu);
