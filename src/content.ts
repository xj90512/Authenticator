// @ts-expect-error - injected by vue-svg-loader
import scanGIF from "../images/scan.gif";

// Keep the one-shot capture ID in the isolated script world. The overlay
// remains in the DOM after a scan and can be shown again by the page.
let captureId: string | undefined;
let captureTimer: number | undefined;

const captureWorld = globalThis as typeof globalThis & {
  authenticatorQrListenerInstalled?: boolean;
};
if (!captureWorld.authenticatorQrListenerInstalled) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.action) {
      case "capture":
        if (typeof message.captureId !== "string") {
          break;
        }
        stopCapture();
        captureId = message.captureId;
        showGrayLayout();
        window.addEventListener("keydown", handleCaptureKeydown, true);
        sendResponse("beginCapture");
        break;
      case "errorqr":
        alert(chrome.i18n.getMessage("errorqr"));
        break;
      case "errorsecret":
        alert(chrome.i18n.getMessage("errorsecret") + message.secret);
        break;
      case "errorenc":
        alert(chrome.i18n.getMessage("phrase_incorrect"));
        break;
      case "added":
        alert(message.account + chrome.i18n.getMessage("added"));
        break;
      case "text":
        alert(message.text);
        break;
      case "migrationfail":
        alert(chrome.i18n.getMessage("migration_fail"));
        break;
      case "migrationpartlyfail":
        alert(chrome.i18n.getMessage("migration_partly_fail"));
        break;
      case "migrationsuccess":
        alert(chrome.i18n.getMessage("updateSuccess"));
        break;
      case "stopCapture":
        stopCapture();
        break;
      default:
        // invalid command, ignore it
        break;
    }
    // Only "capture" responds, and it does so synchronously, so don't return
    // true. Returning true kept the channel open waiting for a response that
    // never came for the other actions (e.g. errorqr when a scan finds no QR),
    // making the background sender's sendMessage promise reject.
  });
  captureWorld.authenticatorQrListenerInstalled = true;
}

function handleCaptureKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    stopCapture();
  }
}

function stopCapture() {
  captureId = undefined;
  window.clearTimeout(captureTimer);
  captureTimer = undefined;
  window.removeEventListener("keydown", handleCaptureKeydown, true);

  for (const id of ["__ga_captureBox__", "__ga_grayLayout__"]) {
    const element = document.getElementById(id);
    if (element) {
      element.style.display = "none";
    }
  }
}

function showGrayLayout() {
  let grayLayout = document.getElementById("__ga_grayLayout__");
  if (!grayLayout) {
    grayLayout = document.createElement("div");
    grayLayout.id = "__ga_grayLayout__";
    document.body.appendChild(grayLayout);
    const scan = document.createElement("div");
    scan.className = "scan";
    scan.id = "__ga_scan__";
    grayLayout.appendChild(scan);
    const captureBox = document.createElement("div");
    captureBox.id = "__ga_captureBox__";
    grayLayout.appendChild(captureBox);
    grayLayout.onmousedown = grayLayoutDown;
    grayLayout.onmousemove = grayLayoutMove;
    grayLayout.onmouseup = (event) => {
      grayLayoutUp(event);
    };
    grayLayout.oncontextmenu = (event) => {
      event.preventDefault();
      return;
    };
    // Belt-and-suspenders: explicitly refuse native drag (e.g. dragging over an
    // image/link under the overlay), which otherwise shows the no-drop cursor.
    grayLayout.ondragstart = () => false;
    grayLayout.style.userSelect = "none";
  }
  const scan = document.getElementById("__ga_scan__");
  if (scan) {
    scan.style.background = `url('${scanGIF}') no-repeat center`;
  }
  grayLayout.style.display = "block";
}

