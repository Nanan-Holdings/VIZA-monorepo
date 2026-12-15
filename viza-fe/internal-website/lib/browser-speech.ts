/**
 * Minimal typing for the browser's built-in speech recognition (Web Speech
 * API). It needs no server or API key. Chrome sends the audio to Google's
 * speech service, Edge to Microsoft's, and Safari recognises on the device, so
 * availability depends on the browser and network; callers keep a fallback.
 */

export interface BrowserSpeechAlternative {
  readonly transcript: string;
}

export interface BrowserSpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechAlternative;
}

export interface BrowserSpeechResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechResult;
}

export interface BrowserSpeechResultEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechResultList;
}

export interface BrowserSpeechErrorEvent {
  readonly error: string;
}

export interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: ((event: BrowserSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type SpeechWindow = Window & {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
};

export function getBrowserSpeechRecognition(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as SpeechWindow;
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

/** All recognised text so far: final segments plus the live interim guess. */
export function joinSpeechResults(results: BrowserSpeechResultList): { text: string; hasFinal: boolean } {
  let text = "";
  let hasFinal = false;
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    text += result[0]?.transcript ?? "";
    if (result.isFinal) hasFinal = true;
  }
  return { text: text.trim(), hasFinal };
}
