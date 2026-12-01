import "mocha";
import { expect } from "chai";
import { createPinia, setActivePinia } from "pinia";
import sinon from "sinon";
import { StorageLocation, UserSettings } from "../models/settings";
import { EntryStorage, ManagedStorage } from "../models/storage";
import { useAdvisorStore } from "../store/Advisor";
import { useBackupStore } from "../store/Backup";
import { useMenuStore } from "../store/Menu";

mocha.setup("bdd");

describe("popup initialization reads", () => {
  const sandbox = sinon.createSandbox();

  beforeEach(() => {
    setActivePinia(createPinia());
  });
  afterEach(() => sandbox.restore());

  it("uses the account snapshot and reads all seven menu policies once", async () => {
    const readSettings = sandbox.stub(UserSettings, "updateItems");
    const readKey = sandbox.stub(EntryStorage, "hasEncryptionKey");
    const policy = sandbox.stub(chrome.storage.managed, "get").yields({
      disableBackup: true,
      disableExport: true,
      enforcePassword: true,
      enforceAutolock: 9,
      storageArea: "sync",
      passwordPolicy: "pattern",
      passwordPolicyHint: "hint",
    });
    const settings = {
      autolock: 0,
      storageLocation: StorageLocation.Sync,
      autofill: true,
    };
    const menu = useMenuStore();
    const advisor = useAdvisorStore();
    await Promise.all([
      menu.init(settings),
      useBackupStore().init(settings),
      advisor.init(settings, true),
    ]);
    expect(policy.callCount).to.equal(1);
    expect(readSettings.callCount).to.equal(0);
    expect(readKey.callCount).to.equal(0);
    expect(menu).to.include({
      backupDisabled: true,
      exportDisabled: true,
      enforcePassword: true,
      enforceAutolock: 9,
      storageArea: "sync",
      passwordPolicy: "pattern",
      passwordPolicyHint: "hint",
    });
    expect(advisor.insights.map((i) => i.id)).to.deep.equal(["autoLockNotSet"]);
    policy.yields({});
    await menu.init(settings);
    expect(menu.enforceAutolock).to.equal(false);
    expect(menu.exportDisabled).to.equal(false);
    expect(policy.callCount).to.equal(2);
  });

  it("reads the key at most once on a standalone advisor refresh", async () => {
    const readSettings = sandbox
      .stub(UserSettings, "updateItems")
      .resolves(UserSettings.items);
    const readKey = sandbox
      .stub(EntryStorage, "hasEncryptionKey")
      .resolves(true);
    const advisor = useAdvisorStore();
    await advisor.updateInsight({ autolock: 0 });
    expect(readKey.callCount).to.equal(1);
    await advisor.updateInsight({
      advisorIgnoreList: ["passwordNotSet", "autoLockNotSet"],
    });
    expect(readKey.callCount).to.equal(1);
    expect(readSettings.callCount).to.equal(0);
  });

  it("falls back after ten milliseconds and retries policy on the next read", async () => {
    const policy = sandbox.stub(chrome.storage.managed, "get");
    const clock = sandbox.useFakeTimers();
    const first = ManagedStorage.get("disableExport", false);
    await clock.tickAsync(10);
    expect(await first).to.equal(false);
    policy.firstCall.yield({ disableExport: true });
    policy.onSecondCall().yields({ disableExport: false });
    expect(await ManagedStorage.get("disableExport", false)).to.equal(false);
    expect(policy.callCount).to.equal(2);
  });

  it("applies a late managed policy to the already initialized menu", async () => {
    const policy = sandbox.stub(chrome.storage.managed, "get");
    const clock = sandbox.useFakeTimers();
    const menu = useMenuStore();
    const ready = menu.init({});
    await clock.tickAsync(10);
    await ready;
    expect(menu.exportDisabled).to.equal(false);
    policy.firstCall.yield({ disableExport: true, enforceAutolock: 9 });
    expect(menu.exportDisabled).to.equal(true);
    expect(menu.enforceAutolock).to.equal(9);
  });

  it("ignores a late response from an older menu initialization", async () => {
    const policy = sandbox.stub(chrome.storage.managed, "get");
    const clock = sandbox.useFakeTimers();
    const menu = useMenuStore();
    const first = menu.init({});
    await clock.tickAsync(10);
    await first;
    policy.onSecondCall().yields({ disableExport: true, enforceAutolock: 5 });
    await menu.init({});
    policy.firstCall.yield({ disableExport: false, enforceAutolock: 9 });
    expect(menu.exportDisabled).to.equal(true);
    expect(menu.enforceAutolock).to.equal(5);
  });
});
