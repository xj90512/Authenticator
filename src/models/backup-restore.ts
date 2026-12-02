import { decryptString } from "./encryption";
import { argonHash, argonVerify } from "./password";

export async function decryptBackupData(
  backupData: { [hash: string]: OTPStorage | Key },
  passphrase: string | null,
) {
  const decryptedBackupData: { [hash: string]: RawOTPStorage } = {};
  const keys: Map<string, string | null> = new Map();
  for (const hash in backupData) {
    const unknownStorageItem = backupData[hash];
    if (
      typeof unknownStorageItem !== "object" ||
      unknownStorageItem.dataType === "Key"
    ) {
      continue;
    }
    let storageItem: RawOTPStorage;
    if (unknownStorageItem.dataType === "EncOTPStorage") {
      if (!passphrase) {
        continue;
      }

      if (!keys.has(unknownStorageItem.keyId)) {
        keys.set(
          unknownStorageItem.keyId,
          await findAndUnlockKey(
            backupData,
            unknownStorageItem.keyId,
            passphrase,
          ),
        );
      }
      const decryptKey = keys.get(unknownStorageItem.keyId);
      if (!decryptKey) {
        // wrong password for key
        continue;
      }

      // decryptString is prefix-aware (new AES-GCM or legacy AES-CBC backups)
      const decryptedJson = await decryptString(
        unknownStorageItem.data,
        decryptKey,
      );
      if (!decryptedJson) {
        // a single corrupt/undecryptable entry must not abort the whole import
        continue;
      }
      let decryptedData;
      try {
        decryptedData = JSON.parse(decryptedJson);
      } catch {
        continue;
      }
      const restored = restoreEntryFromEnvelope(
        unknownStorageItem,
        decryptedData,
      );
      if (!restored) {
        continue;
      }
      storageItem = restored;
    } else {
      storageItem = unknownStorageItem;
    }
    if (!storageItem.secret) {
      continue;
    }
    if (storageItem.encrypted && !passphrase) {
      continue;
    }
    if (storageItem.encrypted && passphrase) {
      const decryptedSecret = await decryptString(
        storageItem.secret,
        passphrase,
      );
      if (!decryptedSecret) {
        continue;
      }
      storageItem.secret = decryptedSecret;
      storageItem.encrypted = false;
    }
    // storageItem.secret may be empty after decrypt with wrong
    // passphrase
    if (!storageItem.secret) {
      continue;
    }
    decryptedBackupData[hash] = storageItem;
  }
  return decryptedBackupData;
}

// AES-GCM only authenticates the envelope's `data`; the outer JSON (dataType,
// keyId, index and any extra field) can be edited by whoever holds the backup
// file. Entry fields must therefore come from the decrypted plaintext only,
// otherwise an injected outer `host`/`digits`/... would survive the restore.
export function restoreEntryFromEnvelope(
  envelope: EncOTPStorage,
  decryptedData: unknown,
): RawOTPStorage | null {
  if (
    typeof decryptedData !== "object" ||
    decryptedData === null ||
    Array.isArray(decryptedData)
  ) {
    return null;
  }
  const storageItem = {
    ...(decryptedData as RawOTPStorage),
    encrypted: false,
  };
  if (typeof storageItem.index !== "number") {
    // index only affects ordering, so the unauthenticated value is acceptable
    storageItem.index = typeof envelope.index === "number" ? envelope.index : 0;
  }
  return storageItem;
}

export async function findAndUnlockKey(
  importData: { [key: string]: OTPStorage | Key },
  keyId: string,
  password: string,
): Promise<string | null> {
  if (!(keyId in importData)) {
    return null;
  }

  const key = importData[keyId];
  if (key.dataType !== "Key" || key.id !== keyId) {
    return null;
  }

  const rawHash = await argonHash(password, key.salt);

  // https://passlib.readthedocs.io/en/stable/lib/passlib.hash.argon2.html#format-algorithm
  const possibleHash = rawHash ? rawHash.split("$")[5] : "";
  if (!possibleHash) {
    throw new Error("argon2 did not return a hash!");
  }

  // verify user password by comparing their password hash with the
  // hash of their password's hash
  const isCorrectPassword = await argonVerify(possibleHash, key.hash);

  if (!isCorrectPassword) {
    return null;
  }

  return possibleHash;
}
