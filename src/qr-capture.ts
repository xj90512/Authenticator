import { EntryStorage } from "./models/storage";

const captureLock = "authenticator-qr-capture";
const captureKeys = ["captureTabId", "captureId"];

async function stopRecordedCapture() {
  const { captureTabId } = await chrome.storage.session.get("captureTabId");
  await chrome.storage.session.remove(captureKeys);
  if (typeof captureTabId === "number") {
    // The former scan's tab may already have closed or navigated.
    await chrome.tabs
      .sendMessage(captureTabId, { action: "stopCapture" }, { frameId: 0 })
      .catch(() => undefined);
  }
}

export async function startQrCapture(tabId: number): Promise<boolean> {
  // The popup sends the capture message itself and awaits the overlay's reply
  // before closing, so the handshake also works with a sleeping worker.
  return navigator.locks
    .request(captureLock, async () => {
      const { cachedPassphrase, cachedKeyId } =
        await chrome.storage.session.get(["cachedPassphrase", "cachedKeyId"]);
      if (
        (await EntryStorage.isPasswordRequiredByPolicy()) ||
        ((!cachedPassphrase || !cachedKeyId) &&
          (await EntryStorage.requiresUnlock(undefined)))
      ) {
        return false;
      }

      await chrome.scripting.insertCSS({
        target: { tabId },
        files: ["/css/content.css"],
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["/js/content.js"],
      });
      await stopRecordedCapture();
      const captureId = crypto.randomUUID();
      await chrome.storage.session.set({ captureTabId: tabId, captureId });

      const reply = await chrome.tabs
        .sendMessage(tabId, { action: "capture", captureId }, { frameId: 0 })
        .catch(() => undefined);
      if (reply === "beginCapture") {
        return true;
      }

      await stopRecordedCapture();
      return false;
    })
    .catch(() => false);
}

export function lockVaultAndStopQrCapture() {
  // Keep clearing the unlock and revoking capture under the same lock as
  // startup, so a start can't pass the unlock check and re-arm after this.
  return navigator.locks.request(captureLock, async () => {
    await chrome.storage.session.set({
      cachedPassphrase: null,
      cachedKeyId: null,
    });
    await stopRecordedCapture();
  });
}

// Session storage keeps the grant across service-worker restarts. Each scan
// gets one claim, including when a second scan starts in the same tab.
export function claimQrCapture(tabId: number, captureId: string) {
  return navigator.locks.request(captureLock, async () => {
    const grant = await chrome.storage.session.get(captureKeys);
    if (grant.captureTabId !== tabId || grant.captureId !== captureId) {
      return false;
    }
    await chrome.storage.session.remove(captureKeys);
    return true;
  });
}
