<template>
  <section class="import-card">
    <header class="import-header"><h1>iCloud Drive</h1></header>
    <div class="import-panel icloud-file">
      <p v-if="!supported">{{ i18n.icloud_unsupported }}</p>
      <p v-else-if="disabled">{{ i18n.icloud_disabled }}</p>
      <p v-else-if="passwordRequired">{{ i18n.import_requires_password }}</p>
      <p v-else-if="locked">{{ i18n.icloud_locked }}</p>
      <template v-else-if="!loading">
        <template v-if="candidate">
          <p class="icloud-name">{{ candidate.handle.name }}</p>
          <form @submit.prevent="confirmRead">
            <template v-if="!emptyFile">
              <p>{{ i18n.icloud_restore_note }}</p>
              <label class="field-label" for="icloud-passphrase">{{
                i18n.icloud_backup_password
              }}</label>
              <input
                id="icloud-passphrase"
                v-model="passphrase"
                class="pass-input"
                type="password"
                autocomplete="off"
                :disabled="busy"
                required
              />
            </template>
            <p v-else>{{ i18n.icloud_empty_file }}</p>
            <div class="icloud-actions">
              <button type="submit" :disabled="busy">
                {{ emptyFile ? i18n.icloud_use_file : i18n.icloud_restore }}
              </button>
              <button
                type="button"
                class="icloud-secondary"
                :disabled="busy"
                @click="cancelRead"
              >
                {{ i18n.icloud_cancel }}
              </button>
            </div>
          </form>
        </template>
        <template v-else-if="binding">
          <p class="icloud-name">{{ binding.handle.name }}</p>
          <template v-if="permission === 'granted'">
            <p v-if="!canWrite && !exportDisabled">
              {{ i18n.backup_requires_password }}
            </p>
            <div class="icloud-actions">
              <button
                v-if="canWrite"
                type="button"
                :disabled="busy"
                @click="update"
              >
                {{ i18n.icloud_update }}
              </button>
              <button
                type="button"
                :class="{ 'icloud-secondary': canWrite }"
                :disabled="busy"
                @click="startRestore"
              >
                {{ i18n.icloud_restore }}
              </button>
            </div>
          </template>
          <template v-else>
            <p>{{ i18n.icloud_permission_needed }}</p>
            <div class="icloud-actions">
              <button type="button" :disabled="busy" @click="authorize">
                {{ i18n.icloud_authorize }}
              </button>
            </div>
          </template>
          <div class="icloud-actions">
            <button
              type="button"
              class="icloud-secondary"
              :disabled="busy"
              @click="disconnect"
            >
              {{ i18n.icloud_disconnect }}
            </button>
          </div>
        </template>
        <template v-else-if="!loadFailed">
          <p>{{ i18n.icloud_choose_hint }}</p>
          <div class="icloud-actions">
            <button type="button" :disabled="busy" @click="choose">
              {{ i18n.import_choose_file }}
            </button>
          </div>
        </template>
      </template>
      <p v-if="error" role="alert">{{ i18n[error] }}</p>
      <p v-if="notice" role="status">{{ i18n[notice] }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { Encryption } from "../../models/encryption";
import {
  bindICloudBackup,
  disconnectICloudBackup,
  ICloudBackupError,
  updateICloudBackup,
} from "../../models/icloud-backup";
import {
  ICloudFileBinding,
  ICloudFileChangedError,
  ICloudFileHandle,
  isICloudFileSupported,
  loadICloudFileBinding,
  pickICloudFile,
  queryICloudFilePermission,
  readICloudFile,
  requestICloudFilePermission,
} from "../../models/icloud-file";
import { EntryWriteRefusedError, ManagedStorage } from "../../models/storage";

const props = defineProps<{
  i18n: Record<string, string>;
  encryption: Encryption;
  locked: boolean;
  passwordRequired: boolean;
}>();

const supported = isICloudFileSupported();
const disabled = ref(false);
const exportDisabled = ref(false);
const loading = ref(true);
const loadFailed = ref(false);
const busy = ref(false);
const binding = shallowRef<ICloudFileBinding>();
const candidate = shallowRef<ICloudFileBinding>();
const permission = ref<PermissionState>("prompt");
const emptyFile = ref(false);
const passphrase = ref("");
const error = ref("");
const notice = ref("");
const canWrite = computed(
  () => !exportDisabled.value && props.encryption.getEncryptionStatus(),
);

onMounted(async () => {
  try {
    if (supported) {
      [disabled.value, exportDisabled.value] = await Promise.all([
        ManagedStorage.get("disableBackup", false),
        ManagedStorage.get("disableExport", false),
      ]);
      if (!disabled.value) await refreshBinding();
    }
  } catch {
    loadFailed.value = !binding.value;
    error.value = "updateFailure";
  } finally {
    loading.value = false;
  }
});

async function refreshBinding() {
  binding.value = await loadICloudFileBinding();
  permission.value = binding.value
    ? await queryICloudFilePermission(binding.value.handle)
    : "prompt";
}

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await action();
  } catch (cause) {
    if (cause instanceof ICloudFileChangedError) {
      const wasReading = Boolean(candidate.value);
      clearCandidate();
      error.value = wasReading ? "icloud_changed_retry" : "icloud_changed";
    } else if (
      cause instanceof ICloudBackupError ||
      cause instanceof EntryWriteRefusedError
    ) {
      if (cause.messageKey === "icloud_permission_needed")
        permission.value = "prompt";
      if (cause.messageKey === "icloud_binding_changed") {
        clearCandidate();
        await refreshBinding().catch(() => undefined);
      }
      error.value = cause.messageKey;
    } else if (
      cause instanceof DOMException &&
      cause.name === "NotFoundError"
    ) {
      clearCandidate();
      error.value = "icloud_missing_file";
    } else if (
      cause instanceof DOMException &&
      cause.name === "NotAllowedError"
    ) {
      permission.value = "prompt";
      clearCandidate();
      error.value = "icloud_permission_needed";
    } else {
      error.value = "updateFailure";
    }
  } finally {
    busy.value = false;
  }
}

