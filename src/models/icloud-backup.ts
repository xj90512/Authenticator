import { cloudBackupAllowed } from "../utils";
import { decryptBackupData, findAndUnlockKey } from "./backup-restore";
import { Encryption } from "./encryption";
import {
  forgetICloudFileBinding,
  ICloudFileBinding,
  ICloudFileChangedError,
  isICloudFileSupported,
  loadICloudFileBinding,
  queryICloudFilePermission,
  readICloudFile,
  saveICloudFileBinding,
  writeICloudFile,
} from "./icloud-file";
import { legacyDecryptToHex } from "./legacy-decrypt";
import { OTPUtil } from "./otp";
import { argonVerify } from "./password";
import {
  BrowserStorage,
  ENTRY_HASH_PATTERN,
  EntryStorage,
  ManagedStorage,
} from "./storage";
import { withVaultKeyLock } from "./vault-lock";

type BackupData = Record<string, OTPStorage | Key>;
const lockName = "authenticator-icloud-backup";

export class ICloudBackupError extends Error {
  constructor(readonly messageKey: string) {
    super(messageKey);
  }
}

function parseEncryptedBackup(contents: string) {
  const invalidFile = () => new ICloudBackupError("icloud_invalid_file");
  let data: BackupData;
  try {
    data = JSON.parse(contents);
  } catch {
    throw invalidFile();
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw invalidFile();
  }

  let legacyKey: string | undefined;
  const keyIds = new Set<string>();
  const entryKeyIds = new Set<string>();
  let entryCount = 0;
  if (typeof data.enc === "string" && typeof data.hash === "string") {
    legacyKey = data.enc;
    delete data.enc;
    delete data.hash;
  }
  for (const [id, record] of Object.entries(data)) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw invalidFile();
    }
    if (id === "key" && "enc" in record && typeof record.enc === "string") {
      legacyKey = record.enc;
      delete data.key;
    } else if (record.dataType === "Key") {
      if (
        record.id !== id ||
        typeof record.salt !== "string" ||
        typeof record.hash !== "string"
      ) {
        throw invalidFile();
      }
      keyIds.add(id);
    } else if (record.dataType === "EncOTPStorage") {
      if (typeof record.data !== "string" || typeof record.keyId !== "string") {
        throw invalidFile();
      }
      entryKeyIds.add(record.keyId);
      entryCount++;
    } else if (record.encrypted === true && typeof record.secret === "string") {
      entryCount++;
    } else {
      throw invalidFile();
    }
  }
  const firstKeyId = keyIds.values().next().value;
  if (
    (!entryCount && !firstKeyId) ||
    [...entryKeyIds].some((id) => !keyIds.has(id))
  ) {
    throw invalidFile();
  }
  return { data, firstKeyId, legacyKey, entryCount };
}

async function getLiveRestoreKey(encryption: Encryption) {
  const [session, keys] = await Promise.all([
    chrome.storage.session.get(["cachedPassphrase", "cachedKeyId"]),
    BrowserStorage.getKeys(),
  ]);
  const { cachedPassphrase, cachedKeyId } = session;
  const locked = () => new ICloudBackupError("icloud_locked");
  if (!Array.isArray(keys)) throw locked();
  if (!encryption.getEncryptionStatus()) {
    if (keys.length || cachedPassphrase || cachedKeyId) throw locked();
    const entries = await BrowserStorage.get();
    const hasEncryptedEntry = Object.values(entries).some(
      (entry) =>
        entry?.dataType === "EncOTPStorage" || entry?.encrypted === true,
    );
    if (hasEncryptedEntry) throw locked();
    return undefined;
  }

  const key = keys.find(({ id }) => id === cachedKeyId);
  if (
    !key ||
    typeof cachedPassphrase !== "string" ||
    !encryption.matchesCachedKey(cachedPassphrase, cachedKeyId)
  ) {
    throw locked();
  }
  return { key, passphrase: cachedPassphrase };
}

async function restoreWriteGuard(encryption: Encryption) {
  const initial = await getLiveRestoreKey(encryption);
  if (initial && !(await argonVerify(initial.passphrase, initial.key.hash))) {
    throw new ICloudBackupError("icloud_locked");
  }

  return async () => {
    const current = await getLiveRestoreKey(encryption);
    if (
      current?.key.id !== initial?.key.id ||
      current?.key.salt !== initial?.key.salt ||
      current?.key.hash !== initial?.key.hash ||
      current?.key.version !== initial?.key.version ||
      current?.passphrase !== initial?.passphrase
    ) {
      throw new ICloudBackupError("icloud_locked");
    }
  };
}

async function applyICloudBackup(
  contents: string,
  encryption: Encryption,
  passphrase: string,
) {
  const { data, firstKeyId, legacyKey, entryCount } =
    parseEncryptedBackup(contents);
  const wrongPassword = () => new ICloudBackupError("icloud_decrypt_failed");
  let decrypted: Record<string, RawOTPStorage> = {};
  try {
    if (entryCount) {
      decrypted = await decryptBackupData(
        data,
        legacyKey
          ? await legacyDecryptToHex(legacyKey, passphrase)
          : passphrase,
      );
    } else if (
      !firstKeyId ||
      !(await findAndUnlockKey(data, firstKeyId, passphrase))
    ) {
      throw wrongPassword();
    }
  } catch {
    throw wrongPassword();
  }
  if (Object.keys(decrypted).length !== entryCount) {
    throw wrongPassword();
  }
  await withVaultKeyLock(async () => {
    const validateBeforeWrite = await restoreWriteGuard(encryption);
    if (entryCount) {
      await EntryStorage.import(encryption, decrypted, {
        preserveHOTPProgress: true,
        validateBeforeWrite,
      });
    } else {
      await validateBeforeWrite();
    }
  });
}

