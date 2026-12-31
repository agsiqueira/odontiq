"use client";

import Link from "next/link";
import {
  type RefObject,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
} from "react";

import { InteractionCharacterStage } from "@/components/InteractionCharacterStage";
import { ChevronRight, Clock3, MessagesSquare, Square, Volume2 } from "lucide-react";
import { MentorReview } from "@/components/MentorReview";
import { useMentorSessions, type DebriefOutput, type MentorChatMessage } from "@/components/MentorSessions";
import { buildReview } from "@/lib/mentorReview";
import { cn } from "@/lib/utils";
import { InteractionComposer } from "@/components/InteractionComposer";
import {
  readCompletedEncounterAttempt,
  type CompletedEncounterAttempt,
} from "@/lib/localEncounter";
import { Button } from "@/components/ui/button";
import { useLearnerPreferences, usePlaybackPermission } from "@/hooks/useLearnerPreferences";
import { useMentorSpeechPlayback } from "@/hooks/useMentorSpeechPlayback";
import { useSpeechRecognition } from "@/hooks/useSpeechRecognition";
type DebriefInput = Pick<CompletedEncounterAttempt,
  "caseId" | "attemptId" | "savedAt" | "conversationHistory" | "coveredFacts" |
  "coveredChecklistItems" | "examinationsViewed"
>;

type ChecklistSection = {
  completed: number;
  total: number;
  missed: string[];
  score: number;
};

type DebriefChecklist = {
  patient: ChecklistSection;
  clinical: ChecklistSection;
  overall: number;
};

type DebriefApiResponse =
  | {
      success: true;
      debrief: DebriefOutput;
      checklist: DebriefChecklist;
    }
  | {
      success: false;
      error?: string;
    };

type MentorChatApiResponse =
  | {
      success: true;
      response: string;
    }
  | {
      success: false;
      error?: string;
    };

type MentorGeneratedDebriefProps = {
  patientName: string;
  caseId: string;
  attemptId?: string;
};

const SUGGESTED_QUESTIONS = [
  {
    label: "What did I do well?",
    question: "What did I do well?",
  },
  {
    label: "What could I improve?",
    question: "What should I improve?",
  },
  {
    label: "Diagnosis",
    question: "What diagnosis best fits this case?",
  },
  {
    label: "Next time?",
    question: "What should I do differently next time?",
  },
];

