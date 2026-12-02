import { createApp } from "vue";
import ImportView from "./components/Import.vue";
import CommonComponents from "./components/common/index";
import { loadI18nMessages } from "./store/i18n";

import { Encryption } from "./models/encryption";
import { EntryStorage } from "./models/storage";
import { getOTPAuthPerLineFromOPTAuthMigration } from "./models/migration";
import { reloadOnLock } from "./lock-watch";

async function init() {
  reloadOnLock({ watchKeyChanges: location.search === "?ICloudFile" });
  try {
    const app = createApp(ImportView);
    // i18n
    app.config.globalProperties.i18n = await loadI18nMessages();

    // Load common components globally
    for (const component of CommonComponents) {
      app.component(component.name, component.component);
    }

    // Load entries to global
    const cachedSecrets = await getCachedSecrets();
    const encryption = new Encryption(
      cachedSecrets.cachedPassphrase as string,
      cachedSecrets.cachedKeyId as string,
    );
    const entries = await EntryStorage.get();

    if (encryption.getEncryptionStatus()) {
      for (const entry of entries) {
        await entry.applyEncryption(encryption);
      }
    }

    app.config.globalProperties.$entries = entries;
    app.config.globalProperties.$encryption = encryption;
    app.config.globalProperties.$passwordRequired =
      await EntryStorage.isPasswordRequiredByPolicy();
    // A master password exists but this page has no cached key; importing
    // now would store the secrets as plaintext.
    app.config.globalProperties.$locked =
      await EntryStorage.requiresUnlock(encryption);

    const instance = app.mount("#import-app");

    // Set title
    try {
      document.title = instance.i18n.extName;
    } catch (e) {
      console.error(e);
    }
  } catch (e) {
    console.error("Import page init failed:", e);
  }
}

init();

async function getCachedSecrets() {
  const { cachedPassphrase, cachedKeyId } = await chrome.storage.session.get();

  return { cachedPassphrase, cachedKeyId };
}

export async function getEntryDataFromOTPAuthPerLine(importCode: string) {
  const lines = importCode.split("\n");
  const exportData: { [hash: string]: RawOTPStorage } = {};
  let failedCount = 0;
  let succeededCount = 0;
  for (let item of lines) {
    item = item.trim();
    if (item.startsWith("otpauth-migration:")) {
      let migrationData: string[] = [];
      try {
        migrationData = getOTPAuthPerLineFromOPTAuthMigration(item);
      } catch (error) {
        // one malformed migration payload must not abort the whole batch
        console.warn("Failed to parse migration payload", error);
      }
      for (const line of migrationData) {
        lines.push(line);
      }
      continue;
    }
    if (!item.startsWith("otpauth:")) {
      continue;
    }

    // "otpauth://" is not a special scheme in the WHATWG URL Standard, so
    // browsers are NOT required to (and in practice don't consistently)
    // parse the "//type/label" part into url.host/url.pathname — Chrome 126
    // leaves url.host empty and dumps everything into pathname, while Node's
    // URL parses host as "type". Only the "?query" part is parsed reliably
    // everywhere, so the type/label split stays manual and only parameter
    // parsing below is upgraded to URLSearchParams.
    const afterScheme = item.split("otpauth://")[1];
    if (!afterScheme) {
      // malformed URI (e.g. missing "//") must not abort the batch
      failedCount++;
      continue;
    }
    let type = afterScheme.substr(0, 4).toLowerCase();
    const rest = afterScheme.substr(5);
    let label = rest.split("?")[0];
    const parameterPart = rest.split("?")[1];
    if (!parameterPart) {
      failedCount++;
      continue;
    } else {
      const params = new URLSearchParams(parameterPart);
      let secret = "";
      let account: string | undefined;
      let issuer: string | undefined;
      let algorithm: string | undefined;
      let period: number | undefined;
      let digits: number | undefined;

      try {
        label = decodeURIComponent(label);
      } catch (error) {
        console.error(error);
      }
      if (label.indexOf(":") !== -1) {
        issuer = label.split(":")[0];
        account = label.split(":")[1];
      } else {
        account = label;
      }

      // secret must be read as the raw parameter value: URLSearchParams
      // already decodes "+" as a space for every field, which matches the
      // old manual issuer handling but NOT the old secret handling (the old
      // code never unescaped "+" in secret). Base32/hex secrets never
      // contain "+", so this only matters for malformed input, which falls
      // through to the format check below and is rejected the same way.
      secret = params.get("secret") || "";
      if (params.has("issuer")) {
        // URLSearchParams already decodes "+" as a space, matching the old
        // manual decodeURIComponent + replace(/\+/g, " ") behavior.
        issuer = params.get("issuer") || "";
      }
      /* counter is intentionally not parsed here, matching prior behavior */
      if (params.has("period")) {
        period = Number(params.get("period"));
        // accept any positive integer period; the old "> 60" / "60 % period"
        // checks silently dropped valid periods (45, 60, 90, 120...) so those
        // OTPs fell back to 30s and produced wrong codes (#1271, #1508)
        period = !Number.isInteger(period) || period < 1 ? undefined : period;
      }
      if (params.has("digits")) {
        digits = Number(params.get("digits"));
        digits = isNaN(digits) ? 6 : digits;
      }
      if (params.has("algorithm")) {
        algorithm = params.get("algorithm") || undefined;
      }

      if (!secret) {
        failedCount++;
        continue;
      } else if (
        !/^[0-9a-f]+$/i.test(secret) &&
        !/^[2-7a-z]+=*$/i.test(secret)
      ) {
        failedCount++;
        continue;
      } else {
        const hash = crypto.randomUUID();
        if (
          !/^[2-7a-z]+=*$/i.test(secret) &&
          /^[0-9a-f]+$/i.test(secret) &&
          type === "totp"
        ) {
          type = "hex";
        } else if (
          !/^[2-7a-z]+=*$/i.test(secret) &&
          /^[0-9a-f]+$/i.test(secret) &&
          type === "hotp"
        ) {
          type = "hhex";
        }

        exportData[hash] = {
          account,
          hash,
          issuer,
          secret,
          type,
          encrypted: false,
          index: 0,
          counter: 0,
          pinned: false,
        };
        if (period) {
          exportData[hash].period = period;
        }
        if (digits) {
          exportData[hash].digits = digits;
        }
        if (algorithm) {
          exportData[hash].algorithm = algorithm;
        }

        succeededCount++;
      }
    }
  }

  return { exportData, failedCount, succeededCount };
}
