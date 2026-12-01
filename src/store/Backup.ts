import { defineStore } from "pinia";
import { ref } from "vue";
import { isFirefox } from "../browser";
import { UserSettings } from "../models/settings";

export const useBackupStore = defineStore("backup", () => {
  const driveConnected = ref(false);
  async function init() {
    await UserSettings.updateItems();
    driveConnected.value =
      !isFirefox && UserSettings.items.driveConnected === true;
  }

  return { driveConnected, init };
});