export function MentorGeneratedDebrief({
  caseId,
  attemptId,
  patientName,
}: MentorGeneratedDebriefProps) {
  const [status, setStatus] = useState<
    "loading-summary" | "empty" | "loading-debrief" | "ready" | "error"
  >("loading-summary");
  const [localSummary, setLocalSummary] = useState<DebriefInput | null>(
    null,
  );
  const [debrief, setDebrief] = useState<DebriefOutput | null>(null);
  const [message, setMessage] = useState("");
  const [chatMessages, setChatMessages] = useState<MentorChatMessage[]>([]);
  const [draftQuestion, setDraftQuestion] = useState("");
  const [chatError, setChatError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isRetryingDebrief, setIsRetryingDebrief] = useState(false);
  const debriefRequestIdRef = useRef(0);
  const debriefAbortRef = useRef<AbortController | null>(null);
  const isDebriefRequestActiveRef = useRef(false);
  const chatRequestIdRef = useRef(0);
  const chatAbortRef = useRef<AbortController | null>(null);
  const isSendingRef = useRef(false);
  const spokenOpeningKeyRef = useRef<string | null>(null);
  const mentorVideoRef = useRef<HTMLVideoElement>(null);
  const mentorSpeechPlayback = useMentorSpeechPlayback();
  const mentorAudio = usePlaybackPermission("mentorAudio", mentorSpeechPlayback.stop);
  const savedReportHref =
    localSummary?.caseId === caseId && localSummary.attemptId.trim()
      ? `/reports/${localSummary.caseId}?attemptId=${encodeURIComponent(localSummary.attemptId)}`
      : null;
  const {
    isSpeaking: isMentorSpeaking,
    speak: speakMentorMessage,
  } = mentorSpeechPlayback;

  useEffect(() => {
    const mentorVideo = mentorVideoRef.current;

    if (!mentorVideo) {
      return;
    }

    if (isMentorSpeaking) {
      try {
        mentorVideo.currentTime = 0;
      } catch {
        // Some browsers block seeking until metadata is loaded.
      }

      void mentorVideo.play().catch(() => undefined);
    } else {
      mentorVideo.pause();

      try {
        mentorVideo.currentTime = 0;
      } catch {
        // Keep the current frame if seeking is not available yet.
      }
    }
  }, [isMentorSpeaking]);

  const sessions = useMentorSessions();
  const sessionKey = JSON.stringify([caseId, attemptId]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [showExample, setShowExample] = useState(false);
  const { values } = useLearnerPreferences();
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const review = useMemo(() => localSummary && debrief
    ? buildReview(localSummary.conversationHistory, debrief) : [], [localSummary, debrief]);
  const item = cursor === null ? undefined : review[cursor];
  const filteredMessages = chatMessages.filter(message => message.reviewIndex === item?.index);
  const latest = filteredMessages.at(-1);

  useEffect(() => {
    if (!sessions || !debrief || !localSummary || status !== "ready") return;
    sessions.set(sessionKey, {
      savedAt: localSummary.savedAt, debrief,
      messages: isSending ? chatMessages.slice(0, -1) : chatMessages,
      cursor, example: showExample, draft: draftQuestion,
    });
  }, [sessions, sessionKey, debrief, localSummary, status, chatMessages, isSending, cursor, showExample, draftQuestion]);

  useEffect(() => {
    const view = scrollRef.current;
    if (view) view.scrollTop = latest ? view.scrollHeight : 0;
  }, [latest, cursor, isSending]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      if (!attemptId) {
        setStatus("empty");
        setMessage("Choose a saved consultation from My Cases to open its debrief.");
        return;
      }
      let summary: DebriefInput | null = null;
      try {
        summary = readCompletedEncounterAttempt(caseId, attemptId);
      } catch {
        // Device storage can be blocked. The authenticated read is still available.
      }
      if (!summary?.conversationHistory.length) {
        try {
          summary = await loadSavedAttempt(caseId, attemptId, controller.signal);
        } catch {
          if (!controller.signal.aborted) {
            setStatus("empty");
            setMessage("We couldn’t load this consultation. Check your connection or choose an attempt from My Cases.");
          }
          return;
        }
      }
      if (controller.signal.aborted) return;
      if (!summary || summary.caseId !== caseId || summary.attemptId !== attemptId || !summary.conversationHistory.length) {
        setStatus("empty");
        setMessage("There’s no saved transcript for this attempt. Choose another consultation from My Cases.");
        return;
      }

      setLocalSummary(summary);
      const cached = sessions?.get(sessionKey);
      if (cached && cached.savedAt === summary.savedAt) {
        const restored = buildReview(summary.conversationHistory, cached.debrief);
        const position = cached.cursor !== null && restored[cached.cursor] ? cached.cursor : null;
        spokenOpeningKeyRef.current = sessionKey;
        setDebrief(cached.debrief);
        setCursor(position);
        setShowExample(position !== null && cached.example);
        setDraftQuestion(cached.draft);
        setChatMessages(cached.messages);
        setStatus("ready");
        return;
      }
      const requestId = ++debriefRequestIdRef.current;
      debriefAbortRef.current = controller;
      isDebriefRequestActiveRef.current = true;
      setStatus("loading-debrief");
      void generateDebrief({ summary, controller })
        .then(response => {
          if (controller.signal.aborted || debriefRequestIdRef.current !== requestId) return;
          if (!response.success) throw new Error("debrief_generation_failed");
          setDebrief(response.debrief);
          setStatus("ready");
        })
        .catch(() => {
          if (!controller.signal.aborted && debriefRequestIdRef.current === requestId) setStatus("error");
        })
        .finally(() => {
          if (debriefRequestIdRef.current === requestId) isDebriefRequestActiveRef.current = false;
        });
    };
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      debriefAbortRef.current?.abort();
      chatAbortRef.current?.abort();
    };
  }, [attemptId, caseId, sessionKey, sessions]);

  const retryDebrief = useCallback(async () => {
    if (
      isDebriefRequestActiveRef.current ||
      !localSummary ||
      localSummary.caseId !== caseId ||
      localSummary.conversationHistory.length === 0
    ) {
      return;
    }

    const requestId = debriefRequestIdRef.current + 1;
    const controller = new AbortController();
    debriefRequestIdRef.current = requestId;
    debriefAbortRef.current?.abort();
    debriefAbortRef.current = controller;
    isDebriefRequestActiveRef.current = true;
    setIsRetryingDebrief(true);
    setMessage("");

    try {
      const response = await generateDebrief({
        summary: localSummary,
        controller,
      });
      if (
        controller.signal.aborted ||
        debriefRequestIdRef.current !== requestId
      ) {
        return;
      }
      if (!response.success) {
        setStatus("error");
        return;
      }

      setDebrief(response.debrief);
      setStatus("ready");
    } catch {
      if (
        controller.signal.aborted ||
        debriefRequestIdRef.current !== requestId
      ) {
        return;
      }
      setStatus("error");
    } finally {
      if (debriefRequestIdRef.current === requestId) {
        isDebriefRequestActiveRef.current = false;
        if (!controller.signal.aborted) {
          setIsRetryingDebrief(false);
        }
      }
    }
  }, [caseId, localSummary]);

  const submitQuestion = useCallback(
    async (question: string, fromVoice = false) => {
      const trimmedQuestion = question.trim();

      if (!trimmedQuestion || isSendingRef.current || !debrief || !localSummary) {
        return;
      }

      mentorSpeechPlayback.stop();
      chatAbortRef.current?.abort();

      const requestId = chatRequestIdRef.current + 1;
      const controller = new AbortController();
      const studentMessage: MentorChatMessage = {
        id: `student-${Date.now()}-${requestId}`,
        role: "student",
        reviewIndex: item?.index,
        text: trimmedQuestion,
      };

      chatRequestIdRef.current = requestId;
      chatAbortRef.current = controller;
      isSendingRef.current = true;
      setIsSending(true);
      setChatError("");
      if (!fromVoice) setDraftQuestion("");
      setChatMessages((currentMessages) => [...currentMessages, studentMessage]);

      try {
        const priorMentorMessages = chatMessages.filter(entry => entry.reviewIndex === item?.index).map(({ role, text }) => ({
          role,
          text,
        }));
        const response = await sendMentorQuestion({
          summary: localSummary,
          debrief,
          mentorMessages: priorMentorMessages,
          question: trimmedQuestion,
          reviewIndex: item?.index,
          controller,
        });

        if (controller.signal.aborted || chatRequestIdRef.current !== requestId) {
          return;
        }

        if (!response.success) {
          throw new Error(response.error || "mentor_chat_failed");
        }

        setChatMessages((currentMessages) => [
          ...currentMessages,
          {
            id: `mentor-${Date.now()}-${requestId}`,
            role: "mentor",
            reviewIndex: item?.index,
            text: response.response,
          },
        ]);
        if (mentorAudio()) void speakMentorMessage(response.response);
      } catch (error) {
        if (controller.signal.aborted || chatRequestIdRef.current !== requestId) {
          return;
        }

        setChatMessages(messages => messages.filter(entry => entry.id !== studentMessage.id));
        if (!fromVoice) setDraftQuestion(trimmedQuestion);
        setChatError(
          error instanceof Error
            ? error.message
            : "The mentor could not answer that question. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted && chatRequestIdRef.current === requestId) {
          isSendingRef.current = false;
          setIsSending(false);
        }
      }
    },
    [chatMessages, debrief, item, localSummary, mentorAudio, mentorSpeechPlayback, speakMentorMessage],
  );
  const submitVoiceQuestion = useCallback(
    (transcript: string) => {
      void submitQuestion(transcript, true);
    },
    [submitQuestion],
  );

  const speechRecognition = useSpeechRecognition({
    onFinalTranscript: submitVoiceQuestion,
  });
  const voiceInputMessage = speechRecognition.error?.message;

  useEffect(() => {
    if (status !== "ready" || !debrief || !localSummary) {
      return;
    }

    const openingMessage = debrief.openingMessage || debrief.summary;
    const openingKey = sessionKey;

    if (spokenOpeningKeyRef.current === openingKey) {
      return;
    }

    spokenOpeningKeyRef.current = openingKey;
    if (mentorAudio()) void speakMentorMessage(openingMessage);
  }, [debrief, localSummary, mentorAudio, sessionKey, speakMentorMessage, status]);

  const toggleVoiceInput = () => {
    if (!speechRecognition.isSupported || isSending) {
      return;
    }

    mentorSpeechPlayback.stop();
    speechRecognition.toggleListening();
  };

  const changeReview = (position: number | null) => {
    mentorSpeechPlayback.stop();
    speechRecognition.cancelListening();
    if (isSendingRef.current) {
      chatAbortRef.current?.abort();
      isSendingRef.current = false;
      setIsSending(false);
      setChatMessages(messages => messages.slice(0, -1));
    }
    setChatError("");
    setCursor(position);
    setShowExample(false);
    window.requestAnimationFrame(() => {
      if (position === null) openerRef.current?.focus({ preventScroll: true });
      else panelRef.current?.focus({ preventScroll: true });
    });
  };

  const content = () => {
    if (status === "loading-summary" || status === "loading-debrief") {
      return (
        <div role="status" className="my-auto space-y-4">
          <Clock3 className="size-14 rounded-full bg-blue-50 p-3 text-blue-700" aria-hidden />
          <h2 className="text-2xl font-bold">Preparing your debrief</h2>
          <p className="text-lg leading-relaxed text-slate-600">
            You can open your report now and come back to the mentor when you have time.
          </p>
          <div className="h-2 w-56 rounded-full bg-blue-200 motion-safe:animate-pulse" />
        </div>
      );
    }

    if (status === "empty") {
      return <p role="status" className="my-auto text-lg text-slate-700">{message}</p>;
    }

    if (status === "error" || !debrief || !localSummary) {
      return (
        <section className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-semibold text-red-700">Mentor debrief</p>
          <p className="mt-3 text-sm leading-6 text-red-700">
            {isRetryingDebrief
              ? "OdontIQ is retrying your mentor debrief. Please keep this page open."
              : "The mentor debrief could not be generated. Your encounter and transcript were saved. You can retry the mentor debrief or continue to your saved report without repeating the encounter."}
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {savedReportHref ? (
              <Button asChild>
                <Link href={savedReportHref}>View saved report</Link>
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={isRetryingDebrief}
              onClick={() => void retryDebrief()}
            >
              {isRetryingDebrief
                ? "Retrying mentor debrief…"
                : "Retry mentor debrief"}
            </Button>
            <Button asChild variant="outline">
              <Link href="/home">Return home</Link>
            </Button>
          </div>
        </section>
      );
    }

    const visibleMessages = filteredMessages;
    const opening = debrief.openingMessage || debrief.summary;
    const playbackText = latest?.role === "mentor" ? latest.text :
      item ? (showExample ? item.example : item.coaching) : opening;
    const speaking = isMentorSpeaking || mentorSpeechPlayback.isPreparingSpeech;
    const fontSize = {
      standard: "text-base sm:text-lg lg:text-xl",
      large: "text-lg sm:text-xl lg:text-2xl",
      extra: "text-xl sm:text-2xl lg:text-[1.7rem]",
    }[values.textSize];

    return (
      <>
        <div className="mb-4 flex shrink-0 items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
            <MessagesSquare aria-hidden className="size-6 text-blue-700" />Your mentor
          </h2>
          {values.mentorAudio && (
            <button type="button" disabled={isSending || speechRecognition.isListening}
              className="flex min-h-11 items-center gap-2 rounded-full bg-blue-50 px-4 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
              onClick={() => speaking ? mentorSpeechPlayback.stop() : void speakMentorMessage(playbackText)}>
              {speaking ? <Square className="size-4" aria-hidden /> : <Volume2 className="size-5" aria-hidden />}
              {speaking ? "Stop" : "Listen"}
            </button>
          )}
        </div>

        <div ref={scrollRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-wrap:anywhere] lg:pr-2", fontSize)}>
          {item && cursor !== null ? (
            <div ref={panelRef} tabIndex={-1} className="outline-none" onKeyDown={event => {
              if (event.target === event.currentTarget && event.key === "Escape") changeReview(null);
            }}>
              <MentorReview item={item} at={cursor} count={review.length}
                name={patientName.split(" ")[0]} example={showExample}
                onExample={() => { mentorSpeechPlayback.stop(); setShowExample(value => !value); }}
                onChange={changeReview} />
            </div>
          ) : (
            <>
              <p className="whitespace-pre-wrap leading-relaxed">{opening}</p>
              {review.length > 0 && (
                <button ref={openerRef} type="button" onClick={() => changeReview(0)}
                  className="mt-3 inline-flex min-h-11 items-center gap-2 text-base font-semibold text-blue-700 hover:underline">
                  <MessagesSquare className="size-5" aria-hidden />
                  {review.length === 1 ? "Review this exchange" : "Review key exchanges"}
                  <ChevronRight className="size-5" aria-hidden />
                </button>
              )}
            </>
          )}
          <div role="log" aria-label="Mentor conversation" className="space-y-4 pb-2">
            {visibleMessages.map(entry => (
              <div key={entry.id} className={cn("mt-4 w-fit max-w-[95%] rounded-2xl px-4 py-3",
                entry.role === "student" ? "ml-auto bg-blue-50" : "bg-slate-50")}>
                <span className="mb-1 block text-sm font-semibold text-slate-600">
                  {entry.role === "student" ? "You" : "Your mentor"}
                </span>
                <p className="whitespace-pre-wrap leading-relaxed">{entry.text}</p>
              </div>
            ))}
            {isSending && <p role="status" className="mt-3 text-base text-slate-600">Your mentor is responding…</p>}
          </div>
        </div>

        {!item && !visibleMessages.length && (
          <div className="mt-3 shrink-0 border-t border-slate-200 pt-4">
            <h3 className="font-semibold">Suggested questions</h3>
            <SuggestedQuestions isDisabled={isSending || speechRecognition.isListening} onSelect={submitQuestion} />
          </div>
        )}
        <InteractionComposer
          inlineVoice
          className="mt-3 shrink-0"
          inputClassName="min-h-14 min-w-0 rounded-2xl border-slate-200 bg-slate-50"
          sendButtonClassName="rounded-full bg-blue-700 hover:bg-blue-800"
          value={draftQuestion}
          placeholder={item ? "Ask about this exchange…" : "Ask your mentor a follow-up question…"}
          isSubmitting={isSending}
          isListening={speechRecognition.isListening}
          onCancelVoiceInput={speechRecognition.cancelListening}
          voicePreview={speechRecognition.preview}
          isVoiceSupported={speechRecognition.isSupported}
          errorMessage={chatError ? "The mentor couldn’t answer that question. Please try again." : undefined}
          statusMessage={!chatError ? voiceInputMessage : undefined}
          submitLabel="Send mentor question"
          onChange={setDraftQuestion}
          onSubmit={() => void submitQuestion(draftQuestion)}
          onToggleVoiceInput={toggleVoiceInput}
        />
      </>
    );
  };

  return (
    <section aria-label="Mentor conversation and review"
      className="grid overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_5px_15px_rgba(28,63,102,.06)] lg:h-[clamp(33rem,calc(100dvh-15rem),41rem)] lg:grid-cols-[32%_minmax(0,1fr)]">
      <div className="relative h-36 min-w-0 overflow-hidden bg-gradient-to-b from-[#d6edff] to-[#bae2f8] sm:h-48 lg:h-full">
        <div className="absolute top-[16%] left-1/2 aspect-square w-[122%] -translate-x-1/2 rounded-full bg-[#eaf7ff]" />
        <div className="absolute top-[39%] -left-1/3 aspect-square w-[148%] rounded-full bg-[#d8f0f8]" />
        <MentorCharacter isTalking={isMentorSpeaking} videoRef={mentorVideoRef} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-col p-5 sm:p-7 lg:px-9 lg:py-7">
        {content()}
      </div>
    </section>
  );
}

function MentorCharacter({
  isTalking,
  videoRef,
}: {
  isTalking: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const mentorIdleSrc = "/mentor/idle.png";
  const mentorTalkingSrc = "/mentor/talking.mp4";

  return (
    <div className="pointer-events-none relative flex h-full w-full justify-center bg-transparent">
      <InteractionCharacterStage
        ref={videoRef}
        mode="media"
        idleSrc={mentorIdleSrc}
        talkingSrc={mentorTalkingSrc}
        alt="odontIQ mentor"
        isTalking={isTalking}
        fallback={<MentorPlaceholder />}
        className="z-10 aspect-auto h-full w-full scale-[1.65] border-0 bg-transparent shadow-none lg:scale-[1.22]"
        mediaClassName="object-contain object-center"
      />
    </div>
  );
}

function MentorPlaceholder() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 mx-auto h-full w-24"
    >
      <div className="absolute left-1/2 top-[4%] size-10 -translate-x-1/2 rounded-full bg-[color-mix(in_srgb,var(--color-brand)_16%,#f8f4ef)] shadow-[inset_0_-10px_16px_rgba(0,0,0,0.06)]" />
      <div className="absolute left-1/2 top-[42%] h-[60%] w-24 -translate-x-1/2 rounded-t-[3rem] bg-[var(--color-brand)] shadow-[0_12px_22px_rgba(42,84,92,0.12)]" />
      <div className="absolute left-1/2 top-[49%] h-[45%] w-16 -translate-x-1/2 rounded-t-[2.5rem] bg-white/95" />
      <div className="absolute left-1/2 top-[56%] h-[36%] w-12 -translate-x-1/2 rounded-t-[2rem] bg-[color-mix(in_srgb,var(--color-action)_22%,white)]" />
      <div className="absolute left-1/2 top-[20%] h-1.5 w-6 -translate-x-1/2 rounded-full bg-[var(--color-text-secondary)] opacity-35" />
    </div>
  );
}

