import { defineStore } from "pinia";
import { ref } from "vue";
import { UserSettings, type UserSettingsData } from "../models/settings";
import { ManagedStorage } from "../models/storage";

// Map any stored theme (incl. the retired normal/simple/flat) to a current one.
function normalizeTheme(value?: string): string {
  switch (value) {
    case "dark":
    case "auto":
    case "accessibility":
    case "compact":
    case "light":
      return value;
    default:
      return "light";
  }
}

function resize(zoom: number) {
  if (zoom !== 100) {
    document.body.style.marginBottom = 580 * (zoom / 100 - 1) + "px";
    document.body.style.marginRight = 360 * (zoom / 100 - 1) + "px";
    document.body.style.transform = "scale(" + zoom / 100 + ")";
  }
}

export const useMenuStore = defineStore("menu", () => {
  const version = ref(chrome.runtime.getManifest()?.version || "0.0.0");
  const zoom = ref(100);
  const useAutofill = ref(false);
  const smartFilter = ref(true);
  const enableContextMenu = ref(false);
  const theme = ref("light");
  const onboardingComplete = ref(false);
  const autolock = ref(30);
  const backupDisabled = ref(false);
  const exportDisabled = ref(false);
  const enforcePassword = ref(false);
  const enforceAutolock = ref<number | false>(false);
  const storageArea = ref<"sync" | "local" | undefined>(undefined);
  const passwordPolicy = ref<string | undefined>(undefined);
  const passwordPolicyHint = ref<string | undefined>(undefined);
  let latestInit = 0;

  // Populates state from UserSettings/ManagedStorage; the caller must await
  // this before the popup mounts so components never observe the pre-init
  // defaults above.
  async function init(settings?: Readonly<UserSettingsData>) {
    const request = ++latestInit;
    const [items] = await Promise.all([
      settings ?? UserSettings.updateItems(),
      ManagedStorage.getAll((policy) => {
        if (request !== latestInit) return;
        backupDisabled.value = policy.disableBackup || false;
        exportDisabled.value = policy.disableExport || false;
        enforcePassword.value = policy.enforcePassword || false;
        enforceAutolock.value = policy.enforceAutolock || false;
        storageArea.value = policy.storageArea || undefined;
        passwordPolicy.value = policy.passwordPolicy || undefined;
        passwordPolicyHint.value = policy.passwordPolicyHint || undefined;
      }),
    ]);
    if (request !== latestInit) return;
    zoom.value = Number(items.zoom) || 100;
    useAutofill.value = items.autofill === true;
    smartFilter.value = items.smartFilter !== false;
    enableContextMenu.value = items.enableContextMenu === true;
    theme.value = normalizeTheme(items.theme);
    onboardingComplete.value = items.onboardingComplete === true;
    autolock.value = Number(items.autolock ?? 30);
    resize(zoom.value);
  }

  function setZoom(newZoom: number) {
    zoom.value = newZoom;
    UserSettings.items.zoom = newZoom;
    UserSettings.commitItems();
    resize(newZoom);
  }

  function setAutofill(value: boolean) {
    useAutofill.value = value;
    UserSettings.items.autofill = value;
    UserSettings.commitItems();
  }

  function setSmartFilter(value: boolean) {
    smartFilter.value = value;
    UserSettings.items.smartFilter = value;
    UserSettings.commitItems();
  }

  // Returns the write so callers can wait for it before the background reads
  // the setting back from storage.
  function setEnableContextMenu(value: boolean) {
    enableContextMenu.value = value;
    UserSettings.items.enableContextMenu = value;
    return UserSettings.commitItems();
  }

  function setTheme(value: string) {
    theme.value = value;
    UserSettings.items.theme = value;
    UserSettings.commitItems();
  }

  function setOnboardingComplete(value: boolean) {
    onboardingComplete.value = value;
    UserSettings.items.onboardingComplete = value;
    UserSettings.commitItems();
  }

  async function setAutolock(value: number) {
    if (!Number.isFinite(value) || value < 0) {
      return false;
    }
    autolock.value = value;
    UserSettings.items.autolock = value;
    await UserSettings.commitItems();
    return (
      (await chrome.runtime.sendMessage({ action: "resetAutolock" })) === true
    );
  }

  return {
    version,
    zoom,
    useAutofill,
    smartFilter,
    enableContextMenu,
    theme,
    onboardingComplete,
    autolock,
    backupDisabled,
    exportDisabled,
    enforcePassword,
    enforceAutolock,
    storageArea,
    passwordPolicy,
    passwordPolicyHint,
    init,
    setZoom,
    setAutofill,
    setSmartFilter,
    setEnableContextMenu,
    setTheme,
    setOnboardingComplete,
    setAutolock,
  };
});
