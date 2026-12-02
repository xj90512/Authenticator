import "mocha";
import { expect } from "chai";
import sinon from "sinon";
import { Encryption } from "../models/encryption";
import { bindICloudBackup, updateICloudBackup } from "../models/icloud-backup";
import { argonHash } from "../models/password";
import { StorageLocation, UserSettings } from "../models/settings";
import {
  BrowserStorage,
  EntryStorage,
  ManagedStorage,
} from "../models/storage";
import {
  forgetICloudFileBinding,
  ICloudFileChangedError,
  ICloudFileHandle,
  isICloudFileSupported,
  loadICloudFileBinding,
  queryICloudFilePermission,
  readICloudFile,
  requestICloudFilePermission,
  saveICloudFileBinding,
  writeICloudFile,
} from "../models/icloud-file";

mocha.setup("bdd");

async function writeFixture(handle: FileSystemFileHandle, contents: string) {
  const writer = await handle.createWritable();
  await writer.write(contents);
  await writer.close();
}

async function fixtureKey(
  passphrase = "iCloud fixture passphrase",
  salt = "00112233445566778899aabbccddeeff",
) {
  const derived = (await argonHash(passphrase, salt))?.split("$")[5];
  if (!derived) throw new Error("Fixture key derivation failed");
  const passwordHash = await argonHash(derived, salt);
  if (!passwordHash) throw new Error("Fixture verification hash failed");
  const key: Key = {
    dataType: "Key",
    id: crypto.randomUUID(),
    salt,
    hash: passwordHash,
    version: 3,
  };
  return {
    passphrase,
    key,
    encryption: new Encryption(derived, key.id),
    unlocked: { cachedPassphrase: derived, cachedKeyId: key.id },
  };
}

type FixtureKey = Awaited<ReturnType<typeof fixtureKey>>;

function fixtureEntry(fields: Partial<RawOTPStorage> = {}): RawOTPStorage {
  return {
    dataType: "OTPStorage",
    hash: crypto.randomUUID(),
    type: "totp",
    account: "synthetic account",
    secret: "AAAAAAAAAAAAAAAA",
    index: 0,
    encrypted: false,
    ...fields,
  };
}

async function encryptedFixture(
  entry: RawOTPStorage,
  fixture: FixtureKey,
): Promise<EncOTPStorage> {
  return {
    dataType: "EncOTPStorage",
    keyId: fixture.key.id,
    index: entry.index,
    data: await fixture.encryption.getEncryptedString(JSON.stringify(entry)),
  };
}

function fixtureVault(fixture: FixtureKey) {
  const records: Record<string, OTPStorage> = {};
  const keys = [fixture.key];
  sinon.stub(ManagedStorage, "get").resolves(false);
  const read = sinon
    .stub(BrowserStorage, "get")
    .callsFake(async () => structuredClone(records));
  sinon
    .stub(BrowserStorage, "getKeys")
    .callsFake(async () => structuredClone(keys));
  sinon
    .stub(BrowserStorage, "getKeyRecordIds")
    .callsFake(async () => keys.map(({ id }) => id));
  const settings = { storageLocation: StorageLocation.Local };
  sinon.stub(UserSettings, "items").value(settings);
  sinon.stub(UserSettings, "updateItems").resolves(settings);
  const write = sinon
    .stub(chrome.storage.local, "set")
    .callsFake(async (updates) => {
      Object.assign(records, structuredClone(updates));
    });
  const session = sinon
    .stub(chrome.storage.session, "get")
    .resolves(fixture.unlocked);
  return { keys, read, records, session, write };
}

async function encryptedSnapshot(
  fixture: FixtureKey,
  entries: RawOTPStorage[],
) {
  const contents: Record<string, EncOTPStorage | Key> = {
    [fixture.key.id]: fixture.key,
  };
  for (const entry of entries) {
    contents[entry.hash] = await encryptedFixture(entry, fixture);
  }
  return JSON.stringify(contents);
}