function SuggestedQuestions({
  isDisabled,
  onSelect,
}: {
  isDisabled: boolean;
  onSelect: (question: string) => void;
}) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 xl:flex xl:flex-wrap">
      {SUGGESTED_QUESTIONS.map(({ label, question }) => (
        <Button
          key={question}
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-11 rounded-full border-blue-200 bg-blue-50/30 px-3 py-2 text-center text-sm font-semibold whitespace-normal text-blue-700 hover:bg-blue-50"
          disabled={isDisabled}
          onClick={() => void onSelect(question)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

async function loadSavedAttempt(caseId: string, id: string, signal: AbortSignal): Promise<DebriefInput | null> {
  const params = new URLSearchParams({ caseId });
  const response = await fetch("/api/debrief/" + encodeURIComponent(id) + "?" + params, {
    cache: "no-store", signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("attempt_unavailable");
  return response.json();
}

async function generateDebrief({
  summary,
  controller,
}: {
  summary: DebriefInput;
  controller: AbortController;
}): Promise<DebriefApiResponse> {
  const response = await fetch("/api/debrief", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      caseId: summary.caseId,
      conversationHistory: summary.conversationHistory,
      coveredChecklistItems: summary.coveredChecklistItems,
      coveredFacts: summary.coveredFacts,
      examinationsViewed: summary.examinationsViewed,
    }),
    signal: controller.signal,
  });
  const data = (await response.json().catch(() => undefined)) as
    | DebriefApiResponse
    | undefined;

  if (!response.ok || !data) {
    return {
      success: false,
      error: "debrief_request_failed",
    };
  }

  return data;
}

async function sendMentorQuestion({
  summary,
  debrief,
  mentorMessages,
  question,
  reviewIndex,
  controller,
}: {
  summary: DebriefInput;
  debrief: DebriefOutput;
  mentorMessages: Array<{
    role: "student" | "mentor";
    text: string;
  }>;
  question: string;
  reviewIndex?: number;
  controller: AbortController;
}): Promise<MentorChatApiResponse> {
  const response = await fetch("/api/debrief/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      caseId: summary.caseId,
      conversationHistory: summary.conversationHistory,
      debrief: {
        summary: debrief.summary,
        strengths: debrief.strengths,
        missedOrIncompleteAreas: debrief.missedOrIncompleteAreas,
        improvementSuggestions: debrief.improvementSuggestions,
        evidenceNotes: debrief.evidenceNotes,
        cautionFlags: debrief.cautionFlags,
      },
      mentorMessages,
      latestQuestion: question,
      reviewIndex,
      examinationsViewed: summary.examinationsViewed,
      coveredChecklistItems: summary.coveredChecklistItems,
    }),
    signal: controller.signal,
  });
  const data = (await response.json().catch(() => undefined)) as
    | MentorChatApiResponse
    | undefined;

  if (!response.ok || !data) {
    return {
      success: false,
      error: "mentor_chat_request_failed",
    };
  }

  return data;
}
