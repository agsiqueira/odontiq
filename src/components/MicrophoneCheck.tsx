"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { settingsCard } from "@/components/LearnerSettings";

type Status = "idle" | "requesting" | "checking" | "heard" | "quiet" | "denied" | "unavailable";
const messages: Record<Status, string> = {
  idle: "Speak for a few seconds to check your input level.",
  requesting: "Allow microphone access in your browser to start.",
  checking: "Speak now. The check stops after 10 seconds.",
  heard: "Sound detected. Your microphone is working.",
  quiet: "No sound detected. Check your input device and try again.",
  denied: "Allow microphone access in your browser, then try again.",
  unavailable: "Microphone unavailable. Check your device or type your questions instead.",
};

export function MicrophoneCheck() {
  const [status, setStatus] = useState<Status>("idle");
  const [level, setLevel] = useState(0);
  const cancel = useRef<(() => void) | null>(null);
  const active = status === "checking" || status === "requesting";

  useEffect(() => {
    const stop = () => cancel.current?.();
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);

  async function start() {
    if (cancel.current) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      setStatus("unavailable");
      return;
    }

    let context: AudioContext | undefined;
    let stream: MediaStream | undefined;
    let interval: number | undefined;
    let timeout: number | undefined;
    let heard = false;
    let stopped = false;
    function finish(result: Status) {
      if (stopped) return;
      stopped = true;
      cancel.current = null;
      window.clearInterval(interval);
      window.clearTimeout(timeout);
      stream?.getTracks().forEach(track => track.stop());
      void context?.close().catch(() => {});
      setLevel(0);
      setStatus(result);
    }
    cancel.current = () => finish(heard ? "heard" : "idle");
    setStatus("requesting");
    try {
      context = new AudioContext();
      await context.resume();
      if (stopped) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (stopped) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      // Analyse the signal locally without recording or routing it to the speakers.
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      setStatus("checking");
      interval = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const rms = Math.sqrt(energy / samples.length);
        if (rms > 0.01) heard = true;
        setLevel(Math.min(12, Math.round(90 * Math.sqrt(rms))));
      }, 80);
      timeout = window.setTimeout(() => finish(heard ? "heard" : "quiet"), 10000);
    } catch (error) {
      finish(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
    }
  }

  return (
    <section className={settingsCard}>
      <h2 className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
        <Mic aria-hidden className="size-5 text-blue-700" />Microphone check
      </h2>
      <p role="status" className="mt-3 text-sm leading-5 text-slate-600">{messages[status]}</p>
      <div className="my-4 flex gap-1" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={12} aria-valuenow={level}>
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className={`h-3 flex-1 rounded-sm ${i < level ? "bg-emerald-600" : "bg-slate-200"}`} />
        ))}
      </div>
      <button type="button" onClick={() => active ? cancel.current?.() : void start()}
        className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-blue-700 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
        {active && <Square className="size-3 fill-current" aria-hidden />}
        {active ? "Stop check" : "Test microphone"}
      </button>
      <p className="mt-3 text-center text-xs leading-5 text-slate-600">No audio is recorded or sent.</p>
    </section>
  );
}
