import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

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

export function toFullLangTag(lang: string): string {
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

function getGoogleTtsUrl(text: string, lang: string): string {
  const base = (lang || 'en').trim().toLowerCase().split('-')[0];
  const q = encodeURIComponent(text.slice(0, 100).trim());
  return `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=${base}&client=tw-ob`;
}

export class WebSpeechEngine {
  private token = 0;
  private steps: SpeechStep[] = [];
  private loop = false;
  private timer: number | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private isPlaying = false;
  private clipCache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string | null>>();
  private ttsCooldownUntil = 0;
  private apiUnavailable = false;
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

  private cacheKey(step: SpeechStep, female: boolean): string {
    return `${female ? 'F' : 'M'}|${step.lang}|${step.text}`;
  }

  private async fetchNaturalAudio(
    step: SpeechStep,
    female: boolean,
  ): Promise<string | null> {
    if (this.apiUnavailable) return null;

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
          return null;
        }
        if (resp.status === 429) {
          const errBody = (await resp.json().catch(() => ({}))) as {
            retryAfterSeconds?: number;
          };
          const waitSec = Math.min(65, Math.max(5, errBody.retryAfterSeconds ?? 30));
          this.ttsCooldownUntil = Date.now() + waitSec * 1000;
          return null;
        }
        if (!resp.ok) return null;
        const data = (await resp.json()) as {
          audioBase64?: string;
          mimeType?: string;
        };
        if (!data.audioBase64) return null;
        const mime = data.mimeType || 'audio/wav';
        const dataUrl = `data:${mime};base64,${data.audioBase64}`;
        if (this.clipCache.size >= 150) {
          const oldest = this.clipCache.keys().next().value;
          if (oldest) this.clipCache.delete(oldest);
        }
        this.clipCache.set(key, dataUrl);
        return dataUrl;
      } catch {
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

    // Use native Android/iOS TTS in Capacitor apps (Android WebView lacks Web Speech API)
    if (Capacitor.isNativePlatform()) {
      this.speakNative(step, runToken, scheduleNext);
      return;
    }

    // Prefer natural human Gemini TTS (/api/tts) on web when available; fall back to browser voices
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

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        this.speakBrowserFallback(step, runToken, scheduleNext);
        return;
      }

      const googleUrl = getGoogleTtsUrl(step.text, step.lang);
      await this.playAudioUrl(googleUrl, runToken);
      if (runToken === this.token) {
        scheduleNext();
      }
    })();
  }

  private async resolveNativeLang(lang: string): Promise<string> {
    const fullTag = toFullLangTag(lang);
    const base = (lang || 'en').trim().toLowerCase().split('-')[0];
    try {
      const exact = await TextToSpeech.isLanguageSupported({ lang: fullTag });
      if (exact.supported) return fullTag;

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
      if (match) return match;

      const baseCheck = await TextToSpeech.isLanguageSupported({ lang: base });
      if (baseCheck.supported) return base;
    } catch {
      // Ignore probe failure and fall back to fullTag
    }
    return fullTag;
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

  private speakNative(
    step: SpeechStep,
    runToken: number,
    onDone: () => void,
  ): void {
    void (async () => {
      const targetLang = await this.resolveNativeLang(step.lang);
      if (runToken !== this.token) return;
      const picked = await this.resolveNativeVoiceIndex(step.lang, targetLang);
      if (runToken !== this.token) return;

      // Keep pitch at 1.0 so Android's neural voice is not distorted into a robotic timbre.
      const attemptSpeak = async (voiceIndex?: number) => {
        await TextToSpeech.speak({
          text: step.text,
          lang: targetLang,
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
        // If a selected network/specific voice failed (e.g. offline), retry with device default voice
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

      const playedFallback = await this.playFallbackAudio(step, runToken, onDone);
      if (!playedFallback && runToken === this.token && !this.warned.has(step.lang)) {
        this.warned.add(step.lang);
        this.onMissingVoice?.(step.lang);
      }
    })();
  }

  private playAudioUrl(url: string, runToken: number): Promise<boolean> {
    return new Promise((resolve) => {
      const audio = new Audio(url);
      this.audioEl = audio;
      let finished = false;

      const finish = (ok: boolean) => {
        if (this.audioEl === audio) this.audioEl = null;
        if (!finished) {
          finished = true;
          resolve(ok && runToken === this.token);
        }
      };

      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      audio
        .play()
        .then(() => {})
        .catch(() => finish(false));
    });
  }

  private async playFallbackAudio(
    step: SpeechStep,
    runToken: number,
    onDone: () => void,
  ): Promise<boolean> {
    const googleUrl = getGoogleTtsUrl(step.text, step.lang);
    const ok = await this.playAudioUrl(googleUrl, runToken);
    if (runToken === this.token) {
      onDone();
    }
    return ok;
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

      if (voices.length > 0 && matching.length === 0 && !this.warned.has(step.lang)) {
        this.warned.add(step.lang);
        this.onMissingVoice?.(step.lang);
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
