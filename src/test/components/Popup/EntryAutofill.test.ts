import "mocha";
import { expect } from "chai";
import sinon from "sinon";
import { createPinia } from "pinia";
import { flushPromises, mount } from "@vue/test-utils";
import EntryComponent from "../../../components/Popup/EntryComponent.vue";
import { OTPEntry, OTPType } from "../../../models/otp";
import { useMenuStore } from "../../../store/Menu";

describe("manually selecting a code in the popup", () => {
  const tab = { id: 7, url: "https://login.example.test/verify" };

  for (const { title, host, enabled } of [
    { title: "fills an unbound entry", host: "", enabled: true },
    {
      title: "fills an explicitly selected entry bound to another host",
      host: "other.example.test",
      enabled: true,
    },
    { title: "only copies when autofill is off", host: "", enabled: false },
  ]) {
    it(title, async () => {
      const pinia = createPinia();
      useMenuStore(pinia).useAutofill = enabled;
      const entry = new OTPEntry({
        type: OTPType.totp,
        encrypted: false,
        index: 0,
        secret: "",
        host,
      });
      entry.code = "012345";
      const clipboard = document.createElement("input");
      clipboard.id = "codeClipboard";
      document.body.append(clipboard);
      const copy = sinon.stub(document, "execCommand").returns(true);
      const execute = sinon.stub().resolves([]);
      // Firefox exposes extension API methods through lazy getters.
      sinon
        .stub(chrome.permissions, "request")
        .value(sinon.stub().resolves(true));
      sinon
        .stub(chrome.windows, "getCurrent")
        .value(sinon.stub().resolves({ id: 1 }));
      sinon.stub(chrome.tabs, "query").value(sinon.stub().resolves([tab]));
      sinon.stub(chrome.scripting, "executeScript").value(execute);
      const popupEntry = mount(EntryComponent, {
        props: { entry },
        global: { plugins: [pinia], mocks: { i18n: { copied: "Copied" } } },
      });
      try {
        await popupEntry.trigger("click");
        await flushPromises();
        expect(copy.calledOnceWithExactly("Copy")).to.equal(true);
        expect(clipboard.value).to.equal(entry.code);
        expect(execute.callCount).to.equal(enabled ? 1 : 0);
        if (enabled) {
          const [{ target, args }] = execute.firstCall.args;
          expect(target).to.deep.equal({ tabId: tab.id });
          expect(args).to.deep.equal([new URL(tab.url).origin, entry.code]);
        }
      } finally {
        popupEntry.unmount();
        clipboard.remove();
      }
    });
  }
});
