<template>
  <div class="backup-page">
    <div class="page-title">{{ i18n.backup }}</div>

    <div class="backup-warning" v-if="!exportDisabled && !defaultEncryption">
      {{ i18n.export_info }}
    </div>
    <div class="backup-warning" v-if="!exportDisabled && currentlyEncrypted">
      {{ i18n.phrase_incorrect_export }}
    </div>

    <!-- On this device -->
    <div class="backup-section-title">{{ i18n.backup_on_device }}</div>
    <div class="backup-list">
      <template v-if="!exportDisabled">
        <!-- plain backup -->
        <a
          v-if="isDataLinkSupported"
          class="backup-row"
          :download="
            unsupportedAccounts ? 'authenticator.json' : 'authenticator.txt'
          "
          :href="unsupportedAccounts ? exportFile : exportOneLineOtpAuthFile"
        >
          <svg
            class="backup-ico"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3v12"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <path d="M5 21h14"></path>
          </svg>
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.download_backup }}</div>
          </div>
        </a>
        <div
          v-else
          class="backup-row"
          v-on:click="
            unsupportedAccounts
              ? downloadBackUpExportFile()
              : downloadBackUpOneLineOtpAuthFile()
          "
        >
          <svg
            class="backup-ico"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3v12"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <path d="M5 21h14"></path>
          </svg>
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.download_backup }}</div>
          </div>
        </div>

        <!-- encrypted backup -->
        <a
          v-if="!!defaultEncryption && isDataLinkSupported"
          class="backup-row"
          download="authenticator.json"
          :href="exportEncryptedFile"
        >
          <svg
            class="backup-ico"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="4" y="11" width="16" height="10" rx="2.5"></rect>
            <path d="M8 11V8a4 4 0 0 1 8 0v3"></path>
          </svg>
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.download_enc_backup }}</div>
          </div>
        </a>
        <div
          v-else-if="!!defaultEncryption"
          class="backup-row"
          v-on:click="downloadBackUpExportEncryptedFile()"
        >
          <svg
            class="backup-ico"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="4" y="11" width="16" height="10" rx="2.5"></rect>
            <path d="M8 11V8a4 4 0 0 1 8 0v3"></path>
          </svg>
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.download_enc_backup }}</div>
          </div>
        </div>
      </template>

      <!-- import — open in a new tab; the import page is full-width (#1) -->
      <a class="backup-row" href="import.html" target="_blank">
        <svg
          class="backup-ico"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 21V9"></path>
          <polyline points="7 14 12 9 17 14"></polyline>
          <path d="M5 3h14"></path>
        </svg>
        <div class="backup-row-text">
          <div class="backup-row-title">{{ i18n.import_backup }}</div>
        </div>
      </a>
    </div>

    <div v-if="!backupDisabled && isICloudFileBackupSupported">
      <div class="backup-section-title">iCloud Drive</div>
      <div class="backup-warning" v-if="!exportDisabled && !defaultEncryption">
        {{ i18n.backup_requires_password }}
      </div>
      <div class="backup-list">
        <a
          v-if="!exportDisabled && defaultEncryption && !currentlyEncrypted"
          href="#"
          class="backup-row"
          v-on:click.prevent="saveToICloud()"
        >
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.download_enc_backup }}</div>
          </div>
        </a>
        <a class="backup-row" href="import.html?FileImport" target="_blank">
          <div class="backup-row-text">
            <div class="backup-row-title">{{ i18n.import_backup }}</div>
          </div>
        </a>
      </div>
    </div>

    <!-- Google Drive backup -->
    <div v-if="!backupDisabled && isBackupServiceSupported">
      <div class="backup-section-title">{{ i18n.backup_cloud_sync }}</div>
      <div class="backup-warning" v-if="!defaultEncryption">
        {{ i18n.backup_requires_password }}
      </div>
      <div class="backup-list" v-else>
        <div class="backup-row" v-on:click="showDrive()">
          <div class="cloud-chip">
            <IconGoogleDrive />
          </div>
          <div class="backup-row-text">
            <div class="backup-row-title">Google Drive</div>
            <div class="backup-row-sub" :class="{ connected: driveConnected }">
              {{
                driveConnected
                  ? i18n.backup_connected
                  : i18n.backup_not_connected
              }}
            </div>
          </div>
          <svg
            class="backup-chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="9 6 15 12 9 18"></polyline>
          </svg>
        </div>
      </div>
    </div>
  </div>
</template>
<script lang="ts">
import { defineComponent } from "vue";
import IconGoogleDrive from "../../../svg/google-drive.svg";
import { isChrome, isFirefox, isSafari } from "../../browser";
import { saveICloudBackup } from "../../models/backup";
import { OTPAlgorithm, OTPType, OTPUtil } from "../../models/otp";
import { stripBoundHost } from "../../utils";
import { useStyleStore } from "../../store/Style";
import { useCurrentViewStore } from "../../store/CurrentView";
import { useBackupStore } from "../../store/Backup";
import { useMenuStore } from "../../store/Menu";
import { useAccountsStore } from "../../store/Accounts";
import { useNotificationStore } from "../../store/Notification";

