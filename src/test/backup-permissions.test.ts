import "mocha";
import { expect } from "chai";
import { isFirefox } from "../browser";

mocha.setup("bdd");

describe("backup permissions", () => {
  it("offers Save As on both browsers and restricts Google Drive to Chrome", () => {
    const manifest = chrome.runtime.getManifest();
    expect(manifest.optional_permissions).to.include("downloads");
    expect(manifest.permissions?.includes("identity")).to.equal(!isFirefox);
    expect(
      (manifest.optional_host_permissions ?? []).includes(
        "https://www.googleapis.com/*",
      ),
    ).to.equal(!isFirefox);
  });
});
