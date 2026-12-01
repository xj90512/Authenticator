import { defineStore } from "pinia";
import { ref } from "vue";
import { EntryStorage } from "../models/storage";
import { InsightLevel, AdvisorInsight } from "../models/advisor";
import {
  StorageLocation,
  UserSettings,
  type UserSettingsData,
} from "../models/settings";

interface InsightRule extends AdvisorInsightInterface {
  applies(settings: Readonly<UserSettingsData>, hasKey: boolean): boolean;
}
const insightsData: InsightRule[] = [
  {
    id: "passwordNotSet",
    level: InsightLevel.danger,
    description: chrome.i18n.getMessage("advisor_insight_password_not_set"),
    applies: (_, hasKey) => !hasKey,
  },
  {
    id: "autoLockNotSet",
    level: InsightLevel.warning,
    description: chrome.i18n.getMessage("advisor_insight_auto_lock_not_set"),
    // An unset autolock falls back to 30 minutes; only an explicit 0 warns.
    applies: (settings, hasKey) => hasKey && Number(settings.autolock) === 0,
  },
  {
    id: "browserSyncNotEnabled",
    level: InsightLevel.info,
    description: chrome.i18n.getMessage(
      "advisor_insight_browser_sync_not_enabled",
    ),
    applies: (settings) => settings.storageLocation !== StorageLocation.Sync,
  },
  {
    id: "autoFillNotEnabled",
    level: InsightLevel.info,
    description: chrome.i18n.getMessage(
      "advisor_insight_auto_fill_not_enabled",
    ),
    applies: (settings) => settings.autofill !== true,
  },
  {
    id: "smartFilterNotEnabled",
    level: InsightLevel.info,
    description: chrome.i18n.getMessage(
      "advisor_insight_smart_filter_not_enabled",
    ),
    applies: (settings) => settings.smartFilter === false,
  },
];

// advisorIgnoreList may be stored as a JSON string (legacy) or an array;
// normalise to an array.
// The value can arrive through browser sync, so a malformed one must not
// throw: popup init awaits the advisor store.
function parseIgnoreList(raw: unknown): string[] {
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : [];
}

export const useAdvisorStore = defineStore("advisor", () => {
  const insights = ref<AdvisorInsight[]>([]);
  const ignoreList = ref<string[]>([]);

  // Populates state from UserSettings; the caller must await this before the
  // popup mounts so components never observe the pre-init defaults above.
  async function updateInsight(
    settings?: Readonly<UserSettingsData>,
    hasKey?: boolean,
  ) {
    let items = settings ?? (await UserSettings.updateItems());
    const ignored = parseIgnoreList(items.advisorIgnoreList);
    if (hasKey === undefined) {
      const needsKey =
        !ignored.includes("passwordNotSet") ||
        !ignored.includes("autoLockNotSet");
      hasKey = false;
      if (needsKey) {
        hasKey = await EntryStorage.hasEncryptionKey();
        // Looking up keys can select a storage area on the first run.
        items = settings ?? UserSettings.items;
      }
    }
    ignoreList.value = ignored;
    insights.value = insightsData
      .filter(
        (rule) => !ignored.includes(rule.id) && rule.applies(items, hasKey),
      )
      .map((rule) => new AdvisorInsight(rule));
  }

  async function dismissInsight(insightId: string) {
    ignoreList.value.push(insightId);
    UserSettings.items.advisorIgnoreList = ignoreList.value;
    await UserSettings.commitItems();

    await updateInsight(UserSettings.items);
  }

  async function clearIgnoreList() {
    ignoreList.value = [];
    UserSettings.items.advisorIgnoreList = undefined;
    await UserSettings.commitItems();

    await updateInsight(UserSettings.items);
  }

  return {
    insights,
    ignoreList,
    init: updateInsight,
    dismissInsight,
    clearIgnoreList,
    updateInsight,
  };
});
