import { expect } from "chai";
import "mocha";
import { getMatchedEntries, getPopupTargetTab, getSiteName } from "../utils";

mocha.setup("bdd");

describe("context-menu popup", () => {
  let originalUrl: string;

  beforeEach(() => {
    originalUrl = location.href;
  });

  afterEach(() => {
    history.replaceState(history.state, "", originalUrl);
  });

  function setPageContext(params: Record<string, string>) {
    history.replaceState(
      history.state,
      "",
      `?${new URLSearchParams({ popup: "true", ...params })}`,
    );
  }

  it("normalizes the originating page's title and parses the hostname", async () => {
    setPageContext({
      title: "Example + sign-in",
      url: "https://login.example.com/signin",
    });

    expect(await getSiteName()).to.deep.equal([
      "examplesignin",
      "example",
      "login.example.com",
    ]);
  });

  it("normalizes a title containing a literal percent sign and escaped text", async () => {
    setPageContext({
      title: "100% complete (%25)",
      url: "https://example.com/",
    });

    expect(await getSiteName()).to.deep.equal([
      "100complete25",
      "example",
      "example.com",
    ]);
  });

  it("accepts percent-encoded bytes in the originating URL's path", async () => {
    setPageContext({
      title: "Example",
      url: "https://example.com/files/%25/%FF",
    });

    expect(await getSiteName()).to.deep.equal([
      "example",
      "example",
      "example.com",
    ]);
  });

  it("uses a mixed-case title for display matching and the bound host for autofill", async () => {
    setPageContext({ title: "UniFi OS", url: "https://portal.example.com/" });
    const entries = [{ issuer: "UniFi Ubiquiti SSO" }] as OTPEntryInterface[];
    const siteName = await getSiteName();

    expect(getMatchedEntries(siteName, entries)).to.deep.equal(entries);
    expect(getMatchedEntries(siteName, entries, true)).to.deep.equal([]);
  });

  it("reads the hostname even when the originating page has no title", async () => {
    setPageContext({ url: "https://example.com/" });

    expect(await getSiteName()).to.deep.equal([null, "example", "example.com"]);
  });

  it("retrieves the originating tab rather than the active tab", async () => {
    const tab = await chrome.tabs.create({ url: "about:blank", active: false });
    const tabId = tab.id!;
    try {
      setPageContext({ tabId: String(tabId) });

      expect((await getPopupTargetTab())?.id).to.equal(tabId);
    } finally {
      await chrome.tabs.remove(tabId);
    }
  });

  it("has no target when the originating tab has closed", async () => {
    const tab = await chrome.tabs.create({ url: "about:blank", active: false });
    const tabId = tab.id!;
    await chrome.tabs.remove(tabId);
    setPageContext({ tabId: String(tabId) });

    expect(await getPopupTargetTab()).to.equal(undefined);
  });

  it("has no target in a detached popup without an originating tab", async () => {
    setPageContext({});

    expect(await getPopupTargetTab()).to.equal(undefined);
  });
});