function clearCandidate() {
  candidate.value = undefined;
  emptyFile.value = false;
  passphrase.value = "";
}

function cancelRead() {
  clearCandidate();
  error.value = "";
}

async function prepareRead(handle: ICloudFileHandle) {
  const { contents, fingerprint } = await readICloudFile(handle);
  emptyFile.value = !binding.value && contents.length === 0;
  candidate.value = { handle, fingerprint };
}

function choose() {
  return run(async () => {
    const handle = await pickICloudFile();
    if (handle) await prepareRead(handle);
  });
}

function startRestore() {
  const handle = binding.value?.handle;
  if (handle) return run(() => prepareRead(handle));
}

function confirmRead() {
  const file = candidate.value;
  if (!file) return;
  const enteredPassphrase = passphrase.value;
  passphrase.value = "";
  return run(async () => {
    await bindICloudBackup(
      file,
      Boolean(binding.value),
      props.encryption,
      enteredPassphrase,
    );
    clearCandidate();
    await refreshBinding();
    notice.value = "icloud_ready";
  });
}

function authorize() {
  const handle = binding.value?.handle;
  if (!handle) return;
  return run(async () => {
    permission.value = await requestICloudFilePermission(handle);
    if (permission.value === "granted") notice.value = "icloud_ready";
  });
}

function update() {
  const file = binding.value;
  if (!file) return;
  return run(async () => {
    const updated = await updateICloudBackup(props.encryption, file);
    notice.value = updated ? "icloud_updated" : "";
    if (!updated) error.value = "updateFailure";
  });
}

function disconnect() {
  const file = binding.value;
  if (!file) return;
  return run(async () => {
    await disconnectICloudBackup(file);
    await refreshBinding();
  });
}
</script>
