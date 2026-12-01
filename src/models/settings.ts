export enum StorageLocation {
  Sync = "sync",
  Local = "local",
}

export interface UserSettingsData {
  // local settings
  driveConnected?: boolean;
  driveFolder?: string;
  firefoxDriveCredentials?: string;
  lastRemindingBackupTime?: number;
  offset?: number;
  storageLocation?: StorageLocation;

  // syncable settings
  advisorIgnoreList?: string[];
  autofill?: boolean;
  autolock?: number;
  enableContextMenu?: boolean;
  encodedPhrase?: string;
  onboardingComplete?: boolean;
  smartFilter?: boolean;
  theme?: string;
  zoom?: number;
}

// Maybe we can have a better way to define this
const LocalUserSettingsDataKeys = [
  "driveConnected",
  "driveFolder",
  "firefoxDriveCredentials",
  "lastRemindingBackupTime",
  "offset",
  "storageLocation",
];

// Old provider credentials must never be copied into browser sync.
function isRetiredBackupSetting(key: string) {
  return /^(dropbox|oneDrive)|^firefoxDriveGrant$|^drive(?:Token|RefreshToken|Encrypted|Revoked)$/i.test(
    key,
  );
}

export class UserSettings {
  static items: UserSettingsData = {};

  static async updateItems() {
    UserSettings.items = await UserSettings.getAllItems();
    return UserSettings.items;
  }

  static async convertFromLocalStorage(
    data: Storage,
    location: StorageLocation,
  ) {
    const settings: UserSettingsData = {};

    for (const key in data) {
      if (isRetiredBackupSetting(key)) {
        continue;
      }
      if (isBooleanOption(key)) {
        settings[key] = data[key] === "true";
      } else if (isNumberOption(key)) {
        settings[key] = Number(data[key]);
      } else if (isJSONOption(key)) {
        settings[key] = JSON.parse(data[key]);
      } else {
        settings[key as keyof UserSettingsData] = data[key];
      }
    }

    settings.storageLocation = location;
    UserSettings.items = settings;
    await UserSettings.commitItems();
  }

  static async commitItems() {
    const storageLocation =
      UserSettings.items.storageLocation || StorageLocation.Local;

    if (storageLocation === StorageLocation.Local) {
      await chrome.storage[storageLocation].set({
        // JSON.parse(JSON.stringify()) strips functions (e.g. getItem, setItem, ...) which may have been added to the object.
        // Without this, a crash may occur as chrome.storage throws an error when trying to serialize a function.
        UserSettings: JSON.parse(JSON.stringify(UserSettings.items)),
      });
    } else {
      const { syncableSettings, localSettings } = UserSettings.splitSettings(
        UserSettings.items,
      );

      await Promise.all([
        chrome.storage[StorageLocation.Local].set({
          UserSettings: JSON.parse(JSON.stringify(localSettings)),
        }),
        chrome.storage[StorageLocation.Sync].set({
          UserSettings: JSON.parse(JSON.stringify(syncableSettings)),
        }),
      ]);
    }

    await UserSettings.updateItems();
  }

  static async removeItem(key: keyof UserSettingsData) {
    // commitItems rewrites both areas from UserSettings.items in sync mode, so
    // it needs the merged settings (including storageLocation); a single
    // area's blob would wipe or misplace the other half.
    await UserSettings.updateItems();
    delete UserSettings.items[key];
    await UserSettings.commitItems();
  }

  private static async getStorageData(location: StorageLocation) {
    const storageData: UserSettingsData =
      (await chrome.storage[location].get("UserSettings"))?.UserSettings || {};

    for (const key of Object.keys(storageData)) {
      if (
        isRetiredBackupSetting(key) ||
        (location === StorageLocation.Sync && key === "driveFolder")
      ) {
        delete storageData[key as keyof UserSettingsData];
      }
    }
    return storageData;
  }

  private static splitSettings(storageData: UserSettingsData) {
    const syncableSettings: UserSettingsData = Object.assign({}, storageData);
    const localSettings: UserSettingsData = Object.assign({}, storageData);

    let key: keyof UserSettingsData;
    for (key in storageData) {
      if (LocalUserSettingsDataKeys.includes(key)) {
        delete syncableSettings[key];
      } else {
        delete localSettings[key];
      }
    }

    return {
      syncableSettings,
      localSettings,
    };
  }

  private static async getAllItems() {
    const localSettings = await UserSettings.getStorageData(
      StorageLocation.Local,
    );
    const storageLocation =
      localSettings.storageLocation || StorageLocation.Local;

    if (storageLocation === StorageLocation.Local) {
      return localSettings;
    }

    const syncableSettings = await UserSettings.getStorageData(
      StorageLocation.Sync,
    );
    return { ...syncableSettings, ...localSettings };
  }
}

type BooleanOption =
  "autofill" | "enableContextMenu" | "onboardingComplete" | "smartFilter";

type NumberOption = "autolock" | "lastRemindingBackupTime" | "offset" | "zoom";

type JSONOption = "advisorIgnoreList";

function isBooleanOption(key: string): key is BooleanOption {
  return [
    "autofill",
    "enableContextMenu",
    "onboardingComplete",
    "smartFilter",
  ].includes(key);
}

function isNumberOption(key: string): key is NumberOption {
  return ["autolock", "lastRemindingBackupTime", "offset", "zoom"].includes(
    key,
  );
}

function isJSONOption(key: string): key is JSONOption {
  return ["advisorIgnoreList"].includes(key);
}
