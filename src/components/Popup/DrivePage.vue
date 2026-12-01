<template>
  <div class="cloud-page">
    <div class="cloud-head">
      <div class="cloud-brand">
        <svg viewBox="0 0 24 24" fill="#fff">
          <path
            d="M6 2l6 4-6 4-6-4zM18 2l6 4-6 4-6-4zM0 14l6-4 6 4-6 4zM12 18l6-4 6 4-6 4-6-4z"
          ></path>
        </svg>
      </div>
      <div class="cloud-title">Google Drive</div>
    </div>

    <!-- Connected -->
    <template v-if="backupToken">
      <div class="cloud-account">
        <div class="cloud-avatar">G</div>
        <div class="cloud-account-text">
          <div class="cloud-email">Google Drive</div>
          <div class="cloud-status">
            <span class="cloud-dot"></span>{{ i18n.backup_connected }}
          </div>
        </div>
      </div>

      <div class="cloud-field">{{ i18n.encrypted }}: {{ i18n.yes }}</div>
      <div class="cloud-actions">
        <button
          class="cloud-primary"
          v-on:click="backupUpload()"
          :disabled="uploading"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3v12"></path>
            <polyline points="7 8 12 3 17 8"></polyline>
            <path d="M5 21h14"></path>
          </svg>
          {{ i18n.drive_backup_now }}
        </button>
        <button class="cloud-logout" v-on:click="backupLogout()">
          {{ i18n.log_out }}
        </button>
      </div>
    </template>

    <!-- Not connected -->
    <template v-else>
      <div class="cloud-connect">
        <div v-if="!configured" class="cloud-warning">
          {{ i18n.drive_oauth_unconfigured }}
        </div>
        <div class="cloud-brand-lg">
          <svg viewBox="0 0 24 24" fill="#fff">
            <path
              d="M6 2l6 4-6 4-6-4zM18 2l6 4-6 4-6-4zM0 14l6-4 6 4-6 4zM12 18l6-4 6 4-6 4-6-4z"
            ></path>
          </svg>
        </div>
        <div v-show="connecting" class="cloud-connecting">
          <span class="cloud-spinner"></span>{{ i18n.loading }}
        </div>
        <button
          v-if="configured && !connecting"
          class="cloud-primary"
          v-on:click="getBackupToken()"
        >
          {{ i18n.sign_in }}
        </button>
      </div>
    </template>
  </div>
</template>
<script lang="ts">
import { defineComponent } from "vue";
import {
  disconnectDrive,
  Drive,
  driveConfigured,
  DRIVE_ORIGIN,
  DRIVE_REVOKE_ORIGIN,
} from "../../models/backup";
import { Encryption } from "../../models/encryption";
import { useBackupStore } from "../../store/Backup";
import { useNotificationStore } from "../../store/Notification";
import { useAccountsStore } from "../../store/Accounts";

export default defineComponent({
  data: () => ({ connecting: false, configured: false, uploading: false }),
  computed: {
    backupToken: () => useBackupStore().driveConnected,
  },
  methods: {
    async getBackupToken() {
      this.connecting = true;
      try {
        if (
          !(await chrome.permissions.request({
            origins: [DRIVE_ORIGIN, DRIVE_REVOKE_ORIGIN],
          }))
        ) {
          this.connecting = false;
          return;
        }
        await chrome.runtime.sendMessage({ action: "connectDrive" });
      } catch {
        this.connecting = false;
        useNotificationStore().alert(this.i18n.updateFailure);
      }
    },
    async backupLogout() {
      try {
        await disconnectDrive();
      } finally {
        await useBackupStore().init();
      }
    },
    async backupUpload() {
      this.uploading = true;
      const accounts = useAccountsStore();
      const encryption = accounts.encryption.get(accounts.defaultEncryption) as
        Encryption | undefined;
      try {
        const result = await new Drive().upload(encryption);
        useNotificationStore().alert(
          result ? this.i18n.updateSuccess : this.i18n.updateFailure,
        );
      } catch {
        useNotificationStore().alert(this.i18n.updateFailure);
      } finally {
        this.uploading = false;
      }
    },
    async onAuthDone(message: { action?: string; connected?: boolean }) {
      if (message.action !== "driveAuthDone") {
        return;
      }
      this.connecting = false;
      await useBackupStore().init();
      if (!message.connected) {
        useNotificationStore().alert(this.i18n.updateFailure);
      }
    },
  },
  async mounted() {
    chrome.runtime.onMessage.addListener(this.onAuthDone);
    this.configured = await driveConfigured();
  },
  beforeUnmount() {
    chrome.runtime.onMessage.removeListener(this.onAuthDone);
  },
});
</script>