export async function bindICloudBackup(
  candidate: ICloudFileBinding,
  replacingSnapshot: boolean,
  encryption: Encryption,
  passphrase: string,
) {
  await navigator.locks.request(lockName, async () => {
    if (await ManagedStorage.get("disableBackup", false)) {
      throw new ICloudBackupError("updateFailure");
    }
    const bound = await loadICloudFileBinding();
    if (
      replacingSnapshot
        ? !bound || !(await bound.handle.isSameEntry(candidate.handle))
        : bound
    ) {
      throw new ICloudBackupError("icloud_binding_changed");
    }
    const { contents, fingerprint } = await readICloudFile(candidate.handle);
    if (fingerprint !== candidate.fingerprint) {
      throw new ICloudFileChangedError();
    }
    // An empty file can seed a new binding. A bound file that becomes empty
    // externally is treated as a failed restore so it cannot clear the guard.
    if (contents.length || replacingSnapshot) {
      await applyICloudBackup(contents, encryption, passphrase);
    }
    await saveICloudFileBinding(candidate);
  });
}

export async function disconnectICloudBackup(binding: ICloudFileBinding) {
  await navigator.locks.request(lockName, async () => {
    const bound = await loadICloudFileBinding();
    if (bound && !(await bound.handle.isSameEntry(binding.handle))) {
      throw new ICloudBackupError("icloud_binding_changed");
    }
    await forgetICloudFileBinding();
  });
}

async function verifyICloudBackupForWrite(
  data: BackupData,
  encryption: Encryption,
  cachedPassphrase: string,
): Promise<BackupData> {
  const unreadable = () => new ICloudBackupError("icloud_backup_unreadable");
  const keyId = encryption.getEncryptionKeyId();
  const key = data[keyId];
  if (
    key?.dataType !== "Key" ||
    key.id !== keyId ||
    key.version !== 3 ||
    typeof key.hash !== "string" ||
    typeof key.salt !== "string" ||
    new TextEncoder().encode(key.salt).length < 8 ||
    !(await argonVerify(cachedPassphrase, key.hash).catch(() => false))
  ) {
    throw unreadable();
  }

  // A linked file replaces the previous backup. Every entry must be readable
  // with the current key, and a key with no corresponding entry is unnecessary.
  const snapshot: BackupData = { [keyId]: key };
  for (const [id, record] of Object.entries(data)) {
    if (record?.dataType === "Key") {
      continue;
    }
    if (
      record?.dataType !== "EncOTPStorage" ||
      !ENTRY_HASH_PATTERN.test(id) ||
      record.keyId !== keyId ||
      typeof record.data !== "string"
    ) {
      throw unreadable();
    }

    const entry = await encryption.decryptEncSecret({
      encData: record.data,
    } as OTPEntryInterface);
    if (
      !entry ||
      entry.hash !== id ||
      typeof entry.secret !== "string" ||
      !entry.secret.trim() ||
      OTPUtil.readType(entry.type) === undefined ||
      !Number.isSafeInteger(entry.index) ||
      entry.index < 0 ||
      [entry.account, entry.issuer, entry.host].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      throw unreadable();
    }
    snapshot[id] = record;
  }
  return snapshot;
}

export async function updateICloudBackup(
  encryption: Encryption | undefined,
  expected?: ICloudFileBinding,
) {
  if (
    !isICloudFileSupported() ||
    !encryption ||
    !cloudBackupAllowed(encryption)
  ) {
    return false;
  }
  return navigator.locks.request(lockName, () =>
    withVaultKeyLock(async () => {
      if (
        (await ManagedStorage.get("disableBackup", false)) ||
        (await ManagedStorage.get("disableExport", false))
      ) {
        return false;
      }
      const binding = await loadICloudFileBinding();
      if (
        !binding ||
        (expected && !(await binding.handle.isSameEntry(expected.handle)))
      ) {
        if (expected) throw new ICloudBackupError("icloud_binding_changed");
        return false;
      }
      if ((await queryICloudFilePermission(binding.handle)) !== "granted") {
        if (expected) throw new ICloudBackupError("icloud_permission_needed");
        return false;
      }
      const sessionKeys = ["cachedPassphrase", "cachedKeyId"];
      const session = await chrome.storage.session.get(sessionKeys);
      if (
        typeof session.cachedPassphrase !== "string" ||
        !encryption.matchesCachedKey(
          session.cachedPassphrase,
          session.cachedKeyId,
        )
      ) {
        return false;
      }
      const data = await EntryStorage.backupGetExport(encryption, true);
      const snapshot = await verifyICloudBackupForWrite(
        data,
        encryption,
        session.cachedPassphrase,
      );
      const contents = JSON.stringify(snapshot, null, 2);
      const { cachedPassphrase, cachedKeyId } =
        await chrome.storage.session.get(sessionKeys);
      if (
        cachedPassphrase !== session.cachedPassphrase ||
        cachedKeyId !== session.cachedKeyId
      ) {
        return false;
      }
      await saveICloudFileBinding(await writeICloudFile(binding, contents));
      return true;
    }),
  );
}
