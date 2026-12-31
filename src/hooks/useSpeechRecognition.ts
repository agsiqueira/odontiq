"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { currentAudioContextState, emitAudioDiagnostic } from "@/lib/audioDiagnostics";
import { browserRecognition, createRecognitionSession, type SpeechRecognitionError } from "@/lib/recognitionSession";

type SpeechRecognitionStatus =
  | "unsupported"
  | "idle"
  | "listening"
  | "error";

type UseSpeechRecognitionOptions = {
  onFinalTranscript: (transcript: string) => void;
};

const unsupportedError: SpeechRecognitionError = {
  message: "Voice input is not available in this browser. Please type your question.",
};

export function useSpeechRecognition({
  onFinalTranscript,
}: UseSpeechRecognitionOptions) {
  const sessionRef = useRef<ReturnType<typeof createRecognitionSession> | null>(null);
  const isListeningRef = useRef(false);
  const [status, setStatus] = useState<SpeechRecognitionStatus>("unsupported");
  const [error, setError] = useState<SpeechRecognitionError | null>(null);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (sessionRef.current) return;
      if (browserRecognition()) {
        setStatus("idle");
      } else {
        setError(unsupportedError);
      }
    }, 0);
    return () => {
      window.clearTimeout(timeout);
      sessionRef.current?.cancel();
      sessionRef.current = null;
      isListeningRef.current = false;
    };
  }, []);

  const reset = useCallback(() => {
    sessionRef.current = null;
    isListeningRef.current = false;
    setPreview("");
    setStatus("idle");
  }, []);

  const cancelListening = useCallback(() => {
    if (!sessionRef.current) return;
    sessionRef.current.cancel();
    reset();
    emitAudioDiagnostic("speech_recognition.abort", { reason: "cancel" });
  }, [reset]);

  useEffect(() => {
    window.addEventListener("odontiq:open-settings", cancelListening);
    return () => window.removeEventListener("odontiq:open-settings", cancelListening);
  }, [cancelListening]);

  const stopListening = useCallback(() => {
    if (!sessionRef.current) return;
    emitAudioDiagnostic("microphone.recording_stop_requested", {
      isListening: true,
      isRecording: true,
      audioContextState: currentAudioContextState(),
    });
    sessionRef.current.stop();
  }, []);

  const startListening = useCallback(() => {
    const Recognition = browserRecognition();
    if (sessionRef.current) return;
    if (!Recognition) {
      setStatus("unsupported");
      setError(unsupportedError);
      return;
    }

    const session = createRecognitionSession(Recognition, {
      preview: setPreview,
      fail: (failure) => {
        reset();
        setStatus("error");
        setError(failure);
        emitAudioDiagnostic("speech_recognition.error", {
          errorCode: failure.code,
          isListening: false,
          isRecording: false,
        });
      },
      complete: (transcript) => {
        reset();
        emitAudioDiagnostic("microphone.recording_stopped", {
          isListening: false,
          isRecording: false,
          transcriptLength: transcript.length,
          audioContextState: currentAudioContextState(),
        });
        emitAudioDiagnostic("recognized_transcript.submitted", { transcriptLength: transcript.length });
        onFinalTranscript(transcript);
      },
    });
    sessionRef.current = session;
    isListeningRef.current = true;
    setError(null);
    setStatus("listening");
    session.start();
    if (sessionRef.current === session) {
      emitAudioDiagnostic("microphone.recording_started", {
        isListening: true,
        isRecording: true,
        audioContextState: currentAudioContextState(),
      });
    }
  }, [onFinalTranscript, reset]);

  const toggleListening = useCallback(() => {
    if (sessionRef.current) stopListening();
    else startListening();
  }, [startListening, stopListening]);

  return {
    error,
    preview,
    isListening: status === "listening",
    isListeningNow: () => isListeningRef.current,
    isSupported: status !== "unsupported",
    startListening,
    status,
    stopListening,
    cancelListening,
    toggleListening,
  };
}
