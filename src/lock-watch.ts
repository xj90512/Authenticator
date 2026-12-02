import { EntryStorage, sameStoredValue } from "./models/storage";
import { isSessionLockChange } from "./utils";

function isKeyRecord(value: unknown) {
  return (
    value !== null &&
    typeof value === "object" &&
    "dataType" in value &&
    value.dataType === "Key"
  );
}

function isVaultAccessChange(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) {
  return Object.entries(changes).some(([name, { oldValue, newValue }]) => {
    if (areaName === "session") {
      return (
        (name === "cachedPassphrase" || name === "cachedKeyId") &&
        oldValue !== newValue
      );
    }
    return (
      (areaName === "local" || areaName === "sync") &&
      (name === "key" || isKeyRecord(oldValue) || isKeyRecord(newValue)) &&
      !sameStoredValue(oldValue, newValue)
    );
  });
}

// Reload this extension page when the cached passphrase is cleared while a
// master password is still set. The reload discards the secrets and plaintext
// export this page decrypted, so a lock (manual, autolock or from another
// page) can't leave codes running in an already-open popup or import page.
// Without a Key record (password removed, data deleted) there is nothing
// encrypted to protect, so the page keeps its state and any pending notice.
export function reloadOnLock({ watchKeyChanges = false } = {}) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (watchKeyChanges && isVaultAccessChange(changes, areaName)) {
      location.reload();
      return;
    }
    if (!isSessionLockChange(changes, areaName)) {
      return;
    }
    EntryStorage.hasEncryptionKey()
      .then((hasKey) => {
        if (hasKey) {
          location.reload();
        }
      })
      .catch((error) => console.error(error));
  });
}
