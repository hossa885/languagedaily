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

export interface TranslationDetailed {
  translation: string;
  detectedLang?: string;
}

async function translateGoogleClient(
  text: string,
  target: string,
  source = 'en',
): Promise<TranslationDetailed | null> {
  const q = encodeURIComponent(text);
  const body = await fetchTextWithTimeout(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(source)}&tl=${encodeURIComponent(target)}&dt=t&q=${q}`,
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
    if (!trimmed) return null;
    const detected =
      typeof json[2] === 'string' && json[2].trim()
        ? json[2].trim().toLowerCase().split('-')[0]
        : undefined;
    return {
      translation: decodeHtmlEntities(trimmed),
      detectedLang: detected,
    };
  } catch {
    return null;
  }
}

async function translateMyMemoryClient(
  text: string,
  target: string,
  source = 'en',
): Promise<string | null> {
  const q = encodeURIComponent(text);
  const pair = encodeURIComponent(`${source}|${target}`);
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
    const translated = json.responseData?.translatedText?.trim() || '';
    if (!translated || translated.toUpperCase().startsWith('MYMEMORY WARNING')) {
      return null;
    }
    return decodeHtmlEntities(translated);
  } catch {
    return null;
  }
}

export async function translatePairDetailed(
  text: string,
  source: string,
  target: string,
): Promise<TranslationDetailed | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const rawSrc = (source || 'en').trim().toLowerCase();
  const src = rawSrc === 'auto' ? 'auto' : rawSrc.split('-')[0];
  const tgt = (target || 'en').trim().toLowerCase().split('-')[0];
  if (src === tgt) return { translation: trimmed, detectedLang: src };

  if (src === 'en') {
    const bundled = bundledTranslation(trimmed, tgt);
    if (bundled) return { translation: bundled, detectedLang: 'en' };
  }

  ensureTranslationCacheLoaded();
  const cacheKey = src === 'en' ? `${tgt}|${trimmed}` : `${src}->${tgt}|${trimmed}`;
  if (src !== 'auto') {
    const mem = clientTranslationCache.get(cacheKey);
    if (mem) return { translation: mem, detectedLang: src };
  }

  if (!backendApiDisabled) {
    try {
      const resp = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed, source: src, target: tgt }),
      });
      if (resp.status === 404 || resp.status === 405) {
        backendApiDisabled = true;
      } else if (resp.ok) {
        const data = (await resp.json()) as { translation?: string };
        if (data.translation) {
          if (src !== 'auto') {
            saveTranslationCacheEntry(cacheKey, data.translation);
          }
          return {
            translation: data.translation,
            detectedLang: src === 'auto' ? undefined : src,
          };
        }
      }
    } catch {
      // Fall through to direct translation providers for static/Capacitor builds
    }
  }

  const googleRes = await translateGoogleClient(trimmed, tgt, src);
  if (googleRes) {
    if (src !== 'auto') {
      saveTranslationCacheEntry(cacheKey, googleRes.translation);
    }
    return googleRes;
  }

  if (src !== 'auto') {
    const myMemoryRes = await translateMyMemoryClient(trimmed, tgt, src);
    if (myMemoryRes) {
      saveTranslationCacheEntry(cacheKey, myMemoryRes);
      return { translation: myMemoryRes, detectedLang: src };
    }
  }

  return null;
}

export async function translatePairWithFallback(
  text: string,
  source: string,
  target: string,
): Promise<string | null> {
  const res = await translatePairDetailed(text, source, target);
  return res ? res.translation : null;
}

export async function translateWithFallback(
  english: string,
  target: string,
): Promise<string | null> {
  return translatePairWithFallback(english, 'en', target);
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

