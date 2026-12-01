import { expect } from "chai";
import "mocha";

mocha.setup("bdd");

describe("QR capture overlay", () => {
  it("handles Escape only until the current capture ends", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);

    try {
      const frameWindow = frame.contentWindow!;
      const frameDocument = frame.contentDocument!;
      type CaptureMessage = { action: string; captureId?: string };
      let receive!: (message: CaptureMessage) => void;
      Object.defineProperty(frameWindow, "chrome", {
        value: {
          runtime: {
            onMessage: {
              addListener(
                listener: (
                  message: CaptureMessage,
                  sender: chrome.runtime.MessageSender,
                  respond: () => void,
                ) => void,
              ) {
                receive = (message) => listener(message, {}, () => {});
              },
            },
          },
        },
      });

      const script = frameDocument.createElement("script");
      script.src = chrome.runtime.getURL("js/content.js");
      await new Promise<void>((resolve, reject) => {
        script.onload = () => resolve();
        script.onerror = () =>
          reject(new Error("Could not load content script"));
        frameDocument.body.append(script);
      });

      const pressEscape = () =>
        frameWindow.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
        );
      const overlay = () => frameDocument.getElementById("__ga_grayLayout__");

      expect(pressEscape()).to.equal(true);
      receive({ action: "capture", captureId: "first-scan" });
      expect(overlay()?.style.display).to.equal("block");
      expect(pressEscape()).to.equal(false);
      expect(overlay()?.style.display).to.equal("none");
      expect(pressEscape()).to.equal(true);

      receive({ action: "capture", captureId: "second-scan" });
      expect(overlay()?.style.display).to.equal("block");
      receive({ action: "stopCapture" });
      expect(overlay()?.style.display).to.equal("none");
      expect(pressEscape()).to.equal(true);
    } finally {
      frame.remove();
    }
  });
});
