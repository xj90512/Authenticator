import { expect } from "chai";
import "mocha";
import sinon from "sinon";
import { autofillTab, fillOtpField } from "../autofill";

mocha.setup("bdd");

describe("autofill", () => {
  let form: HTMLFormElement;

  beforeEach(() => {
    form = document.createElement("form");
    document.body.append(form);
  });

  afterEach(() => {
    form.remove();
  });

  it("prefers the one-time-code input and fires one input and change event", () => {
    form.innerHTML = `
      <input name="postalCode">
      <input autocomplete="section-login one-time-code">
    `;
    const [postal, otp] = Array.from(form.querySelectorAll("input"));
    const onInput = sinon.spy();
    const onChange = sinon.spy();
    form.addEventListener("input", onInput);
    form.addEventListener("change", onChange);
    postal.focus();

    fillOtpField(location.origin, "012345");

    expect(postal.value).to.equal("");
    expect(otp.value).to.equal("012345");
    expect(onInput.callCount).to.equal(1);
    expect(onChange.callCount).to.equal(1);
  });

  it("skips unavailable fields and replaces an expired numeric code", () => {
    form.innerHTML = `
      <input name="otp" style="visibility: hidden">
      <fieldset disabled><input name="otp"></fieldset>
      <input name="otp" readonly>
      <input name="otp" value="keep this value">
      <input name="otp" type="tel" value="87654321">
    `;
    const inputs = Array.from(form.querySelectorAll("input"));

    fillOtpField(location.origin, "01234567");

    expect(inputs.map((input) => input.value)).to.deep.equal([
      "",
      "",
      "",
      "keep this value",
      "01234567",
    ]);
  });

  it("uses the focused field when it has no OTP marker", () => {
    form.innerHTML = '<input name="name"><input name="verification">';
    const [name, verification] = Array.from(form.querySelectorAll("input"));
    verification.focus();

    fillOtpField(location.origin, "012345");

    expect(name.value).to.equal("");
    expect(verification.value).to.equal("012345");
  });

  it("executes the fill once in the selected tab and handles unavailable tabs", async () => {
    const scripting = chrome.scripting;
    // Firefox exposes this API through a configurable getter.
    const original = Object.getOwnPropertyDescriptor(
      scripting,
      "executeScript",
    )!;
    const execute = sinon.stub().rejects();
    const tab = { id: 7, url: "https://example.com/verify" } as chrome.tabs.Tab;

    Object.defineProperty(scripting, "executeScript", {
      configurable: true,
      value: execute,
    });
    try {
      await autofillTab(tab, "012345");
    } finally {
      Object.defineProperty(scripting, "executeScript", original);
    }

    expect(execute.callCount).to.equal(1);
    expect(execute.firstCall.args[0]).to.deep.equal({
      target: { tabId: 7 },
      func: fillOtpField,
      args: ["https://example.com", "012345"],
    });
  });
});
