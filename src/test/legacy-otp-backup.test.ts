import "mocha";
import { expect } from "chai";
import sinon from "sinon";
import { Encryption } from "../models/encryption";
import { OTPAlgorithm, OTPType } from "../models/otp";
import {
  BrowserStorage,
  EntryStorage,
  ManagedStorage,
} from "../models/storage";

mocha.setup("bdd");

describe("legacy OTP backup enums", () => {
  const sandbox = sinon.createSandbox();
  const hash = "90f85095-08e0-437e-9b10-91cb99e7c459";
  const legacy: RawOTPStorage = {
    hash,
    dataType: "OTPStorage",
    index: 0,
    encrypted: false,
    secret: "AAAAAAAAAAAAAAAA",
    type: OTPType.hotp,
    counter: 7,
    algorithm: OTPAlgorithm.SHA512,
    issuer: "Example",
    host: "example.test",
  };
  let records: Record<string, OTPStorage>;

  beforeEach(() => {
    records = {};
    sandbox
      .stub(BrowserStorage, "get")
      .callsFake(async () => structuredClone(records));
    sandbox.stub(BrowserStorage, "set").callsFake(async (updates) => {
      Object.assign(records, structuredClone(updates));
    });
    sandbox.stub(BrowserStorage, "getKeys").resolves([]);
    sandbox.stub(BrowserStorage, "getKeyRecordIds").resolves([]);
    sandbox.stub(ManagedStorage, "get").resolves(false);
  });

  afterEach(() => sandbox.restore());

  for (const asStrings of [false, true]) {
    it(`imports HOTP/SHA512 from ${asStrings ? "numeric strings" : "numbers"}`, async () => {
      const entry = asStrings
        ? {
            ...legacy,
            type: String(legacy.type),
            algorithm: String(legacy.algorithm),
          }
        : legacy;
      await EntryStorage.import(new Encryption("", ""), { [hash]: entry });
      expect(records[hash]).to.include({
        type: "hotp",
        algorithm: "SHA512",
        counter: 7,
      });
    });
  }

  it("loads numeric fields directly from existing plaintext storage", async () => {
    records[hash] = legacy;
    const [entry] = await EntryStorage.get();
    expect(entry).to.include({
      type: OTPType.hotp,
      algorithm: OTPAlgorithm.SHA512,
      counter: 7,
    });
  });

  it("unlocks and exports a legacy account while keeping encrypted backups byte-for-byte", async () => {
    const encryption = new Encryption("test-password", "test-key");
    const envelope: EncOTPStorage = {
      dataType: "EncOTPStorage",
      keyId: encryption.getEncryptionKeyId(),
      data: await encryption.getEncryptedString(JSON.stringify(legacy)),
      index: 0,
    };
    records[hash] = envelope;
    const [entry] = await EntryStorage.get();
    await entry.applyEncryption(encryption);
    expect(entry).to.include({
      type: OTPType.hotp,
      algorithm: OTPAlgorithm.SHA512,
      counter: 7,
    });

    const exported = await EntryStorage.backupGetExport(encryption, false);
    expect(exported[hash]).to.include({
      type: "hotp",
      algorithm: "SHA512",
      counter: 7,
      issuer: "Example::example.test",
    });
    await EntryStorage.import(new Encryption("", ""), {
      [hash]: exported[hash] as RawOTPStorage,
    });
    expect((await EntryStorage.get())[0]).to.include({
      type: OTPType.hotp,
      algorithm: OTPAlgorithm.SHA512,
      counter: 7,
      host: "example.test",
    });

    records[hash] = envelope;
    const encrypted = await EntryStorage.backupGetExport(encryption, true);
    expect(encrypted[hash]).to.deep.equal(envelope);
  });
});
