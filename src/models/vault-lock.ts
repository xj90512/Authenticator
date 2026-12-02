const lockName = "authenticator-vault-key";

// Keep account writes from racing a local password change or key migration.
export async function withVaultKeyLock<T>(
  action: () => Promise<T>,
): Promise<T> {
  if (typeof navigator.locks?.request === "function") {
    return await navigator.locks.request(lockName, action);
  }
  return action();
}