describe("iCloud Drive file backup", () => {
  it("checks saved permission without prompting and can renew it on demand", async () => {
    let permission: PermissionState = "prompt";
    const queryPermission = sinon.stub().callsFake(async () => permission);
    const requestPermission = sinon.stub().callsFake(async () => {
      permission = "granted";
      return permission;
    });
    const handle = {
      queryPermission,
      requestPermission,
    } as unknown as ICloudFileHandle;

    expect(await queryICloudFilePermission(handle)).to.equal("prompt");
    expect(requestPermission.called).to.equal(false);
    expect(await requestICloudFilePermission(handle)).to.equal("granted");
    expect(requestPermission.firstCall.args[0]).to.deep.equal({
      mode: "readwrite",
    });
    expect(await queryICloudFilePermission(handle)).to.equal("granted");
  });

  describe("stored file handle", () => {
    let directory: FileSystemDirectoryHandle;
    let fixtureDirectory: string;
    let handle: ICloudFileHandle;

    beforeEach(async function () {
      if (
        !isICloudFileSupported() ||
        typeof navigator.storage?.getDirectory !== "function" ||
        typeof globalThis.FileSystemFileHandle?.prototype.createWritable !==
          "function"
      ) {
        this.skip();
      }

      await forgetICloudFileBinding();
      directory = await navigator.storage.getDirectory();
      fixtureDirectory = `icloud-backup-${crypto.randomUUID()}`;
      const fixture = await directory.getDirectoryHandle(fixtureDirectory, {
        create: true,
      });
      handle = (await fixture.getFileHandle("my-backup.json", {
        create: true,
      })) as ICloudFileHandle;
      await writeFixture(handle, '{"before":1}');
    });

    afterEach(async () => {
      if (fixtureDirectory) {
        await forgetICloudFileBinding();
        await directory.removeEntry(fixtureDirectory, { recursive: true });
        fixtureDirectory = "";
      }
    });

    it("reloads the selected handle, updates that file, and keeps it when unlinked", async () => {
      const original = await readICloudFile(handle);
      await saveICloudFileBinding({
        handle,
        fingerprint: original.fingerprint,
      });

      const restored = await loadICloudFileBinding();
      expect(restored).to.exist;
      expect(restored?.handle).to.not.equal(handle);
      expect(await restored?.handle.isSameEntry(handle)).to.equal(true);
      expect(restored?.fingerprint).to.equal(original.fingerprint);
      if (!restored) throw new Error("File binding did not persist");

      const updated = await writeICloudFile(restored, '{"after":2}');
      await saveICloudFileBinding(updated);
      const reloaded = await loadICloudFileBinding();
      expect(await reloaded?.handle.isSameEntry(handle)).to.equal(true);
      expect(await readICloudFile(handle)).to.deep.equal({
        contents: '{"after":2}',
        fingerprint: reloaded?.fingerprint,
      });
      expect(reloaded?.fingerprint).to.not.equal(original.fingerprint);

      await forgetICloudFileBinding();
      expect(await loadICloudFileBinding()).to.equal(undefined);
      expect(await (await handle.getFile()).text()).to.equal('{"after":2}');
    });

    it("links an existing encrypted file and overwrites only when the vault remains unlocked", async function () {
      this.timeout(15000);

      const fixture = await fixtureKey();
      const { passphrase, encryption, unlocked } = fixture;
      const { records, session } = fixtureVault(fixture);
      const first = fixtureEntry({ account: "first-account" });
      const { hash } = first;
      records[hash] = first;
      const importEntries = sinon.stub(EntryStorage, "import").resolves();

      await writeFixture(
        handle,
        JSON.stringify(await EntryStorage.backupGetExport(encryption, true)),
      );
      const initial = await readICloudFile(handle);
      const candidate = { handle, fingerprint: initial.fingerprint };
      let refused: unknown;
      try {
        await bindICloudBackup(candidate, false, encryption, "wrong password");
      } catch (error) {
        refused = error;
      }
      expect(refused).to.include({ messageKey: "icloud_decrypt_failed" });
      expect(importEntries.called).to.equal(false);
      expect(await loadICloudFileBinding()).to.equal(undefined);

      await bindICloudBackup(candidate, false, encryption, passphrase);
      expect(importEntries.firstCall.args[1][hash].account).to.equal(
        first.account,
      );
      expect((await loadICloudFileBinding())?.fingerprint).to.equal(
        initial.fingerprint,
      );

      records[hash] = { ...first, account: "updated-account" };
      session.resetHistory();
      session.onFirstCall().resolves(unlocked);
      session.onSecondCall().resolves({});
      expect(await updateICloudBackup(encryption)).to.equal(false);
      expect(await readICloudFile(handle)).to.deep.equal(initial);

      expect(await updateICloudBackup(encryption)).to.equal(true);
      const updated = await readICloudFile(handle);
      const saved = await loadICloudFileBinding();
      expect(await saved?.handle.isSameEntry(handle)).to.equal(true);
      expect(saved?.fingerprint).to.equal(updated.fingerprint);
      const entry = JSON.parse(updated.contents)[hash] as EncOTPStorage;
      expect(entry.dataType).to.equal("EncOTPStorage");
      expect(entry).to.not.have.property("secret");
      const restored = await encryption.decryptEncSecret({
        encData: entry.data,
      } as OTPEntryInterface);
      expect(restored?.account).to.equal("updated-account");
    });

    for (const failure of ["mixed-key", "corrupted ciphertext"]) {
      it(`preserves the previous backup when the new vault contains ${failure}`, async function () {
        this.timeout(15000);
        const fixture = await fixtureKey();
        const vault = fixtureVault(fixture);
        const first = fixtureEntry();
        vault.records[first.hash] = await encryptedFixture(first, fixture);
        await writeFixture(handle, await encryptedSnapshot(fixture, [first]));
        const original = await readICloudFile(handle);
        const binding = { handle, fingerprint: original.fingerprint };
        await bindICloudBackup(
          binding,
          false,
          fixture.encryption,
          fixture.passphrase,
        );

        const added = fixtureEntry();
        if (failure === "mixed-key") {
          const other = await fixtureKey(
            "separate fixture passphrase",
            "ffeeddccbbaa99887766554433221100",
          );
          vault.records[added.hash] = await encryptedFixture(added, other);
          vault.keys.push(other.key);
        } else {
          const encrypted = await encryptedFixture(added, fixture);
          vault.records[added.hash] = { ...encrypted, data: "gcm1:AAAA" };
        }

        let refused: unknown;
        try {
          await updateICloudBackup(fixture.encryption, binding);
        } catch (error) {
          refused = error;
        }
        expect(refused).to.include({ messageKey: "icloud_backup_unreadable" });
        expect(await readICloudFile(handle)).to.deep.equal(original);
        expect((await loadICloudFileBinding())?.fingerprint).to.equal(
          original.fingerprint,
        );
      });
    }

    it("refuses to import with a local unlock that changed during restore", async function () {
      this.timeout(15000);
      const fixture = await fixtureKey();
      const vault = fixtureVault(fixture);
      const first = fixtureEntry();
      await writeFixture(handle, await encryptedSnapshot(fixture, [first]));
      const original = await readICloudFile(handle);
      await bindICloudBackup(
        { handle, fingerprint: original.fingerprint },
        false,
        fixture.encryption,
        fixture.passphrase,
      );
      expect(vault.write.callCount).to.equal(1);

      const replacement = fixtureEntry();
      await writeFixture(
        handle,
        await encryptedSnapshot(fixture, [replacement]),
      );
      const { fingerprint } = await readICloudFile(handle);
      const saved = structuredClone(vault.records);
      vault.read.callsFake(async () => {
        vault.session.resolves({
          cachedPassphrase: "rotated synthetic local key",
          cachedKeyId: crypto.randomUUID(),
        });
        return structuredClone(vault.records);
      });

      let refused: unknown;
      try {
        await bindICloudBackup(
          { handle, fingerprint },
          true,
          fixture.encryption,
          fixture.passphrase,
        );
      } catch (error) {
        refused = error;
      }
      expect(refused).to.include({ messageKey: "icloud_locked" });
      expect(vault.write.callCount).to.equal(1);
      expect(vault.records).to.deep.equal(saved);
      expect((await loadICloudFileBinding())?.fingerprint).to.equal(
        original.fingerprint,
      );
    });

    it("keeps HOTP progress on iCloud restore only when the OTP credential is unchanged", async function () {
      this.timeout(15000);
      const fixture = await fixtureKey();
      const vault = fixtureVault(fixture);
      const hotp = () =>
        fixtureEntry({
          type: "hotp",
          algorithm: "SHA1",
          digits: 6,
          counter: 2,
        });
      const same = hotp();
      const changedSecret = hotp();
      const changedAlgorithm = hotp();
      const changedDigits = hotp();
      const changedType = hotp();
      const incomingAhead = hotp();
      const first = [
        same,
        changedSecret,
        changedAlgorithm,
        changedDigits,
        changedType,
        incomingAhead,
      ];
      const local = Object.fromEntries(
        first.map((entry) => [entry.hash, { ...entry, counter: 10 }]),
      );
      async function readEntry(hash: string) {
        const encrypted = vault.records[hash] as EncOTPStorage;
        return await fixture.encryption.decryptEncSecret({
          encData: encrypted.data,
        } as OTPEntryInterface);
      }

      await writeFixture(handle, await encryptedSnapshot(fixture, first));
      const original = await readICloudFile(handle);
      await bindICloudBackup(
        { handle, fingerprint: original.fingerprint },
        false,
        fixture.encryption,
        fixture.passphrase,
      );
      expect((await readEntry(same.hash))?.counter).to.equal(2);
      await EntryStorage.import(fixture.encryption, local);
      expect((await readEntry(same.hash))?.counter).to.equal(10);

      await writeFixture(
        handle,
        await encryptedSnapshot(fixture, [
          same,
          { ...changedSecret, secret: "BBBBBBBBBBBBBBBB" },
          { ...changedAlgorithm, algorithm: "SHA256" },
          { ...changedDigits, digits: 8 },
          { ...changedType, type: "hhex" },
          { ...incomingAhead, counter: 12 },
        ]),
      );
      const { fingerprint } = await readICloudFile(handle);
      await bindICloudBackup(
        { handle, fingerprint },
        true,
        fixture.encryption,
        fixture.passphrase,
      );

      expect(await readEntry(same.hash)).to.include({ counter: 10 });
      expect(await readEntry(changedSecret.hash)).to.include({
        secret: "BBBBBBBBBBBBBBBB",
        counter: 2,
      });
      expect(await readEntry(changedAlgorithm.hash)).to.include({
        algorithm: "SHA256",
        counter: 2,
      });
      expect(await readEntry(changedDigits.hash)).to.include({
        digits: 8,
        counter: 2,
      });
      expect(await readEntry(changedType.hash)).to.include({
        type: "hhex",
        counter: 2,
      });
      expect(await readEntry(incomingAhead.hash)).to.include({ counter: 12 });

      await EntryStorage.import(fixture.encryption, { [same.hash]: same });
      expect((await readEntry(same.hash))?.counter).to.equal(2);
    });

    it("preserves edits from another device when the synced file has changed", async () => {
      const initial = await readICloudFile(handle);
      await saveICloudFileBinding({ handle, fingerprint: initial.fingerprint });
      const restored = await loadICloudFileBinding();
      if (!restored) throw new Error("File binding did not persist");

      await writeFixture(handle, '{"external":2}');
      let error: unknown;
      try {
        await writeICloudFile(restored, '{"local":3}');
      } catch (caught) {
        error = caught;
      }
      expect(error).to.be.instanceOf(ICloudFileChangedError);
      expect(await (await handle.getFile()).text()).to.equal('{"external":2}');
      expect((await loadICloudFileBinding())?.fingerprint).to.equal(
        initial.fingerprint,
      );
    });
  });
});
