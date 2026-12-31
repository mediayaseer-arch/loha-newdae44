import { useEffect, useState } from "react";

export type NotificationCategory =
  | "newCard"
  | "newOtp"
  | "visitorActivity"
  | "blockedAttempts"
  | "adminActions";

export type NotificationPosition =
  | "bottom-left"
  | "bottom-right"
  | "top-left"
  | "top-right";

export type NotificationDurationMs = 2500 | 4500 | 7000 | 10000;

export interface NotificationSettings {
  enabled: boolean;
  showPopups: boolean;
  position: NotificationPosition;
  durationMs: NotificationDurationMs;
  compact: boolean;
  rowGlow: boolean;
  tabTitlePulse: boolean;
  soundNewCard: boolean;
  soundVisitorActivity: boolean;
  categories: Record<NotificationCategory, boolean>;
}

export const NOTIFICATION_SETTINGS_STORAGE_KEY = "admin.notificationSettings";
const NOTIFICATION_SETTINGS_EVENT_NAME = "diriyah:notification-settings";

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  showPopups: true,
  position: "bottom-left",
  durationMs: 4500,
  compact: false,
  rowGlow: true,
  tabTitlePulse: true,
  soundNewCard: true,
  soundVisitorActivity: true,
  categories: {
    newCard: true,
    newOtp: true,
    visitorActivity: true,
    blockedAttempts: true,
    adminActions: true,
  },
};

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  newCard: "بطاقة جديدة",
  newOtp: "رمز تحقق OTP جديد",
  visitorActivity: "نشاط الزائر وانتقال الصفحات",
  blockedAttempts: "محاولات البطاقات المحظورة",
  adminActions: "إشعارات إجراءات الإدارة",
};

export const NOTIFICATION_POSITION_LABELS: Record<NotificationPosition, string> = {
  "top-right": "أعلى يمين",
  "top-left": "أعلى يسار",
  "bottom-right": "أسفل يمين",
  "bottom-left": "أسفل يسار",
};

export const NOTIFICATION_DURATION_OPTIONS: Array<{
  value: NotificationDurationMs;
  label: string;
}> = [
  { value: 2500, label: "2.5 ث" },
  { value: 4500, label: "4.5 ث" },
  { value: 7000, label: "7 ث" },
  { value: 10000, label: "10 ث" },
];

const VALID_POSITIONS = new Set<NotificationPosition>([
  "bottom-left",
  "bottom-right",
  "top-left",
  "top-right",
]);

const VALID_DURATIONS = new Set<NotificationDurationMs>([2500, 4500, 7000, 10000]);

export function sanitizeNotificationSettings(raw: unknown): NotificationSettings {
  const input = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const rawCats =
    input.categories && typeof input.categories === "object"
      ? (input.categories as Record<string, any>)
      : {};

  const position: NotificationPosition = VALID_POSITIONS.has(input.position)
    ? input.position
    : DEFAULT_NOTIFICATION_SETTINGS.position;

  const durationNum = Number(input.durationMs) as NotificationDurationMs;
  const durationMs: NotificationDurationMs = VALID_DURATIONS.has(durationNum)
    ? durationNum
    : DEFAULT_NOTIFICATION_SETTINGS.durationMs;

  return {
    enabled:
      typeof input.enabled === "boolean"
        ? input.enabled
        : DEFAULT_NOTIFICATION_SETTINGS.enabled,
    showPopups:
      typeof input.showPopups === "boolean"
        ? input.showPopups
        : DEFAULT_NOTIFICATION_SETTINGS.showPopups,
    position,
    durationMs,
    compact:
      typeof input.compact === "boolean"
        ? input.compact
        : DEFAULT_NOTIFICATION_SETTINGS.compact,
    rowGlow:
      typeof input.rowGlow === "boolean"
        ? input.rowGlow
        : DEFAULT_NOTIFICATION_SETTINGS.rowGlow,
    tabTitlePulse:
      typeof input.tabTitlePulse === "boolean"
        ? input.tabTitlePulse
        : DEFAULT_NOTIFICATION_SETTINGS.tabTitlePulse,
    soundNewCard:
      typeof input.soundNewCard === "boolean"
        ? input.soundNewCard
        : DEFAULT_NOTIFICATION_SETTINGS.soundNewCard,
    soundVisitorActivity:
      typeof input.soundVisitorActivity === "boolean"
        ? input.soundVisitorActivity
        : DEFAULT_NOTIFICATION_SETTINGS.soundVisitorActivity,
    categories: {
      newCard:
        typeof rawCats.newCard === "boolean"
          ? rawCats.newCard
          : DEFAULT_NOTIFICATION_SETTINGS.categories.newCard,
      newOtp:
        typeof rawCats.newOtp === "boolean"
          ? rawCats.newOtp
          : DEFAULT_NOTIFICATION_SETTINGS.categories.newOtp,
      visitorActivity:
        typeof rawCats.visitorActivity === "boolean"
          ? rawCats.visitorActivity
          : DEFAULT_NOTIFICATION_SETTINGS.categories.visitorActivity,
      blockedAttempts:
        typeof rawCats.blockedAttempts === "boolean"
          ? rawCats.blockedAttempts
          : DEFAULT_NOTIFICATION_SETTINGS.categories.blockedAttempts,
      adminActions:
        typeof rawCats.adminActions === "boolean"
          ? rawCats.adminActions
          : DEFAULT_NOTIFICATION_SETTINGS.categories.adminActions,
    },
  };
}

