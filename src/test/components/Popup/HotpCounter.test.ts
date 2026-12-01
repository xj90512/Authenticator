import "mocha";
import { assert } from "chai";
import sinon from "sinon";
import { createPinia } from "pinia";
import { reactive, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import EntryComponent from "../../../components/Popup/EntryComponent.vue";
import BackupPage from "../../../components/Popup/BackupPage.vue";
import { OTPEntry, OTPType } from "../../../models/otp";
import { Encryption } from "../../../models/encryption";
import { BrowserStorage } from "../../../models/storage";
import { useStyleStore } from "../../../store/Style";
import { useNotificationStore } from "../../../store/Notification";

mocha.setup("bdd");

describe("HOTP next counter editor", () => {
  const selector = ".hotp-counter-input";
  let container: HTMLElement;
  let restorePermissionRequest: (() => void) | undefined;
  function stubClipboardPermission(granted: boolean) {
    // Firefox exposes a lazy WebExtension API property. Stubbing its getter
    // as a method leaves callers reading the native request function.
    const api = chrome.permissions;
    const descriptor = Object.getOwnPropertyDescriptor(api, "request");
    const request = sinon.stub().resolves(granted);
    Object.defineProperty(api, "request", {
      configurable: true,
      value: request,
    });
    restorePermissionRequest = () => {
      if (descriptor) Object.defineProperty(api, "request", descriptor);
      else Reflect.deleteProperty(api, "request");
    };
    return request;
  }
  beforeEach(() => {
    container = document.createElement("div");
    container.id = "codes";
    container.className = "edit";
    document.body.appendChild(container);
  });
  afterEach(() => {
    container.remove();
    restorePermissionRequest?.();
    restorePermissionRequest = undefined;
    sinon.restore();
  });
  const i18n = {
    next_hotp_counter: "Counter for next code",
    invalid_hotp_counter: "Invalid next counter",
    updateFailure: "Save failed",
  };
  function render(type = OTPType.hotp, locked = false) {
    const pinia = createPinia();
    const entry = reactive(
      new OTPEntry(
        {
          encrypted: locked,
          type,
          index: 0,
          secret: type === OTPType.hhex ? "616263646566" : "MFRGGZDFMY",
          counter: 3,
        },
        new Encryption("test-only", "test-key"),
      ),
    );
    entry.code = "123456";
    const wrapper = mount(EntryComponent, {
      attachTo: container,
      props: { entry },
      global: { plugins: [pinia], mocks: { i18n } },
    });
    const style = useStyleStore(pinia);
    return {
      entry,
      wrapper,
      style,
      pinia,
      notification: useNotificationStore(pinia),
    };
  }

  for (const type of [OTPType.hotp, OTPType.hhex, OTPType.totp]) {
    it(`shows the field only in edit mode for an unlocked ${OTPType[type]} entry when counter-based`, async () => {
      const { wrapper, style } = render(type);
      assert.isFalse(wrapper.find(selector).exists());
      style.toggleEdit();
      await nextTick();
      assert.equal(wrapper.find(selector).exists(), type !== OTPType.totp);
      if (type !== OTPType.totp) {
        const field = wrapper.get<HTMLInputElement>(selector).element;
        assert.isAbove(field.getBoundingClientRect().height, 0);
        assert.include(field.labels![0].textContent, i18n.next_hotp_counter);
      }
      style.toggleEdit();
      await nextTick();
      assert.isFalse(wrapper.find(selector).exists());
      wrapper.unmount();
    });
  }

  it("keeps the counter hidden for a locked HOTP entry", async () => {
    const { wrapper, style } = render(OTPType.hotp, true);
    style.toggleEdit();
    await nextTick();
    assert.isFalse(wrapper.find(selector).exists());
    wrapper.unmount();
  });

  it("preserves the old code and counter on invalid input, Escape, or a failed write", async () => {
    const { wrapper, entry, style, notification } = render();
    const read = sinon
      .stub(BrowserStorage, "get")
      .rejects(new Error("storage unavailable"));
    style.toggleEdit();
    await nextTick();
    const field = wrapper.get<HTMLInputElement>(selector);
    for (const invalid of [
      "",
      "-1",
      "1.5",
      String(Number.MAX_SAFE_INTEGER),
      "9007199254740992",
    ]) {
      await field.setValue(invalid);
      assert.equal(field.element.value, "3");
    }
    field.element.value = "42";
    await field.trigger("input");
    await field.trigger("keydown", { key: "Escape" });
    await field.trigger("change");
    assert.isFalse(read.called);
    await field.setValue("42");
    await waitFor(() => notification.message.includes(i18n.updateFailure));
    assert.isTrue(read.calledOnce);
    assert.include(notification.message, i18n.updateFailure);
    assert.equal(field.element.value, "3");
    assert.equal(entry.counter, 3);
    assert.equal(entry.code, "123456");
    wrapper.unmount();
  });

  it("consumes the last representable position once when clipboard access is denied", async () => {
    const { wrapper, entry, notification } = render(OTPType.hhex);
    entry.counter = Number.MAX_SAFE_INTEGER - 1;
    const read = sinon
      .stub(BrowserStorage, "get")
      .resolves({ [entry.hash]: {} as OTPStorage });
    const write = sinon.stub(BrowserStorage, "set").resolves();
    const permission = stubClipboardPermission(false);
    const copy = sinon.stub(document, "execCommand").returns(true);
    const clock = sinon.useFakeTimers({
      toFake: ["setTimeout"],
      shouldAdvanceTime: true,
    });
    try {
      await wrapper.get(".counter").trigger("click");
      await waitFor(() => entry.counter === Number.MAX_SAFE_INTEGER);
      assert.match(entry.code, /^\d{6}$/);
      await clock.tickAsync(3001);
      await wrapper.get(".counter").trigger("click");
      assert.include(notification.message, i18n.invalid_hotp_counter);
      assert.isTrue(
        read.calledOnce && write.calledOnce && permission.calledOnce,
      );
      assert.isFalse(copy.called);
    } finally {
      clock.restore();
      wrapper.unmount();
    }
  });

  it("commits an encrypted zero counter before clearing the previous code, then consumes zero once", async () => {
    const { wrapper, entry, style, pinia } = render();
    const data: Record<string, OTPStorage> = {
      [entry.hash]: {
        dataType: "EncOTPStorage",
        index: 0,
        keyId: "test-key",
        data: "fixture",
      },
    };
    sinon
      .stub(BrowserStorage, "get")
      .callsFake(async () => structuredClone(data));
    let releaseWrite!: () => void;
    const pending = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const write = sinon
      .stub(BrowserStorage, "set")
      .callsFake(async (changes) => {
        await pending;
        Object.assign(data, structuredClone(changes));
      });
    const files = new Map<string, Blob>();
    sinon.stub(URL, "createObjectURL").callsFake((file) => {
      const url = `blob:test/${files.size}`;
      files.set(url, file as Blob);
      return url;
    });
    async function checkDownloads(counter: number) {
      const backup = mount(BackupPage, {
        global: { plugins: [pinia], mocks: { i18n } },
      });
      const uri = new URL(
        await files.get(backup.vm.exportOneLineOtpAuthFile)!.text(),
      );
      assert.equal(uri.searchParams.get("counter"), String(counter));
      const json = JSON.parse(
        await files.get(backup.vm.exportEncryptedFile)!.text(),
      );
      const restored = new OTPEntry({
        encrypted: true,
        keyId: "test-key",
        hash: entry.hash,
        index: 0,
        encData: json[entry.hash].data,
      });
      await restored.applyEncryption(entry.encryption!);
      assert.isNotNull(restored.secret);
      assert.equal(restored.counter, counter);
      backup.unmount();
    }
    style.toggleEdit();
    await nextTick();
    const field = wrapper.get<HTMLInputElement>(selector);
    await field.setValue("0");
    await field.trigger("change");
    await wrapper.get(".counter").trigger("click");
    assert.equal(entry.counter, 3);
    assert.equal(entry.code, "123456");
    releaseWrite();
    await waitFor(() => entry.counter === 0);
    assert.isTrue(write.calledOnce);
    assert.match(entry.code, /^•+$/);
    const stored = data[entry.hash];
    assert.equal(stored.dataType, "EncOTPStorage");
    const restored = new OTPEntry({
      encrypted: true,
      keyId: "test-key",
      hash: entry.hash,
      index: 0,
      encData: (stored as EncOTPStorage).data,
    });
    await restored.applyEncryption(entry.encryption!);
    assert.equal(restored.counter, 0);
    await checkDownloads(0);
    restored.generate();
    style.toggleEdit();
    await nextTick();
    const clipboard = document.createElement("input");
    clipboard.id = "codeClipboard";
    container.appendChild(clipboard);
    const permission = stubClipboardPermission(true);
    const copy = sinon.stub(document, "execCommand").returns(true);
    await wrapper.get(".counter").trigger("click");
    assert.isTrue(permission.calledOnce);
    assert.isFalse(copy.called);
    await waitFor(() => copy.calledOnce);
    assert.isTrue(write.calledTwice);
    assert.equal(entry.counter, 1);
    assert.equal(entry.code, restored.code);
    assert.equal(clipboard.value, restored.code);
    await checkDownloads(1);
    wrapper.unmount();
  });

  async function waitFor(check: () => boolean) {
    for (let attempts = 0; attempts < 100 && !check(); attempts++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.isTrue(check());
  }
});
