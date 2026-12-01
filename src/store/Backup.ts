import { defineStore } from "pinia";
import { ref } from "vue";
import { isFirefox } from "../browser";
import { UserSettings, type UserSettingsData } from "../models/settings";

export const useBackupStore = defineStore("backup", () => {
  const driveConnected = ref(false);
  async function init(settings?: Readonly<UserSettingsData>) {
    settings ??= await UserSettings.updateItems();
    driveConnected.value = !isFirefox && settings.driveConnected === true;
  }

  return { driveConnected, init };
});