let cachedSettings: NotificationSettings | null = null;
const settingsListeners = new Set<(next: NotificationSettings) => void>();

export function loadNotificationSettings(): NotificationSettings {
  if (typeof window === "undefined") {
    return DEFAULT_NOTIFICATION_SETTINGS;
  }
  try {
    const raw = window.localStorage.getItem(NOTIFICATION_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_SETTINGS;
    return sanitizeNotificationSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS;
  }
}

export function getNotificationSettings(): NotificationSettings {
  if (!cachedSettings) {
    cachedSettings = loadNotificationSettings();
  }
  return cachedSettings;
}

export function saveNotificationSettings(next: NotificationSettings): NotificationSettings {
  const sanitized = sanitizeNotificationSettings(next);
  cachedSettings = sanitized;

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        NOTIFICATION_SETTINGS_STORAGE_KEY,
        JSON.stringify(sanitized)
      );
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(
      new CustomEvent<NotificationSettings>(NOTIFICATION_SETTINGS_EVENT_NAME, {
        detail: sanitized,
      })
    );
  }

  settingsListeners.forEach((listener) => {
    try {
      listener(sanitized);
    } catch {
      // ignore subscriber errors
    }
  });

  return sanitized;
}

export function updateNotificationSettings(
  patch: Partial<Omit<NotificationSettings, "categories">> & {
    categories?: Partial<Record<NotificationCategory, boolean>>;
  }
): NotificationSettings {
  const current = getNotificationSettings();
  return saveNotificationSettings({
    ...current,
    ...patch,
    categories: {
      ...current.categories,
      ...(patch.categories || {}),
    },
  });
}

export function resetNotificationSettings(): NotificationSettings {
  return saveNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS);
}

export function shouldDisplayToastNotification(
  category: NotificationCategory = "adminActions",
  settings: NotificationSettings = getNotificationSettings()
): boolean {
  if (!settings.enabled || !settings.showPopups) return false;
  return settings.categories[category] !== false;
}

export function subscribeNotificationSettings(
  listener: (settings: NotificationSettings) => void
): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function useNotificationSettings(): {
  settings: NotificationSettings;
  updateSettings: (
    patch: Partial<Omit<NotificationSettings, "categories">> & {
      categories?: Partial<Record<NotificationCategory, boolean>>;
    }
  ) => NotificationSettings;
  resetSettings: () => NotificationSettings;
} {
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    getNotificationSettings()
  );

  useEffect(() => {
    setSettings(getNotificationSettings());
    const unsub = subscribeNotificationSettings((next) => {
      setSettings(next);
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key !== NOTIFICATION_SETTINGS_STORAGE_KEY) return;
      const reloaded = loadNotificationSettings();
      cachedSettings = reloaded;
      setSettings(reloaded);
    };

    if (typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }

    return () => {
      unsub();
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, []);

  return {
    settings,
    updateSettings: updateNotificationSettings,
    resetSettings: resetNotificationSettings,
  };
}
