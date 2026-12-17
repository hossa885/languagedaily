import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { languageNameOf } from '../data/languages';

export interface SpeechStep {
  text: string;
  lang: string;
}

const NATURAL_RATE = 0.95;
const NATURAL_VOICE_HINTS = [
  'natural',
  'neural',
  'wavenet',
  'studio',
  'online',
];
const GOOD_VOICE_HINTS = ['google', 'enhanced', 'premium', 'siri'];
const ROBOTIC_VOICE_HINTS = ['espeak', 'pico', 'compact'];

const FEMALE_HINTS = [
  'female',
  'woman',
  'girl',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'fiona',
  'katja',
  'hedda',
  'anna',
  'amelie',
  'monica',
  'alice',
  'yuna',
  'kyoko',
  'sara',
  'laura',
  'helena',
];
const MALE_HINTS = [
  'male',
  'man',
  'boy',
  'daniel',
  'alex',
  'fred',
  'thomas',
  'martin',
  'stefan',
  'jorge',
  'luca',
  'tarik',
  'maged',
  'rishi',
  'oliver',
  'aaron',
];

function guessGender(name: string): 'female' | 'male' | 'unknown' {
  const lower = name.toLowerCase();
  if (FEMALE_HINTS.some((h) => lower.includes(h))) return 'female';
  if (MALE_HINTS.some((h) => lower.includes(h))) return 'male';
  return 'unknown';
}

function scoreVoiceCandidate(
  info: { label: string; lang: string; localService?: boolean },
  wantedGender: 'female' | 'male',
  targetFullTag: string,
  preferOnline: boolean,
): number {
  const lower = info.label.toLowerCase();
  let score = 0;

  if (info.lang.toLowerCase() === targetFullTag.toLowerCase()) score += 10;
  if (NATURAL_VOICE_HINTS.some((h) => lower.includes(h))) score += 40;
  if (GOOD_VOICE_HINTS.some((h) => lower.includes(h))) score += 25;
  if (ROBOTIC_VOICE_HINTS.some((h) => lower.includes(h))) score -= 30;
  if (preferOnline && info.localService === false) score += 15;

  const gender = guessGender(lower);
  if (gender === wantedGender) score += 20;
  else if (gender === 'unknown') score += 5;
  else score -= 20;

  return score;
}

function toFullLangTag(lang: string): string {
  const base = (lang || 'en').trim().toLowerCase().split('-')[0];
  const map: Record<string, string> = {
    en: 'en-US',
    de: 'de-DE',
    ar: 'ar-SA',
    es: 'es-ES',
    fr: 'fr-FR',
    it: 'it-IT',
    nl: 'nl-NL',
    pl: 'pl-PL',
    pt: 'pt-BR',
    ru: 'ru-RU',
    tr: 'tr-TR',
    zh: 'zh-CN',
    ja: 'ja-JP',
    ko: 'ko-KR',
    hi: 'hi-IN',
  };
  return map[base] || `${base}-${base.toUpperCase()}`;
}

const GEMINI_TTS_KEY_STORAGE = 'linguadaily_gemini_tts_key_v1';
const GEMINI_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

