import "mocha";
import { expect } from "chai";
import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import sinon from "sinon";
import BackupPage from "../../../components/Popup/BackupPage.vue";
import { OTPAlgorithm, OTPType } from "../../../models/otp";
import { useAccountsStore } from "../../../store/Accounts";

mocha.setup("bdd");

describe("BackupPage legacy account export", () => {
  it("downloads a numeric HOTP account as an otpauth URI with its counter and algorithm", async () => {
    const pinia = createPinia();
    const hash = crypto.randomUUID();
    useAccountsStore(pinia).exportData = {
      [hash]: {
        hash,
        type: OTPType.hotp,
        algorithm: OTPAlgorithm.SHA512,
        counter: 7,
        issuer: "Example::example.test",
        account: "user",
        index: 0,
        encrypted: false,
        secret: "AAAAAAAAAAAAAAAA",
      },
    };
    const blobs = new Map<string, Blob>();
    const objectURL = sinon.stub(URL, "createObjectURL").callsFake((blob) => {
      const url = `blob:test/${blobs.size}`;
      blobs.set(url, blob as Blob);
      return url;
    });
    const wrapper = mount(BackupPage, {
      global: { plugins: [pinia], mocks: { i18n: {} } },
    });
    try {
      const href = wrapper
        .get('a[download="authenticator.txt"]')
        .attributes("href");
      const blob = href && blobs.get(href);
      if (!blob) throw new Error("Download link has no backing file");
      const uri = new URL(await blob.text());
      expect(uri.protocol).to.equal("otpauth:");
      expect(uri.host).to.equal("hotp");
      expect(uri.searchParams.get("counter")).to.equal("7");
      expect(uri.searchParams.get("algorithm")).to.equal("SHA512");
      expect(uri.searchParams.get("issuer")).to.equal("Example::example.test");
    } finally {
      wrapper.unmount();
      objectURL.restore();
    }
  });
});
