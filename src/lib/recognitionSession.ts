export type SpeechRecognitionError = {
  code?: string;
  message: string;
};

type SpeechRecognitionResultAlternative = {
  transcript: string;
};

type SpeechRecognitionResult = {
  isFinal: boolean;
  0: SpeechRecognitionResultAlternative;
};

type SpeechRecognitionResultList = {
  length: number;
  [index: number]: SpeechRecognitionResult;
};

type SpeechRecognitionEvent = {
  results: SpeechRecognitionResultList;
};

type SpeechRecognitionErrorEvent = {
  error?: string;
};

export type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

export function browserRecognition() {
  const browser = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

type Callbacks = {
  preview: (transcript: string) => void;
  complete: (transcript: string) => void;
  fail: (error: SpeechRecognitionError) => void;
};

function describeError(code: string): SpeechRecognitionError {
  const messages: Record<string, string> = {
    "not-allowed": "Allow microphone access in your browser or type your question.",
    "service-not-allowed": "Your browser blocked speech recognition. You can type your question.",
    "audio-capture": "Check that your microphone is connected and available, or type your question.",
    network: "Speech recognition lost its connection. Try again or type your question.",
    "no-speech": "I didn’t catch that. Try the microphone again or type your question.",
    timeout: "Speech recognition stopped responding. Try again or type your question.",
  };
  return { code, message: messages[code] ?? "Voice input failed. Try again or type your question." };
}

// A recognition instance owns exactly one utterance. Resolve it before calling
// the browser's abort(), which can fire an error or end event synchronously.
export function createRecognitionSession(
  Recognition: BrowserSpeechRecognitionConstructor,
  callbacks: Callbacks,
) {
  let engine: BrowserSpeechRecognition | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let stopping = false;
  let finalText = "";

  function close(abort: boolean) {
    if (closed) return false;
    closed = true;
    clearTimeout(timer);
    if (engine) {
      engine.onresult = engine.onerror = engine.onend = null;
      if (abort) {
        try { engine.abort(); } catch { /* Already stopped by the browser. */ }
      }
    }
    return true;
  }

  function fail(code: string) {
    if (close(true)) callbacks.fail(describeError(code));
  }

  function finish(timedOut = false) {
    if (!close(timedOut)) return;
    if (finalText) callbacks.complete(finalText);
    else callbacks.fail(describeError(timedOut ? "timeout" : "no-speech"));
  }

  function armTimeout() {
    clearTimeout(timer);
    timer = setTimeout(() => finish(true), stopping ? 2000 : 15000);
  }

  function start() {
    if (closed || engine) return;
    try {
      engine = new Recognition();
      engine.continuous = false;
      engine.interimResults = true;
      engine.lang = "en-US";
      engine.onresult = ({ results }) => {
        if (closed) return;
        // The Web Speech result list is cumulative. Rebuild it so updates to
        // interim text and repeated final results never duplicate a phrase.
        const parts: string[] = [];
        let pending = false;
        for (let index = 0; index < results.length; index++) {
          const result = results[index];
          const text = result?.[0]?.transcript?.trim();
          if (!text) continue;
          parts.push(text);
          if (!result.isFinal) pending = true;
        }
        const preview = parts.join(" ");
        // A final prefix followed by an unresolved tail is not a full question.
        finalText = pending ? "" : preview;
        if (!stopping) armTimeout();
        callbacks.preview(preview);
      };
      engine.onerror = event => fail(event.error ?? "unknown");
      engine.onend = () => finish();
      armTimeout();
      engine.start();
    } catch (error) {
      fail(error instanceof Error && error.name === "NotAllowedError" ? "not-allowed" : "start");
    }
  }

  function stop() {
    if (closed || stopping || !engine) return;
    stopping = true;
    armTimeout();
    try { engine.stop(); } catch { fail("stop"); }
  }

  return { start, stop, cancel: () => close(true) };
}
