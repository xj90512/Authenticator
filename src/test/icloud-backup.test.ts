import "mocha";
import { expect } from "chai";
import sinon from "sinon";
import { saveICloudBackup } from "../models/backup";
import { Encryption } from "../models/encryption";
import { BrowserStorage } from "../models/storage";

mocha.setup("bdd");

describe("iCloud Drive file backup", () => {
  const sandbox = sinon.createSandbox();
  let originalDownloads: PropertyDescriptor | undefined;
  let download: sinon.SinonStub;

  beforeEach(() => {
    originalDownloads = Object.getOwnPropertyDescriptor(chrome, "downloads");
    download = sandbox.stub().resolves(1);
    Object.defineProperty(chrome, "downloads", {
      configurable: true,
      value: { download },
    });
  });

  afterEach(() => {
    if (originalDownloads) {
      Object.defineProperty(chrome, "downloads", originalDownloads);
    } else {
      Reflect.deleteProperty(chrome, "downloads");
    }
    sandbox.restore();
  });

  it("skips the save dialog when the vault is locked", async () => {
    const read = sandbox.stub(BrowserStorage, "get");

    await saveICloudBackup(new Encryption("", ""));

    expect(read.called).to.equal(false);
    expect(download.called).to.equal(false);
  });

  it("opens Save As with an encrypted JSON backup", async () => {
    const hash = "icloud-fixture-account";
    const secret = "AAAAAAAAAAAAAAAA";
    const encryption = new Encryption("test-salted-hash", "test-key");
    sandbox.stub(BrowserStorage, "get").resolves({
      [hash]: {
        dataType: "OTPStorage",
        type: "totp",
        hash,
        secret,
        index: 0,
        encrypted: false,
      } as OTPStorage,
    });
    sandbox.stub(BrowserStorage, "getKeys").resolves([]);

    await saveICloudBackup(encryption);

    expect(download.calledOnce).to.equal(true);
    const { url, filename, saveAs } = download.firstCall.args[0];
    expect(saveAs).to.equal(true);
    expect(filename).to.match(/^Authenticator-\d{4}-\d{2}-\d{2}\.json$/);
    const json = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    const entry = JSON.parse(json)[hash];
    expect(entry.dataType).to.equal("EncOTPStorage");
    expect(entry).to.not.have.property("secret");
    const restored = await encryption.decryptEncSecret({
      encData: entry.data,
    } as OTPEntryInterface);
    expect(restored?.secret).to.equal(secret);
  });
});