function grayLayoutDown(event: MouseEvent) {
  // Synthetic events come from the page, not the user.
  if (!event.isTrusted || !captureId) {
    return;
  }
  if (event.button === 1 || event.button === 2) {
    event.preventDefault();
    return;
  }
  const captureBox = document.getElementById("__ga_captureBox__");
  if (!captureBox) {
    return;
  }

  // Stop the browser from starting a native text-selection / image drag, which
  // shows the "no-drop" cursor and steals the gesture from our drag-select.
  event.preventDefault();

  sessionStorage.setItem("captureBoxPositionLeft", event.clientX.toString());
  sessionStorage.setItem("captureBoxPositionTop", event.clientY.toString());
  captureBox.style.left = event.clientX + "px";
  captureBox.style.top = event.clientY + "px";
  captureBox.style.width = "1px";
  captureBox.style.height = "1px";
  captureBox.style.display = "block";

  const scan = document.getElementById("__ga_scan__");
  if (scan) {
    scan.style.background = "transparent";
  }
  return;
}

function grayLayoutMove(event: MouseEvent) {
  if (event.button === 1 || event.button === 2) {
    event.preventDefault();
    return;
  }
  // Only redraw while the left button is actually held. Without this the box
  // tracked every bare pointer move (before the first click and after release),
  // so the selection felt jumpy and "undraggable".
  if (event.buttons !== 1) {
    return;
  }
  const captureBox = document.getElementById("__ga_captureBox__");
  if (!captureBox) {
    return;
  }

  const captureBoxLeft = Math.min(
    Number(sessionStorage.getItem("captureBoxPositionLeft")),
    event.clientX,
  );
  const captureBoxTop = Math.min(
    Number(sessionStorage.getItem("captureBoxPositionTop")),
    event.clientY,
  );
  const captureBoxWidth =
    Math.abs(
      Number(sessionStorage.getItem("captureBoxPositionLeft")) - event.clientX,
    ) - 1;
  const captureBoxHeight =
    Math.abs(
      Number(sessionStorage.getItem("captureBoxPositionTop")) - event.clientY,
    ) - 1;
  captureBox.style.left = captureBoxLeft + "px";
  captureBox.style.top = captureBoxTop + "px";
  captureBox.style.width = captureBoxWidth + "px";
  captureBox.style.height = captureBoxHeight + "px";
  return;
}

function grayLayoutUp(event: MouseEvent) {
  const claimedId = captureId;
  if (!event.isTrusted || !claimedId) {
    return;
  }
  const grayLayout = document.getElementById("__ga_grayLayout__");
  const captureBox = document.getElementById("__ga_captureBox__");
  if (!captureBox || !grayLayout) {
    return;
  }
  captureId = undefined;

  if (event.button === 1 || event.button === 2) {
    event.preventDefault();
    captureTimer = window.setTimeout(stopCapture, 100);
    return;
  }

  const captureBoxLeft =
    Math.min(
      Number(sessionStorage.getItem("captureBoxPositionLeft")),
      event.clientX,
    ) + 1;
  const captureBoxTop =
    Math.min(
      Number(sessionStorage.getItem("captureBoxPositionTop")),
      event.clientY,
    ) + 1;
  const captureBoxWidth =
    Math.abs(
      Number(sessionStorage.getItem("captureBoxPositionLeft")) - event.clientX,
    ) - 1;
  const captureBoxHeight =
    Math.abs(
      Number(sessionStorage.getItem("captureBoxPositionTop")) - event.clientY,
    ) - 1;

  captureTimer = window.setTimeout(() => {
    stopCapture();
    // Give the browser time to repaint the page without the overlay.
    captureTimer = window.setTimeout(() => {
      captureTimer = undefined;
      chrome.runtime
        .sendMessage({
          action: "getCapture",
          captureId: claimedId,
          info: {
            captureBoxLeft,
            captureBoxTop,
            captureBoxWidth,
            captureBoxHeight,
            // Sent so the background can recover the display's device pixel ratio
            // (bitmap.width / windowInnerWidth) when cropping the captured image.
            windowInnerWidth: window.innerWidth,
          },
        })
        .catch(() => {
          // The background listener never sendResponse()s or returns true for
          // getCapture (see background.ts), so a normal round-trip resolves
          // with undefined and never reaches here. This only rejects when the
          // service worker itself is unreachable (e.g. failed to start), which
          // otherwise left the user staring at a capture box that silently did
          // nothing.
          alert(chrome.i18n.getMessage("capture_failed"));
        });
    }, 100);
  }, 100);
  return false;
}