export function loadGeminiTtsKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(GEMINI_TTS_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiTtsKey(apiKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_TTS_KEY_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_TTS_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function hasGeminiTtsKey(): boolean {
  return loadGeminiTtsKey().length > 0;
}

function splitSpeechChunks(text: string, maxLen = 170): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > maxLen) {
    const slice = rest.slice(0, maxLen);
    let cut = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('؟ '),
      slice.lastIndexOf('。'),
      slice.lastIndexOf(', '),
    );
    if (cut < maxLen * 0.4) {
      cut = slice.lastIndexOf(' ');
    }
    if (cut <= 0) cut = maxLen;
    else cut += 1;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

function getGoogleTtsUrl(chunk: string, lang: string): string {
  const base = (lang || 'en').trim().toLowerCase().split('-')[0];
  const q = encodeURIComponent(chunk.slice(0, 200).trim());
  return `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=${base}&client=tw-ob`;
}

export class WebSpeechEngine {
  private token = 0;
  private steps: SpeechStep[] = [];
  private loop = false;
  private timer: number | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private sharedAudio: HTMLAudioElement | null = null;
  private isPlaying = false;
  private clipCache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string | null>>();
  private ttsCooldownUntil = 0;
  private apiUnavailable = Capacitor.isNativePlatform();
  private supportedNativeLangs: string[] | null = null;
  private nativeVoices: Array<{
    index: number;
    lang: string;
    label: string;
    localService: boolean;
  }> | null = null;
  private onPlaying: (playing: boolean) => void;
  private onMissingVoice?: (lang: string) => void;
  private warned = new Set<string>();
  public female = true;

  constructor(
    onPlaying: (playing: boolean) => void,
    onMissingVoice?: (lang: string) => void,
  ) {
    this.onPlaying = onPlaying;
    this.onMissingVoice = onMissingVoice;
  }

  public isSupported(): boolean {
    return typeof window !== 'undefined';
  }

  public setFemale(female: boolean): void {
    if (this.female === female) return;
    this.female = female;
    if (this.isPlaying && this.steps.length > 0) {
      this.play([...this.steps], this.loop);
    }
  }

  public play(steps: SpeechStep[], loop: boolean): void {
    if (!this.isSupported() || steps.length === 0) return;
    this.stop();
    this.steps = steps;
    this.loop = loop;
    this.warned.clear();
    this.isPlaying = true;
    this.onPlaying(true);

    // Unlock persistent HTMLAudioElement synchronously on user gesture for async TTS playback
    this.unlockAudio();

    // Warm up / unstick SpeechSynthesis synchronously on user gesture click (web only)
    if (
      !Capacitor.isNativePlatform() &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      try {
        window.speechSynthesis.cancel();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch {
        // Ignore
      }
    }

    this.runStep(0, this.token);
  }

  private unlockAudio(): void {
    if (typeof Audio === 'undefined') return;
    try {
      if (!this.sharedAudio) {
        this.sharedAudio = new Audio();
      }
      this.sharedAudio.muted = true;
      this.sharedAudio.src = SILENT_WAV_DATA_URL;
      const p = this.sharedAudio.play();
      if (p) {
        p.then(() => {
          if (this.sharedAudio) this.sharedAudio.muted = false;
        }).catch(() => {
          if (this.sharedAudio) this.sharedAudio.muted = false;
        });
      } else {
        this.sharedAudio.muted = false;
      }
    } catch {
      // Ignore unlock failure
    }
  }

  private cacheKey(step: SpeechStep, female: boolean): string {
    return `${female ? 'F' : 'M'}|${step.lang}|${step.text}`;
  }

  private storeClip(key: string, dataUrl: string): void {
    if (this.clipCache.size >= 150) {
      const oldest = this.clipCache.keys().next().value;
      if (oldest) this.clipCache.delete(oldest);
    }
    this.clipCache.set(key, dataUrl);
  }

  private async fetchDirectGeminiAudio(
    step: SpeechStep,
    female: boolean,
    apiKey: string,
  ): Promise<string | null> {
    const baseLang = (step.lang || 'en').trim().toLowerCase().split('-')[0];
    const langName = languageNameOf(baseLang) || baseLang;
    const voiceName = female ? 'Kore' : 'Charon';

    for (const model of GEMINI_TTS_MODELS) {
      if (Date.now() < this.ttsCooldownUntil) return null;
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: step.text,
                      speechMetadata: {
                        style: `Natural, warm, authentic human native ${langName} speaker pronouncing clearly at a comfortable learning pace.`,
                      },
                    },
                  ],
                },
              ],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              },
            }),
          },
        );
        if (resp.status === 429) {
          this.ttsCooldownUntil = Date.now() + 30_000;
          continue;
        }
        if (!resp.ok) continue;
        const json = (await resp.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                inlineData?: { data?: string; mimeType?: string };
              }>;
            };
          }>;
        };
        const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inline?.data) continue;
        const mime = inline.mimeType || 'audio/wav';
        return `data:${mime};base64,${inline.data}`;
      } catch {
        // Try next model
      }
    }
    return null;
  }

  private async fetchNaturalAudio(
    step: SpeechStep,
    female: boolean,
  ): Promise<string | null> {
    const key = this.cacheKey(step, female);
    const cached = this.clipCache.get(key);
    if (cached) return cached;

    if (Date.now() < this.ttsCooldownUntil) {
      return null;
    }

    const existingPromise = this.inFlight.get(key);
    if (existingPromise) return existingPromise;

    const baseLang = (step.lang || 'en').trim().toLowerCase().split('-')[0];

    const task = (async () => {
      try {
        if (!this.apiUnavailable) {
          try {
            const resp = await fetch('/api/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: step.text,
                lang: baseLang,
                female,
              }),
            });
            if (resp.status === 404 || resp.status === 405) {
              this.apiUnavailable = true;
            } else if (resp.status === 429) {
              const errBody = (await resp.json().catch(() => ({}))) as {
                retryAfterSeconds?: number;
              };
              const waitSec = Math.min(65, Math.max(5, errBody.retryAfterSeconds ?? 30));
              this.ttsCooldownUntil = Date.now() + waitSec * 1000;
              return null;
            } else if (resp.ok) {
              const data = (await resp.json()) as {
                audioBase64?: string;
                mimeType?: string;
              };
              if (data.audioBase64) {
                const mime = data.mimeType || 'audio/wav';
                const dataUrl = `data:${mime};base64,${data.audioBase64}`;
                this.storeClip(key, dataUrl);
                return dataUrl;
              }
            }
          } catch {
            // Fall through to direct Gemini TTS if configured
          }
        }

        const directKey = loadGeminiTtsKey();
        if (directKey) {
          const dataUrl = await this.fetchDirectGeminiAudio(step, female, directKey);
          if (dataUrl) {
            this.storeClip(key, dataUrl);
            return dataUrl;
          }
        }
        return null;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, task);
    return task;
  }

  private runStep(index: number, runToken: number): void {
    if (runToken !== this.token) return;
    if (index >= this.steps.length) {
      if (this.loop) {
        this.runStep(0, runToken);
      } else {
        this.isPlaying = false;
        this.onPlaying(false);
      }
      return;
    }

    const step = this.steps[index];

    const scheduleNext = () => {
      if (runToken !== this.token) return;
      const delay = index + 1 >= this.steps.length ? 1400 : 350;
      this.timer = window.setTimeout(() => {
        if (runToken === this.token) {
          this.runStep(index + 1, runToken);
        }
      }, delay);
    };

    // Prefer human Gemini TTS (/api/tts or user's Gemini key) on both Web and Android APK
    void (async () => {
      const nextStep = this.steps[index + 1];
      if (nextStep) {
        void this.fetchNaturalAudio(nextStep, this.female);
      }

      const dataUrl = await this.fetchNaturalAudio(step, this.female);
      if (runToken !== this.token) return;

      if (dataUrl) {
        const ok = await this.playAudioUrl(dataUrl, runToken);
        if (ok) {
          scheduleNext();
          return;
        }
        if (runToken !== this.token) return;
      }

      if (Capacitor.isNativePlatform()) {
        await this.speakNative(step, runToken, scheduleNext);
        return;
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        this.speakBrowserFallback(step, runToken, scheduleNext);
        return;
      }

      await this.playGoogleTtsChunks(step.text, step.lang, runToken);
      if (runToken === this.token) {
        scheduleNext();
      }
    })();
  }

  private async resolveNativeLang(
    lang: string,
  ): Promise<{ lang: string; supported: boolean }> {
    const fullTag = toFullLangTag(lang);
    const base = (lang || 'en').trim().toLowerCase().split('-')[0];
    try {
      const exact = await TextToSpeech.isLanguageSupported({ lang: fullTag });
      if (exact.supported) return { lang: fullTag, supported: true };

      if (!this.supportedNativeLangs) {
        const res = await TextToSpeech.getSupportedLanguages();
        if (res.languages?.length) {
          this.supportedNativeLangs = res.languages;
        }
      }
      const match = (this.supportedNativeLangs || []).find((tag) => {
        const lower = tag.toLowerCase();
        return lower === base || lower.startsWith(`${base}-`);
      });
      if (match) return { lang: match, supported: true };

      const baseCheck = await TextToSpeech.isLanguageSupported({ lang: base });
      if (baseCheck.supported) return { lang: base, supported: true };
    } catch {
      // Ignore probe failure
    }
    return { lang: fullTag, supported: false };
  }

  private async resolveNativeVoiceIndex(
    lang: string,
    targetLang: string,
  ): Promise<{ index: number; isNetwork: boolean } | null> {
    try {
      if (!this.nativeVoices) {
        const { voices } = await TextToSpeech.getSupportedVoices();
        if (voices?.length) {
          this.nativeVoices = voices.map((v, index) => ({
            index,
            lang: v.lang || '',
            label: `${v.name || ''} ${v.voiceURI || ''}`,
            localService: v.localService !== false,
          }));
        }
      }
      const base = (lang || 'en').trim().toLowerCase().split('-')[0];
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const wanted = this.female ? 'female' : 'male';
      const matching = (this.nativeVoices || []).filter((v) => {
        const vBase = v.lang.toLowerCase().split('-')[0];
        return vBase === base && (online || v.localService);
      });
      if (matching.length === 0) return null;

      let best = matching[0];
      let bestScore = scoreVoiceCandidate(best, wanted, targetLang, online);
      for (let i = 1; i < matching.length; i++) {
        const s = scoreVoiceCandidate(matching[i], wanted, targetLang, online);
        if (s > bestScore) {
          best = matching[i];
          bestScore = s;
        }
      }
      return { index: best.index, isNetwork: !best.localService };
    } catch {
      return null;
    }
  }

  private async speakNative(
    step: SpeechStep,
    runToken: number,
    onDone: () => void,
  ): Promise<void> {
    const resolved = await this.resolveNativeLang(step.lang);
    if (runToken !== this.token) return;

    if (resolved.supported) {
      const picked = await this.resolveNativeVoiceIndex(step.lang, resolved.lang);
      if (runToken !== this.token) return;

      const attemptSpeak = async (voiceIndex?: number) => {
        await TextToSpeech.speak({
          text: step.text,
          lang: resolved.lang,
          rate: NATURAL_RATE,
          pitch: 1.0,
          volume: 1.0,
          ...(voiceIndex !== undefined ? { voice: voiceIndex } : {}),
        });
      };

      try {
        await attemptSpeak(picked?.index);
        if (runToken === this.token) onDone();
        return;
      } catch (err) {
        if (runToken !== this.token) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('not yet initialized')) {
          await new Promise((r) => window.setTimeout(r, 350));
          if (runToken !== this.token) return;
          try {
            await attemptSpeak(picked?.index);
            if (runToken === this.token) onDone();
            return;
          } catch {
            if (runToken !== this.token) return;
          }
        }
        if (picked !== null) {
          try {
            await attemptSpeak(undefined);
            if (runToken === this.token) onDone();
            return;
          } catch {
            if (runToken !== this.token) return;
          }
        }
      }
    }

    const played = await this.playGoogleTtsChunks(step.text, step.lang, runToken);
    if (runToken === this.token) {
      if (!played && !this.warned.has(step.lang)) {
        this.warned.add(step.lang);
        this.onMissingVoice?.(step.lang);
      }
      onDone();
    }
  }

  private playAudioUrl(url: string, runToken: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (runToken !== this.token) {
        resolve(false);
        return;
      }
      const audio = this.sharedAudio ?? new Audio();
      this.sharedAudio = audio;
      this.audioEl = audio;
      let finished = false;

      const finish = (ok: boolean) => {
        audio.onended = null;
        audio.onerror = null;
        if (this.audioEl === audio) this.audioEl = null;
        if (!finished) {
          finished = true;
          resolve(ok && runToken === this.token);
        }
      };

      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      try {
        audio.muted = false;
        (audio as HTMLAudioElement & { referrerPolicy?: string }).referrerPolicy =
          'no-referrer';
        audio.src = url;
        audio
          .play()
          .then(() => {})
          .catch(() => finish(false));
      } catch {
        finish(false);
      }
    });
  }

  private async playGoogleTtsChunks(
    text: string,
    lang: string,
    runToken: number,
  ): Promise<boolean> {
    const chunks = splitSpeechChunks(text);
    if (chunks.length === 0) return false;
    for (const chunk of chunks) {
      if (runToken !== this.token) return false;
      const ok = await this.playAudioUrl(getGoogleTtsUrl(chunk, lang), runToken);
      if (!ok) return false;
    }
    return true;
  }

  private speakBrowserFallback(
    step: SpeechStep,
    runToken: number,
    onDone: () => void,
  ): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onDone();
      return;
    }

    const synth = window.speechSynthesis;
    try {
      synth.cancel();
      if (synth.paused) {
        synth.resume();
      }
    } catch {
      // Ignore
    }

    const fullTag = toFullLangTag(step.lang);
    const baseLang = step.lang.toLowerCase().split('-')[0];

    const loadVoicesAndSpeak = () => {
      if (runToken !== this.token) return;

      const voices = synth.getVoices();
      const matching = voices.filter((v) => {
        const vBase = v.lang.toLowerCase().split('-')[0];
        return vBase === baseLang;
      });

      if (voices.length > 0 && matching.length === 0) {
        void (async () => {
          const played = await this.playGoogleTtsChunks(step.text, step.lang, runToken);
          if (runToken === this.token) {
            if (!played && !this.warned.has(step.lang)) {
              this.warned.add(step.lang);
              this.onMissingVoice?.(step.lang);
            }
            onDone();
          }
        })();
        return;
      }

      const wanted = this.female ? 'female' : 'male';
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      let pickedVoice: SpeechSynthesisVoice | null = null;
      if (matching.length > 0) {
        pickedVoice = matching.reduce((best, cur) =>
          scoreVoiceCandidate(
            { label: cur.name, lang: cur.lang, localService: cur.localService },
            wanted,
            fullTag,
            online,
          ) >
          scoreVoiceCandidate(
            { label: best.name, lang: best.lang, localService: best.localService },
            wanted,
            fullTag,
            online,
          )
            ? cur
            : best,
        );
      }

      const utterance = new SpeechSynthesisUtterance(step.text);
      utterance.lang = pickedVoice?.lang || fullTag;
      if (pickedVoice) utterance.voice = pickedVoice;
      utterance.pitch = 1.0;
      utterance.rate = NATURAL_RATE;

      let finished = false;
      const finish = () => {
        if (!finished) {
          finished = true;
          if (runToken === this.token) onDone();
        }
      };

      utterance.onend = finish;
      utterance.onerror = finish;

      try {
        synth.speak(utterance);
        if (synth.paused) synth.resume();
      } catch {
        finish();
      }
    };

    const voices = synth.getVoices();
    if (voices.length > 0) {
      loadVoicesAndSpeak();
    } else {
      let loaded = false;
      const onVoices = () => {
        if (loaded) return;
        loaded = true;
        synth.onvoiceschanged = null;
        loadVoicesAndSpeak();
      };
      synth.onvoiceschanged = onVoices;
      setTimeout(onVoices, 150);
    }
  }

  public stop(): void {
    this.token++;
    this.isPlaying = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
      this.audioEl = null;
    }
    if (Capacitor.isNativePlatform()) {
      void TextToSpeech.stop().catch(() => {});
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    this.onPlaying(false);
  }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}
