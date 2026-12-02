const DATABASE = "authenticator-icloud";
const STORE = "backup-files";
const KEY = "active";
const READ_WRITE = { mode: "readwrite" } as const;

export interface ICloudFileHandle extends FileSystemFileHandle {
  queryPermission(descriptor: typeof READ_WRITE): Promise<PermissionState>;
  requestPermission(descriptor: typeof READ_WRITE): Promise<PermissionState>;
  createWritable(
    options?: FileSystemCreateWritableOptions & { mode?: "exclusive" },
  ): Promise<FileSystemWritableFileStream>;
}

export interface ICloudFileBinding {
  handle: ICloudFileHandle;
  fingerprint: string;
}

type FilePickerWindow = Window & {
  showOpenFilePicker?: (options: {
    types: { accept: Record<string, string[]> }[];
  }) => Promise<ICloudFileHandle[]>;
};

export class ICloudFileChangedError extends Error {
  constructor() {
    super("The bound backup file changed since it was last read or written.");
    this.name = "ICloudFileChangedError";
  }
}

export function isICloudFileSupported(): boolean {
  return (
    typeof (window as FilePickerWindow).showOpenFilePicker === "function" &&
    typeof FileSystemFileHandle !== "undefined" &&
    typeof FileSystemFileHandle.prototype.createWritable === "function" &&
    typeof indexedDB !== "undefined" &&
    typeof navigator.locks?.request === "function"
  );
}

export async function pickICloudFile(): Promise<ICloudFileHandle | undefined> {
  const pickerWindow = window as FilePickerWindow;
  if (!pickerWindow.showOpenFilePicker) {
    throw new DOMException(
      "The file picker is unavailable.",
      "NotSupportedError",
    );
  }
  try {
    const [handle] = await pickerWindow.showOpenFilePicker({
      types: [{ accept: { "application/json": [".json"] } }],
    });
    return handle;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return undefined;
    }
    throw error;
  }
}

function openBindingDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withBindingStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openBindingDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = operation(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    database.close();
  }
}

export function loadICloudFileBinding(): Promise<
  ICloudFileBinding | undefined
> {
  return withBindingStore("readonly", (store) => store.get(KEY));
}

export async function saveICloudFileBinding(
  binding: ICloudFileBinding,
): Promise<void> {
  // IndexedDB can store the native file handle and restore it after a restart.
  await withBindingStore("readwrite", (store) => store.put(binding, KEY));
}

export async function forgetICloudFileBinding(): Promise<void> {
  await withBindingStore("readwrite", (store) => store.delete(KEY));
}

export function queryICloudFilePermission(
  handle: ICloudFileHandle,
): Promise<PermissionState> {
  return handle.queryPermission(READ_WRITE);
}

export function requestICloudFilePermission(
  handle: ICloudFileHandle,
): Promise<PermissionState> {
  return handle.requestPermission(READ_WRITE);
}

async function fingerprintFile(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function readFileBytes(handle: ICloudFileHandle): Promise<ArrayBuffer> {
  return (await handle.getFile()).arrayBuffer();
}

export async function readICloudFile(
  handle: ICloudFileHandle,
): Promise<{ contents: string; fingerprint: string }> {
  const bytes = await readFileBytes(handle);
  return {
    contents: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    fingerprint: await fingerprintFile(bytes),
  };
}

async function assertUnchanged(binding: ICloudFileBinding): Promise<void> {
  const currentFingerprint = await fingerprintFile(
    await readFileBytes(binding.handle),
  );
  if (currentFingerprint !== binding.fingerprint) {
    throw new ICloudFileChangedError();
  }
}

export async function writeICloudFile(
  binding: ICloudFileBinding,
  contents: string,
): Promise<ICloudFileBinding> {
  const bytes = new TextEncoder().encode(contents);
  const fingerprint = await fingerprintFile(bytes);
  await assertUnchanged(binding);

  const writer = await binding.handle.createWritable({ mode: "exclusive" });
  try {
    await writer.write(bytes);
    // Until close(), Chrome writes to a swap file. Check the original again
    // before committing, in case iCloud changed it while the backup was staged.
    await assertUnchanged(binding);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => undefined);
    throw error;
  }
  return { handle: binding.handle, fingerprint };
}
