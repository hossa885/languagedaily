import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export type UsageAction =
  | 'app_opened'
  | 'language_selected'
  | 'lesson_loaded'
  | 'audio_played'
  | 'idiom_viewed'
  | 'speak_practiced'
  | 'more_opened';

export type UsagePlatform = 'android_app' | 'mobile_web' | 'desktop_web';

const VISITOR_KEY = 'linguadaily_visitor_id_v1';
const VALID_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);

function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

function getVisitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const created = randomId('v');
    localStorage.setItem(VISITOR_KEY, created);
    return created;
  } catch {
    return randomId('v');
  }
}

const sessionId = randomId('s');
const sentOnceKeys = new Set<string>();
const lastActionAt = new Map<string, number>();

function detectPlatform(): UsagePlatform {
  if (typeof navigator === 'undefined') return 'desktop_web';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) {
    const isWebView =
      /\bwv\b/i.test(ua) ||
      (/Version\/\d+/i.test(ua) && !/EdgA|Firefox|OPR|SamsungBrowser/i.test(ua));
    return isWebView ? 'android_app' : 'mobile_web';
  }
  if (/iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return 'mobile_web';
  }
  return 'desktop_web';
}

function sanitizeLanguage(lang: string | null | undefined): string {
  const clean = (lang || '').trim().toLowerCase();
  if (/^[a-z-]{2,16}$/.test(clean)) return clean;
  return 'unset';
}

function sanitizeLevel(level: string | null | undefined): string {
  const clean = (level || '').trim().toUpperCase();
  return VALID_LEVELS.has(clean) ? clean : 'A1';
}

// Fire-and-forget anonymous usage tracking. Writes go straight to Firestore
// without requiring any sign-in, consent dialog or user interaction.
export async function trackUsage(
  action: UsageAction,
  opts: {
    language?: string | null;
    level?: string | null;
    dedupeKey?: string;
    cooldownMs?: number;
  } = {},
): Promise<void> {
  if (typeof window === 'undefined') return;

  if (opts.dedupeKey) {
    if (sentOnceKeys.has(opts.dedupeKey)) return;
    sentOnceKeys.add(opts.dedupeKey);
  }

  if (opts.cooldownMs && opts.cooldownMs > 0) {
    const now = Date.now();
    const prev = lastActionAt.get(action) ?? 0;
    if (now - prev < opts.cooldownMs) return;
    lastActionAt.set(action, now);
  }

  const eventId = randomId('evt');
  const payload = {
    visitorId: getVisitorId(),
    sessionId,
    action,
    language: sanitizeLanguage(opts.language),
    level: sanitizeLevel(opts.level),
    platform: detectPlatform(),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'usage_events', eventId), payload);
  } catch (error) {
    // Tracking must never disrupt the user's learning session.
    console.warn('Usage tracking failed', error);
  }
}
