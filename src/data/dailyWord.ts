import { Capacitor } from '@capacitor/core';
import { CATALOG_ENTRIES, bundledTranslation, pickNextEntry, type CatalogEntry } from './catalog';
import type { IdiomRecord } from './idioms';
import type { Level, Register } from './languages';

export interface Lesson {
  id: number;
  lang: string;
  langName: string;
  word: string;
  sentence: string;
  sentence2?: string;
  enWord: string;
  enSentence: string;
  enSentence2?: string;
  deWord: string;
  deSentence: string;
  deSentence2?: string;
  arWord: string;
  arSentence: string;
  arSentence2?: string;
  level: Level;
  register: Register;
}

export function lessonKey(lesson: Lesson): string {
  return `${lesson.lang}-${lesson.enWord}-${lesson.level}-${lesson.register}`;
}

export interface StoredProfile {
  language: string | null;
  level: Level;
  register: Register;
  female: boolean;
  usedWords: string[];
  dailyDate: string | null;
  dailyLevel: string | null;
  dailyWord: string | null;
  history: Lesson[];
  idiomHistory: IdiomRecord[];
}

const STORAGE_KEY = 'linguadaily_store_v1';
const MAX_HISTORY = 200;
const MAX_IDIOMS = 400;

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadStore(): StoredProfile {
  const defaults: StoredProfile = {
    language: null,
    level: 'A1',
    register: 'STANDARD',
    female: true,
    usedWords: [],
    dailyDate: null,
    dailyLevel: null,
    dailyWord: null,
    history: [],
    idiomHistory: [],
  };

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredProfile>;
    return {
      ...defaults,
      ...parsed,
      usedWords: Array.isArray(parsed.usedWords) ? parsed.usedWords : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      idiomHistory: Array.isArray(parsed.idiomHistory) ? parsed.idiomHistory : [],
    };
  } catch {
    return defaults;
  }
}

export function saveStore(state: StoredProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveDailyEntry(
  store: StoredProfile,
  dateStr = todayIsoDate(),
): { entry: CatalogEntry; nextStore: StoredProfile } {
  if (store.dailyDate === dateStr && store.dailyLevel === store.level && store.dailyWord) {
    const existing = CATALOG_ENTRIES.find((e) => e.word === store.dailyWord);
    if (existing) {
      return { entry: existing, nextStore: store };
    }
  }

  let used = new Set(store.usedWords);
  if (CATALOG_ENTRIES.every((e) => used.has(e.word))) {
    used = new Set();
  }

  const entry = pickNextEntry(store.level, used);
  used.add(entry.word);

  const nextStore: StoredProfile = {
    ...store,
    dailyDate: dateStr,
    dailyLevel: store.level,
    dailyWord: entry.word,
    usedWords: Array.from(used),
  };
  return { entry, nextStore };
}

export function addLessonToHistory(history: Lesson[], lesson: Lesson): Lesson[] {
  const key = lessonKey(lesson);
  const filtered = history.filter((item) => lessonKey(item) !== key);
  return [...filtered, lesson].slice(-MAX_HISTORY);
}

export function addIdiomToHistory(
  idioms: IdiomRecord[],
  record: IdiomRecord,
): IdiomRecord[] {
  const filtered = idioms.filter(
    (item) => !(item.date === record.date && item.lang === record.lang),
  );
  return [...filtered, record]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_IDIOMS);
}

const TRANSLATION_CACHE_KEY = 'linguadaily_tr_cache_v1';
const MAX_TRANSLATION_CACHE = 300;
const TRANSLATE_TIMEOUT_MS = 6000;
const clientTranslationCache = new Map<string, string>();
let translationCacheLoaded = false;
let backendApiDisabled = Capacitor.isNativePlatform();

export function isBackendApiDisabled(): boolean {
  return backendApiDisabled;
}

function ensureTranslationCacheLoaded(): void {
  if (translationCacheLoaded) return;
  translationCacheLoaded = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(TRANSLATION_CACHE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as unknown;
    if (!Array.isArray(entries)) return;
    for (const item of entries) {
      if (
        Array.isArray(item) &&
        typeof item[0] === 'string' &&
        typeof item[1] === 'string'
      ) {
        clientTranslationCache.set(item[0], item[1]);
      }
    }
  } catch {
    // Ignore invalid storage cache
  }
}

