import { expect } from "chai";
import "mocha";
import sinon from "sinon";
import { EntryStorage } from "../models/storage";
import {
  claimQrCapture,
  lockVaultAndStopQrCapture,
  startQrCapture,
} from "../qr-capture";

mocha.setup("bdd");

describe("QR capture lifecycle", () => {
  const sandbox = sinon.createSandbox();
  let session: Record<string, unknown>;
  let restoreMethods: Array<() => void>;
  let sendMessage: sinon.SinonStub;

  // Firefox exposes WebExtension methods through configurable getters.
  function replaceMethod(api: object, name: string, method: unknown) {
    const original = Object.getOwnPropertyDescriptor(api, name)!;
    Object.defineProperty(api, name, { value: method, configurable: true });
    restoreMethods.push(() => Object.defineProperty(api, name, original));
  }

  beforeEach(() => {
    session = {};
    restoreMethods = [];
    sendMessage = sinon.stub().resolves("beginCapture");
    sandbox.stub(EntryStorage, "isPasswordRequiredByPolicy").resolves(false);
    sandbox.stub(EntryStorage, "requiresUnlock").resolves(false);
    replaceMethod(
      chrome.storage.session,
      "get",
      async (keys: string | string[]) =>
        Object.fromEntries([keys].flat().map((key) => [key, session[key]])),
    );
    replaceMethod(chrome.storage.session, "set", async (values: object) => {
      Object.assign(session, values);
    });
    replaceMethod(chrome.storage.session, "remove", async (keys: string[]) => {
      for (const key of keys) {
        delete session[key];
      }
    });
    replaceMethod(chrome.scripting, "insertCSS", sinon.stub().resolves());
    replaceMethod(chrome.scripting, "executeScript", sinon.stub().resolves());
    replaceMethod(chrome.tabs, "sendMessage", sendMessage);
  });

  afterEach(() => {
    for (const restore of restoreMethods.reverse()) {
      restore();
    }
    sandbox.restore();
  });

  it("closes the former tab's scan before starting the next one", async () => {
    expect(await startQrCapture(7)).to.equal(true);
    const firstId = session.captureId as string;

    expect(await startQrCapture(9)).to.equal(true);
    const secondId = session.captureId as string;

    expect(sendMessage.args).to.deep.equal([
      [7, { action: "capture", captureId: firstId }, { frameId: 0 }],
      [7, { action: "stopCapture" }, { frameId: 0 }],
      [9, { action: "capture", captureId: secondId }, { frameId: 0 }],
    ]);
    expect(await claimQrCapture(7, firstId)).to.equal(false);
    expect(await claimQrCapture(9, secondId)).to.equal(true);
    expect(await claimQrCapture(9, secondId)).to.equal(false);
  });

  it("rejects a delayed claim after restarting a capture in the same tab", async () => {
    await startQrCapture(7);
    const firstId = session.captureId as string;
    await startQrCapture(7);
    const secondId = session.captureId as string;

    expect(firstId).to.not.equal(secondId);
    expect(await claimQrCapture(7, firstId)).to.equal(false);
    expect(await claimQrCapture(7, secondId)).to.equal(true);
  });

  it("clears a scan on lock and prevents a queued restart of a locked vault", async () => {
    session.cachedPassphrase = "fixture";
    session.cachedKeyId = "fixture";
    (EntryStorage.requiresUnlock as sinon.SinonStub).resolves(true);

    const start = startQrCapture(7);
    const lock = lockVaultAndStopQrCapture();
    const restart = startQrCapture(9);

    expect(await start).to.equal(true);
    await lock;
    expect(await restart).to.equal(false);
    expect(sendMessage.callCount).to.equal(2);
    expect(sendMessage.lastCall.args).to.deep.equal([
      7,
      { action: "stopCapture" },
      { frameId: 0 },
    ]);
    expect(session).to.deep.equal({
      cachedPassphrase: null,
      cachedKeyId: null,
    });
  });

  it("does not show capture when enterprise policy requires a master password", async () => {
    (EntryStorage.isPasswordRequiredByPolicy as sinon.SinonStub).resolves(true);

    expect(await startQrCapture(7)).to.equal(false);
    expect(sendMessage.called).to.equal(false);
  });

  it("revokes the grant when the tab does not acknowledge capture", async () => {
    sendMessage.onFirstCall().rejects();

    expect(await startQrCapture(7)).to.equal(false);
    expect(session).to.deep.equal({});
    expect(sendMessage.lastCall.args).to.deep.equal([
      7,
      { action: "stopCapture" },
      { frameId: 0 },
    ]);
  });
});
