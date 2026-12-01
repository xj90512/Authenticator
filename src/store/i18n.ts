export async function loadI18nMessages() {
  // Prefer the browser locale, with the packaged English text as a fallback
  // if the browser has not picked up a message after an extension reload.
  const response = await fetch(
    chrome.runtime.getURL("/_locales/en/messages.json"),
  );
  const i18nMessage: I18nMessage = await response.json();
  const i18nData: { [key: string]: string } = {};
  for (const [key, entry] of Object.entries(i18nMessage)) {
    i18nData[key] = chrome.i18n.getMessage(key) || entry.message;
  }
  return i18nData;
}