function saveTranslationCacheEntry(key: string, value: string): void {
  if (clientTranslationCache.size >= MAX_TRANSLATION_CACHE) {
    const oldest = clientTranslationCache.keys().next().value;
    if (oldest) clientTranslationCache.delete(oldest);
  }
  clientTranslationCache.set(key, value);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      TRANSLATION_CACHE_KEY,
      JSON.stringify(Array.from(clientTranslationCache.entries()).slice(-MAX_TRANSLATION_CACHE)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function translateGoogleClient(
  english: string,
  target: string,
): Promise<string | null> {
  const q = encodeURIComponent(english);
  const body = await fetchTextWithTimeout(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(target)}&dt=t&q=${q}`,
  );
  if (!body) return null;
  try {
    const json = JSON.parse(body) as unknown[];
    const parts = Array.isArray(json[0]) ? json[0] : [];
    let out = '';
    for (const seg of parts) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        out += seg[0];
      }
    }
    const trimmed = out.trim();
    return trimmed ? decodeHtmlEntities(trimmed) : null;
  } catch {
    return null;
  }
}

async function translateMyMemoryClient(
  english: string,
  target: string,
): Promise<string | null> {
  const q = encodeURIComponent(english);
  const pair = encodeURIComponent(`en|${target}`);
  const body = await fetchTextWithTimeout(
    `https://api.mymemory.translated.net/get?q=${q}&langpair=${pair}`,
  );
  if (!body) return null;
  try {
    const json = JSON.parse(body) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    if (json.responseStatus !== 200) return null;
    const text = json.responseData?.translatedText?.trim() || '';
    if (!text || text.toUpperCase().startsWith('MYMEMORY WARNING')) return null;
    return decodeHtmlEntities(text);
  } catch {
    return null;
  }
}

export async function translateWithFallback(
  english: string,
  target: string,
): Promise<string | null> {
  if (target === 'en') return english;

  const bundled = bundledTranslation(english, target);
  if (bundled) return bundled;

  ensureTranslationCacheLoaded();
  const cacheKey = `${target}|${english}`;
  const mem = clientTranslationCache.get(cacheKey);
  if (mem) return mem;

  if (!backendApiDisabled) {
    try {
      const resp = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: english, target }),
      });
      if (resp.status === 404 || resp.status === 405) {
        backendApiDisabled = true;
      } else if (resp.ok) {
        const data = (await resp.json()) as { translation?: string };
        if (data.translation) {
          saveTranslationCacheEntry(cacheKey, data.translation);
          return data.translation;
        }
      }
    } catch {
      // Fall through to direct translation providers for static/Capacitor builds
    }
  }

  const direct =
    (await translateGoogleClient(english, target)) ??
    (await translateMyMemoryClient(english, target));
  if (direct) {
    saveTranslationCacheEntry(cacheKey, direct);
    return direct;
  }

  return null;
}

export interface SecondSentencePayload {
  targetSentence2: string;
  enSentence2: string;
  deSentence2: string;
  arSentence2: string;
}

export async function fetchSecondSentence(params: {
  enWord: string;
  targetWord: string;
  enSentence1: string;
  targetLang: string;
  level: Level;
  register: Register;
}): Promise<SecondSentencePayload> {
  const { enWord, targetWord, enSentence1, targetLang, level, register } = params;

  if (!backendApiDisabled) {
    try {
      const resp = await fetch('/api/example-sentence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enWord,
          targetWord,
          enSentence1,
          target: targetLang,
          level,
          register,
        }),
      });
      if (resp.status === 404 || resp.status === 405) {
        backendApiDisabled = true;
      } else if (resp.ok) {
        const data = (await resp.json()) as Partial<SecondSentencePayload>;
        if (data.targetSentence2 && data.enSentence2) {
          return {
            targetSentence2: data.targetSentence2,
            enSentence2: data.enSentence2,
            deSentence2: data.deSentence2 || '',
            arSentence2: data.arSentence2 || '',
          };
        }
      }
    } catch {
      // Fall back to deterministic second sentence below
    }
  }

  const fallbackEn2 = `Can you use "${enWord}" in another everyday conversation?`;
  const [targetSentence2, deSentence2, arSentence2] = await Promise.all([
    targetLang === 'en'
      ? Promise.resolve(fallbackEn2)
      : translateWithFallback(fallbackEn2, targetLang),
    translateWithFallback(fallbackEn2, 'de'),
    translateWithFallback(fallbackEn2, 'ar'),
  ]);

  return {
    targetSentence2: targetSentence2 || fallbackEn2,
    enSentence2: fallbackEn2,
    deSentence2: deSentence2 || '',
    arSentence2: arSentence2 || '',
  };
}

