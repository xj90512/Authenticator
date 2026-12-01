import { okToInjectContentScript } from "./utils";

export async function autofillTab(tab: chrome.tabs.Tab, code: string) {
  if (!okToInjectContentScript(tab)) {
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillOtpField,
      args: [new URL(tab.url).origin, code],
    });
  } catch {
    // The tab may have closed, navigated, or been restricted by the browser.
  }
}

// executeScript serializes this function, so all its dependencies are local.
export function fillOtpField(origin: string, code: string) {
  if (location.origin !== origin) {
    return;
  }

  const fields = Array.from(document.querySelectorAll("input")).filter(
    (input) =>
      ["text", "number", "tel", "password"].includes(input.type) &&
      input.getClientRects().length > 0 &&
      getComputedStyle(input).visibility === "visible" &&
      (input.checkVisibility?.({ checkOpacity: true }) ?? true),
  );
  const explicit = fields.filter((input) =>
    input
      .getAttribute("autocomplete")
      ?.toLowerCase()
      .split(/\s+/)
      .includes("one-time-code"),
  );
  const focused = fields.find((input) => input === document.activeElement);
  let candidates = explicit;
  if (candidates.length === 0) {
    candidates = fields.filter((input) =>
      /2fa|otp|authenticator|factor|code/i.test(`${input.name} ${input.id}`),
    );
  }
  if (candidates.length === 0) {
    candidates = focused
      ? [focused]
      : fields.filter((input) => input.type !== "password");
  }
  const eligible = candidates.filter(
    (input) =>
      !input.matches(":disabled") &&
      !input.readOnly &&
      !input.closest("[inert]") &&
      (input.maxLength < 0 || input.maxLength >= code.length) &&
      (input.type !== "number" || /^\d+$/.test(code)) &&
      (!input.value || /^(\d{6}|\d{8})$/.test(input.value)),
  );
  const target = eligible.find((input) => input === focused) ?? eligible[0];
  if (!target) {
    return;
  }

  // Use the native setter so controlled frameworks can observe the change.
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(target, code);
  for (const type of ["keydown", "keyup", "keypress"]) {
    target.dispatchEvent(new KeyboardEvent(type));
  }
  for (const type of ["input", "change"]) {
    target.dispatchEvent(new Event(type, { bubbles: true }));
  }
}
