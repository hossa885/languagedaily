import { Capacitor, type PermissionState } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export type NotificationSlot = 'morning' | 'evening';

export interface NotificationPrefs {
  enabled: boolean;
  morningTime: string; // HH:MM
  eveningTime: string; // HH:MM
  deliveredSlots: string[]; // YYYY-MM-DD:morning | YYYY-MM-DD:evening
}

export interface InAppNotification {
  slotKey: string;
  slot: NotificationSlot;
  title: string;
  body: string;
  arrivedAt: number;
}

const PREFS_KEY = 'linguadaily_notifications_v1';
const MAX_DELIVERED_SLOTS = 60;

// Stable ids so rescheduling replaces the previous native alarms instead of duplicating them.
const NATIVE_MORNING_ID = 91001;
const NATIVE_EVENING_ID = 91002;
const NATIVE_TEST_ID = 91003;

const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  morningTime: '08:00',
  eveningTime: '19:00',
  deliveredSlots: [],
};

function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function loadNotificationPrefs(): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      enabled: parsed.enabled !== false,
      morningTime: isValidTime(parsed.morningTime) ? parsed.morningTime : DEFAULT_PREFS.morningTime,
      eveningTime: isValidTime(parsed.eveningTime) ? parsed.eveningTime : DEFAULT_PREFS.eveningTime,
      deliveredSlots: Array.isArray(parsed.deliveredSlots)
        ? parsed.deliveredSlots.filter((s): s is string => typeof s === 'string').slice(-MAX_DELIVERED_SLOTS)
        : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        ...prefs,
        deliveredSlots: prefs.deliveredSlots.slice(-MAX_DELIVERED_SLOTS),
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function localDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function minutesOfDay(timeHHMM: string): number {
  const [h, m] = timeHHMM.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function getDueSlot(
  prefs: NotificationPrefs,
  now = new Date(),
): { slot: NotificationSlot; slotKey: string } | null {
  if (!prefs.enabled) return null;

  const today = localDateIso(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const morningMin = minutesOfDay(prefs.morningTime);
  const eveningMin = minutesOfDay(prefs.eveningTime);

  const eveningKey = `${today}:evening`;
  const morningKey = `${today}:morning`;

  if (nowMinutes >= eveningMin) {
    if (prefs.deliveredSlots.includes(eveningKey)) return null;
    return { slot: 'evening', slotKey: eveningKey };
  }
  if (nowMinutes >= morningMin && !prefs.deliveredSlots.includes(morningKey)) {
    return { slot: 'morning', slotKey: morningKey };
  }
  return null;
}

export function buildNotificationPayload(
  slot: NotificationSlot,
  slotKey: string,
): InAppNotification {
  if (slot === 'morning') {
    return {
      slotKey,
      slot,
      title: '🌅 Guten Morgen — Neues Wort & Idiom!',
      body: 'Dein morgendliches neues Wort und deine Redewendung des Tages sind jetzt bereit. Jetzt lernen!',
      arrivedAt: Date.now(),
    };
  }
  return {
    slotKey,
    slot,
    title: '🌙 Guten Abend — Neues Wort & Idiom Update!',
    body: 'Dein abendliches Update für dein neues Wort und deine Redewendung ist da. Jetzt wiederholen!',
    arrivedAt: Date.now(),
  };
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

function parseTime(timeHHMM: string): { hour: number; minute: number } {
  const [h, m] = timeHHMM.split(':').map(Number);
  return { hour: h || 0, minute: m || 0 };
}

function mapNativePermission(state: PermissionState): NotificationPermission | 'unsupported' {
  if (state === 'granted') return 'granted';
  if (state === 'denied') return 'denied';
  return 'default';
}

export function browserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function checkNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (isNativeApp()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      return mapNativePermission(status.display);
    } catch {
      return 'unsupported';
    }
  }
  return browserNotificationPermission();
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (isNativeApp()) {
    try {
      const status = await LocalNotifications.requestPermissions();
      return mapNativePermission(status.display);
    } catch {
      return 'denied';
    }
  }
  return requestBrowserNotificationPermission();
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export async function syncNativeNotificationSchedule(
  prefs: NotificationPrefs,
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: NATIVE_MORNING_ID }, { id: NATIVE_EVENING_ID }],
    });
    if (!prefs.enabled) return;

    const perm = await checkNotificationPermission();
    if (perm !== 'granted') return;

    const morning = buildNotificationPayload('morning', 'scheduled');
    const evening = buildNotificationPayload('evening', 'scheduled');
    const morningTime = parseTime(prefs.morningTime);
    const eveningTime = parseTime(prefs.eveningTime);

    await LocalNotifications.schedule({
      notifications: [
        {
          id: NATIVE_MORNING_ID,
          title: morning.title,
          body: morning.body,
          schedule: {
            on: { hour: morningTime.hour, minute: morningTime.minute },
            allowWhileIdle: true,
          },
          autoCancel: true,
        },
        {
          id: NATIVE_EVENING_ID,
          title: evening.title,
          body: evening.body,
          schedule: {
            on: { hour: eveningTime.hour, minute: eveningTime.minute },
            allowWhileIdle: true,
          },
          autoCancel: true,
        },
      ],
    });
  } catch (err) {
    console.warn('Failed to schedule native notifications', err);
  }
}

export async function dispatchTestNotification(payload: InAppNotification): Promise<boolean> {
  if (isNativeApp()) {
    try {
      let perm = await checkNotificationPermission();
      if (perm !== 'granted') {
        perm = await requestNotificationPermission();
      }
      if (perm !== 'granted') return false;

      await LocalNotifications.schedule({
        notifications: [
          {
            id: NATIVE_TEST_ID,
            title: payload.title,
            body: payload.body,
            schedule: { at: new Date(Date.now() + 1500), allowWhileIdle: true },
            autoCancel: true,
          },
        ],
      });
      return true;
    } catch (err) {
      console.warn('Failed to send native test notification', err);
      return false;
    }
  }
  return dispatchBrowserNotification(payload);
}

export async function dispatchBrowserNotification(
  payload: InAppNotification,
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  let perm: NotificationPermission | 'unsupported' = window.Notification.permission;
  if (perm === 'default') {
    perm = await requestBrowserNotificationPermission();
  }
  if (perm !== 'granted') return false;
  try {
    const n = new window.Notification(payload.title, {
      body: payload.body,
      tag: `linguadaily-${payload.slotKey}`,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in sandboxed iframes
      }
      n.close();
    };
    return true;
  } catch {
    // Some Android WebViews disallow window.Notification constructor without SW;
    // the in-app banner still displays reliably.
    return false;
  }
}