export default defineComponent({
  components: { IconGoogleDrive },
  data: function () {
    const exportData = useAccountsStore().exportData;
    const exportEncData = useAccountsStore().exportEncData;
    // NB: the encrypted export never carried a `key` (the Vuex accounts state
    // had no `key` field, so this was always undefined); getBackupFile's key
    // arg is optional, so omit it — behaviour is unchanged.

    return {
      savingICloudBackup: false,
      unsupportedAccounts: hasUnsupportedAccounts(exportData),
      exportFile: getBackupFile(exportData),
      exportEncryptedFile: getBackupFile(exportEncData),
      exportOneLineOtpAuthFile: getOneLineOtpBackupFile(exportData),
    };
  },
  computed: {
    defaultEncryption: function () {
      return useAccountsStore().defaultEncryption;
    },
    exportDisabled: function () {
      return useMenuStore().exportDisabled;
    },
    currentlyEncrypted: function () {
      return useAccountsStore().currentlyEncrypted;
    },
    backupDisabled: function () {
      return useMenuStore().backupDisabled;
    },
    isDataLinkSupported: function () {
      return !isSafari;
    },
    isBackupServiceSupported: function () {
      return !isFirefox && !isSafari;
    },
    isICloudFileBackupSupported: function () {
      return (
        (isChrome || isFirefox) && !navigator.userAgent.includes("Android")
      );
    },
    driveConnected: function () {
      return useBackupStore().driveConnected;
    },
  },
  methods: {
    async saveToICloud() {
      if (this.savingICloudBackup) {
        return;
      }
      this.savingICloudBackup = true;
      try {
        if (
          !(await chrome.permissions.request({ permissions: ["downloads"] }))
        ) {
          return;
        }
        const accounts = useAccountsStore();
        const encryption = accounts.encryption.get(accounts.defaultEncryption);
        if (encryption && !accounts.currentlyEncrypted) {
          await saveICloudBackup(encryption);
        }
      } catch (error) {
        if (!(error instanceof Error && /cancel/i.test(error.message))) {
          useNotificationStore().alert(this.i18n.updateFailure);
        }
      } finally {
        this.savingICloudBackup = false;
      }
    },
    showDrive() {
      useStyleStore().showInfo();
      useCurrentViewStore().changeView("DrivePage");
    },
    downloadBackUpOneLineOtpAuthFile() {
      const exportData = useAccountsStore().exportData;
      const t = getOneLineOtpBackupFile(exportData);
      window.open(t);
    },
    downloadBackUpExportFile() {
      const exportData = useAccountsStore().exportData;
      const t = getBackupFile(exportData);
      window.open(t);
    },
    downloadBackUpExportEncryptedFile() {
      const exportEncData = useAccountsStore().exportEncData;
      // no `key` on the accounts state (was always undefined); omit the
      // optional arg — behaviour is unchanged.
      const t = getBackupFile(exportEncData);
      window.open(t);
    },
  },
});

function hasUnsupportedAccounts(exportData: { [h: string]: RawOTPStorage }) {
  for (const entry of Object.values(exportData)) {
    const type = OTPUtil.readType(entry.type);
    if (type === OTPType.battle || type === OTPType.steam) {
      return true;
    }
  }
  return false;
}

function getBackupFile(
  entryData: { [hash: string]: RawOTPStorage },
  key?: Object,
) {
  if (key) {
    Object.assign(entryData, { key: key });
  }
  let json = JSON.stringify(entryData, null, 2);
  // for windows notepad
  json = json.replace(/\n/g, "\r\n");
  return downloadFileUrlBuilder(json);
}

function getOneLineOtpBackupFile(entryData: { [hash: string]: RawOTPStorage }) {
  const otpAuthLines: string[] = [];
  for (const hash of Object.keys(entryData)) {
    const otpStorage = entryData[hash];
    if (!otpStorage.secret) {
      continue;
    }
    // Work on local copies — entryData is the live Vuex export state; mutating
    // it here corrupted the stored issuer/account (stripped colons, %-encoded)
    // for later JSON backups and double-encoded on a repeat .txt download.
    const safeIssuer = otpStorage.issuer
      ? removeUnsafeData(stripBoundHost(otpStorage.issuer))
      : "";
    // getExport encodes the bound host as "issuer::host"; keep it off the label
    // but put it back on the issuer parameter so the website round-trips. The
    // issuer name itself may contain "::", so only the last "::" is the
    // separator (matches migrateLegacyHost in models/otp.ts).
    const sepIndex = otpStorage.issuer
      ? otpStorage.issuer.lastIndexOf("::")
      : -1;
    const boundHost =
      sepIndex !== -1 ? otpStorage.issuer.slice(sepIndex + 2) : "";
    const issuerParam =
      safeIssuer + (boundHost ? "::" + encodeURIComponent(boundHost) : "");
    const safeAccount = otpStorage.account
      ? removeUnsafeData(otpStorage.account)
      : "";
    const label = safeIssuer ? safeIssuer + ":" + safeAccount : safeAccount;
    const entryType = OTPUtil.readType(otpStorage.type);
    let type = "";
    if (entryType === OTPType.totp || entryType === OTPType.hex) {
      type = "totp";
    } else if (entryType === OTPType.hotp || entryType === OTPType.hhex) {
      type = "hotp";
    } else {
      continue;
    }

    const algorithm = OTPUtil.readAlgorithm(otpStorage.algorithm);
    const otpAuthLine =
      "otpauth://" +
      type +
      "/" +
      label +
      "?secret=" +
      otpStorage.secret +
      (issuerParam ? "&issuer=" + issuerParam : "") +
      (type === "hotp" ? "&counter=" + otpStorage.counter : "") +
      (type === "totp" && otpStorage.period
        ? "&period=" + otpStorage.period
        : "") +
      (otpStorage.digits ? "&digits=" + otpStorage.digits : "") +
      (algorithm !== undefined ? "&algorithm=" + OTPAlgorithm[algorithm] : "");

    otpAuthLines.push(otpAuthLine);
  }

  return downloadFileUrlBuilder(otpAuthLines.join("\r\n"));
}

function downloadFileUrlBuilder(content: string) {
  const blob = new Blob([content], { type: "application/octet-stream" });
  return URL.createObjectURL(blob);
}

function removeUnsafeData(data: string) {
  return encodeURIComponent(data.replace(/:/g, ""));
}
</script>
