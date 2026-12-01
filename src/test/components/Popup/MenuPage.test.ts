import "mocha";
import { assert } from "chai";
import * as sinon from "sinon";
import { mount, VueWrapper } from "@vue/test-utils";
import { createTestingPinia } from "@pinia/testing";

import MenuPage from "../../../components/Popup/MenuPage.vue";
import { useMenuStore } from "../../../store/Menu";

mocha.setup("bdd");

describe("MenuPage", () => {
  const i18n = {
    advisor: "Advisor",
    permissions: "Permissions",
    backup: "Backup",
    security: "Security",
    sync_clock: "Sync clock",
    resize_popup_page: "Preferences",
    feedback: "Feedback",
    source: "Source code",
    about: "About",
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let wrapper: VueWrapper<any>;

  const mountMenu = () => {
    const pinia = createTestingPinia({
      createSpy: sinon.spy,
      stubActions: true,
    });
    useMenuStore(pinia).version = "1.2.3";
    return mount(MenuPage, {
      global: { plugins: [pinia], mocks: { i18n } },
    });
  };

  beforeEach(async () => {
    wrapper = mountMenu();
  });

  it("keeps the backup and permissions entries without external menu links", () => {
    assert.isTrue(wrapper.find('[title="Backup"]').exists());
    assert.equal(wrapper.find("a").attributes("href"), "permissions.html");
    assert.lengthOf(wrapper.findAll("a"), 1);
    for (const label of ["Feedback", "Source code", "About"]) {
      assert.isFalse(wrapper.find(`[title="${label}"]`).exists());
    }
  });

  describe("extension version", () => {
    it("should be displayed", () => {
      assert.equal(wrapper.find("#version").text(), "Version 1.2.3");
    });
  });
});
