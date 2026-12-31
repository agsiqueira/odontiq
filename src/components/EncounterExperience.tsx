"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  Activity,
  ChevronLeft,
  ImageIcon,
  Maximize2,
  Stethoscope,
  X,
} from "lucide-react";

import { QuickSettings } from "@/components/LearnerSettings";
import { usePlaybackPermission } from "@/hooks/useLearnerPreferences";
import { Button } from "@/components/ui/button";
import { AudioDebugPanel } from "@/components/AudioDebugPanel";
import { EncounterKeyboardFocus } from "@/components/EncounterKeyboardFocus";
import { EncounterOnboarding } from "@/components/EncounterOnboarding";
import { InteractionCharacterStage } from "@/components/InteractionCharacterStage";
import { InteractionComposer } from "@/components/InteractionComposer";
import { InteractionConversation } from "@/components/InteractionConversation";
import { InteractionExperienceShell } from "@/components/InteractionExperienceShell";
import { ZoomableExaminationImage } from "@/components/ZoomableExaminationImage";
import type { CaseExamination, OdontIQCase } from "@/lib/cases";
import { shouldShowEncounterOnboarding } from "@/lib/encounterOnboarding";
import {
  createCompletedEncounterAttemptId,
  readEncounterSnapshot,
  removeEncounterSnapshot,
  type CompletedEncounterAttempt,
  type EncounterLifecycleStatus,
  type LocalEncounterSnapshot,
  type MentorInterventionState,
  writeCompletedEncounterAttempt,
  writeEncounterSnapshot,
  writeEncounterSnapshotServerRevision,
} from "@/lib/localEncounter";
import {
  type FacultyRubricEvaluationState,
} from "@/lib/facultyRubric/evaluation/state";
import { createFacultyGenerationAttempt, ensureCanonicalFacultyArtifacts } from "@/lib/facultyRubric/report/clientGeneration";
import { buildEncounterDocument } from "@/lib/encounter/encounterDocumentBuilder";
import { persistCompletedAttemptToServer } from "@/lib/persistence/completedAttemptClient";
import {
  EncounterSyncService,
  type EncounterSyncState,
} from "@/lib/persistence/services/encounterSyncService";
import {
  type ConversationMessage,
  type ConversationRole,
} from "@/lib/conversationEngine";
import {
  detectClinicalChecklistCoverage,
  detectStudentMessageChecklistCoverage,
  type ChecklistCoverageEvidence,
} from "@/lib/checklistCoverage";
import { getMentorGuidanceBullets } from "@/lib/mentorIntervention";
import { useMentorSpeechPlayback } from "@/hooks/useMentorSpeechPlayback";
import { useSpeechRecognition } from "@/hooks/useSpeechRecognition";
import { useSpeechSynthesisPlayback } from "@/hooks/useSpeechSynthesisPlayback";
import { currentAudioContextState, emitAudioDiagnostic } from "@/lib/audioDiagnostics";
import { getAmaraBreathingAnimationPath } from "@/lib/patientAudioPlan";

type EncounterExperienceProps = {
  patientCase: OdontIQCase;
};

type CommunicationMode = "voice" | "text";

type EncounterEntryStatus = "checking" | "onboarding" | "active";

type EncounterPanel = "controls" | "conversation" | "examination" | "viewer";

type EncounterEventType =
  | "student_message_sent"
  | "patient_response_generated"
  | "examination_opened"
  | "examination_viewed"
  | "conversation_opened"
  | "keyboard_mode_used"
  | "voice_placeholder_used"
  | "finish_consultation_clicked"
  | "pause_consultation_clicked";

type EncounterEvent = {
  type: EncounterEventType;
  timestamp: string;
  payload?: Record<string, unknown>;
};

type EncounterState = {
  communicationMode: CommunicationMode;
  activePanel: EncounterPanel;
  selectedExaminationId?: string;
  isSpeaking: boolean;
  isInputFocused: boolean;
  responseError?: string;
  messages: ConversationMessage[];
  coveredFacts: string[];
  coveredChecklistItems: string[];
  coverageEvidence: ChecklistCoverageEvidence[];
  encounterEvents: EncounterEvent[];
};

type EncounterAction =
  | { type: "restoreEncounter"; state: EncounterState }
  | { type: "switchToText" }
  | { type: "switchToVoice" }
  | { type: "openConversation" }
  | { type: "closeConversation" }
  | { type: "openExamination" }
  | { type: "closeExamination" }
  | { type: "openViewer"; examinationId: string }
  | { type: "closeViewerToExamination" }
  | { type: "closeViewerToEncounter" }
  | { type: "startSpeaking" }
  | { type: "stopSpeaking" }
  | { type: "setInputFocused"; focused: boolean }
  | { type: "setResponseError"; error?: string }
  | { type: "appendMessage"; message: ConversationMessage }
  | {
      type: "applyCoverage";
      facts?: string[];
      checklistItemId?: string;
      checklistItemIds?: string[];
      evidence?: ChecklistCoverageEvidence[];
    }
  | { type: "recordEvent"; event: EncounterEvent };

const initialEncounterState: EncounterState = {
  communicationMode: "voice",
  activePanel: "controls",
  isSpeaking: false,
  isInputFocused: false,
  responseError: undefined,
  messages: [],
  coveredFacts: [],
  coveredChecklistItems: [],
  coverageEvidence: [],
  encounterEvents: [],
};

const patientResponseInterruptedMessage =
  "The patient response was interrupted. Your question was saved. Select ‘Retry response’ to try again.";
const patientResponseRetryingMessage =
  "OdontIQ is retrying the patient response. Please keep this page open.";
const patientResponseUnavailableMessage =
  "The patient response could not be requested. Please refresh the page and try again.";

const initialMentorInterventionState: MentorInterventionState = {
  evaluated: false,
  shown: false,
  missingCategories: [],
  guidanceCardVisible: false,
  audioPlayed: false,
};

type ConversationApiResponse =
  | {
      success: true;
      provider: string;
      response: string;
      encounterId: string;
      requestId: string;
      patientMessageId: string;
      selectedQuestionId?: string;
      patientQuestionStateVersion: number;
    }
  | {
      success: false;
      provider?: string;
      error?: string;
    };

type PatientResponseRequestEnvelope = Readonly<{
  encounterId: string;
  caseId: string;
  requestId: string;
  studentMessageId: string;
  userMessage: string;
  message: string;
  conversation: readonly Readonly<ConversationMessage>[];
  coveredChecklistItems: readonly string[];
  submissionSource: "text" | "voice";
}>;

type ServerEncounterResponse = {
  id: string;
  caseId: string;
  status: "ACTIVE" | "COMPLETED";
  version: number;
  createdAt: string;
  updatedAt: string;
};

function appendUnique(currentItems: string[], nextItems: string[] = []) {
  return Array.from(new Set([...currentItems, ...nextItems]));
}

function appendUniqueCoverageEvidence(
  currentItems: ChecklistCoverageEvidence[],
  nextItems: ChecklistCoverageEvidence[] = [],
) {
  const existingKeys = new Set(
    currentItems.map(
      (item) => `${item.checklistItemId}:${item.source}:${item.evidence}`,
    ),
  );
  const newItems = nextItems.filter((item) => {
    const key = `${item.checklistItemId}:${item.source}:${item.evidence}`;

    if (existingKeys.has(key)) {
      return false;
    }

    existingKeys.add(key);
    return true;
  });

  return [...currentItems, ...newItems];
}

function encounterReducer(
  state: EncounterState,
  action: EncounterAction,
): EncounterState {
  switch (action.type) {
    case "restoreEncounter":
      return action.state;
    case "switchToText":
      return {
        ...state,
        communicationMode: "text",
      };
    case "switchToVoice":
      return {
        ...state,
        communicationMode: "voice",
        isInputFocused: false,
      };
    case "openConversation":
      return {
        ...state,
        activePanel: "conversation",
      };
    case "closeConversation":
      return {
        ...state,
        activePanel: "controls",
      };
    case "openExamination":
      return {
        ...state,
        activePanel: "examination",
        selectedExaminationId: undefined,
      };
    case "closeExamination":
      return {
        ...state,
        activePanel: "controls",
        selectedExaminationId: undefined,
      };
    case "openViewer":
      return {
        ...state,
        activePanel: "viewer",
        selectedExaminationId: action.examinationId,
      };
    case "closeViewerToExamination":
      return {
        ...state,
        activePanel: "examination",
        selectedExaminationId: undefined,
      };
    case "closeViewerToEncounter":
      return {
        ...state,
        activePanel: "controls",
        selectedExaminationId: undefined,
      };
    case "startSpeaking":
      return {
        ...state,
        isSpeaking: true,
      };
    case "stopSpeaking":
      return {
        ...state,
        isSpeaking: false,
      };
    case "setInputFocused":
      return {
        ...state,
        isInputFocused: action.focused,
      };
    case "setResponseError":
      return {
        ...state,
        responseError: action.error,
      };
    case "appendMessage":
      return {
        ...state,
        messages: [...state.messages, action.message],
      };
    case "applyCoverage":
      const checklistItemIds = appendUnique(
        action.checklistItemId ? [action.checklistItemId] : [],
        action.checklistItemIds,
      );

      return {
        ...state,
        coveredFacts: appendUnique(state.coveredFacts, action.facts),
        coveredChecklistItems: appendUnique(
          state.coveredChecklistItems,
          checklistItemIds,
        ),
        coverageEvidence: appendUniqueCoverageEvidence(
          state.coverageEvidence,
          action.evidence,
        ),
      };
    case "recordEvent":
      return {
        ...state,
        encounterEvents: [...state.encounterEvents, action.event],
      };
    default:
      return state;
  }
}

export function EncounterExperience({ patientCase }: EncounterExperienceProps) {
  const router = useRouter();
  const [state, dispatch] = useReducer(
    encounterReducer,
    initialEncounterState,
  );
  const [draftQuestion, setDraftQuestion] = useState("");
  const [isPauseDialogOpen, setIsPauseDialogOpen] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [serverEncounterId, setServerEncounterId] = useState<string>();
  const [encounterSyncError, setEncounterSyncError] = useState<string>();
  const [isSyncingEncounter, setIsSyncingEncounter] = useState(false);
  const [entryStatus, setEntryStatus] =
    useState<EncounterEntryStatus>("checking");
  const [entryError, setEntryError] = useState<string>();
  const [entryCheckSequence, setEntryCheckSequence] = useState(0);
  const [encounterSyncStatus, setEncounterSyncStatus] =
    useState<EncounterSyncState["status"]>("idle");
  const [mentorIntervention, setMentorIntervention] =
    useState<MentorInterventionState>(initialMentorInterventionState);
  const [facultyRubricEvaluation, setFacultyRubricEvaluation] =
    useState<FacultyRubricEvaluationState>();
  const [failedPatientResponseRequest, setFailedPatientResponseRequest] =
    useState<PatientResponseRequestEnvelope | null>(null);
  const [isRetryingPatientResponse, setIsRetryingPatientResponse] =
    useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const voiceSubmitRef = useRef<(transcript: string) => void>(() => {});
  const keepFocusedModeForExamination = useRef(false);
  const fullViewportHeight = useRef(0);
  const messageSequence = useRef(0);
  const responseTimer = useRef<number | null>(null);
  const talkingVideoRef = useRef<HTMLVideoElement>(null);
  const encounterCreatedAt = useRef<string | null>(null);
  const accumulatedActiveMs = useRef(0);
  const accumulatedPausedMs = useRef(0);
  const activeSegmentStartedAt = useRef<number | null>(null);
  const lastSnapshotStatus = useRef<"in-progress" | "paused" | "completed">("in-progress");
  const hasRestoredSnapshot = useRef(false);
  const isCompletingRef = useRef(false);
  const isSyncingEncounterRef = useRef(false);
  const startRequestedRef = useRef(false);
  const patientResponseRequestActiveRef = useRef(false);
  const patientResponseRequestSequenceRef = useRef(0);
  const patientResponseAbortRef = useRef<AbortController | null>(null);
  const knownMessageIdsRef = useRef(new Set<string>());
  const serverEncounterRevisionRef = useRef(1);
  const encounterSyncServiceRef = useRef<EncounterSyncService | undefined>(
    undefined,
  );
  const isInputFocused = state.isInputFocused;
  const isTypingMode = isInputFocused;
  const isExaminationSheetOpen = state.activePanel === "examination";
  const speechPlayback = useSpeechSynthesisPlayback({
    caseId: patientCase.id,
  });
  const patientAudio = usePlaybackPermission("patientAudio", speechPlayback.stop);
  const mentorSpeechPlayback = useMentorSpeechPlayback();
  const isGeneratingPatientResponse = state.isSpeaking;
  const isPatientSpeechSegmentActive = speechPlayback.isSpeechSegmentActive;
  const isAmaraBreathingEffectActive =
    patientCase.id === "case-01" && speechPlayback.isBreathingEffectActive;
  const amaraBreathingAnimationSrc = patientCase.id === "case-01"
    ? getAmaraBreathingAnimationPath(speechPlayback.activeEffectId)
    : undefined;
  const selectedExamination = patientCase.assets.examinations.find(
    (examination) => examination.id === state.selectedExaminationId,
  );
  const orderedExaminations = [...patientCase.assets.examinations].sort(
    (first, second) => {
      if (first.id === "vital-signs") return -1;
      if (second.id === "vital-signs") return 1;
      return 0;
    },
  );
  const isConversationOpen = true;

  const handleFinalVoiceTranscript = useCallback((transcript: string) => {
    emitAudioDiagnostic("recognized_transcript.submitted_to_encounter", {
      transcriptLength: transcript.trim().length,
      source: "voice",
    });
    voiceSubmitRef.current(transcript);
  }, []);

  const speechRecognition = useSpeechRecognition({
    onFinalTranscript: handleFinalVoiceTranscript,
  });
  const voiceInputMessage = speechRecognition.error?.message;

  useEffect(() => {
    knownMessageIdsRef.current = new Set(
      state.messages.map((message) => message.id),
    );
  }, [state.messages]);

  useEffect(() => {
    const talkingVideo = talkingVideoRef.current;

    if (!talkingVideo) {
      return;
    }

    if (isPatientSpeechSegmentActive) {
      emitAudioDiagnostic("speaking_animation.video_start_requested", {
        isSpeaking: true,
        audioContextState: currentAudioContextState(),
      });
      try {
        talkingVideo.currentTime = 0;
      } catch {
        // Some browsers block seeking until metadata is loaded.
      }

      void talkingVideo.play().then(() => {
        emitAudioDiagnostic("speaking_animation.video_started", { isSpeaking: true });
      }).catch((error: unknown) => {
        emitAudioDiagnostic("speaking_animation.video_start_rejected", {
          isSpeaking: true,
          errorName: error instanceof Error ? error.name : typeof error,
        });
      });
    } else {
      talkingVideo.pause();
      emitAudioDiagnostic("speaking_animation.video_stopped", { isSpeaking: false });

      try {
        talkingVideo.currentTime = 0;
      } catch {
        // Keep the current frame if seeking is not available yet.
      }
    }
  }, [isPatientSpeechSegmentActive]);

  const createConversationMessage = (
    role: ConversationRole,
    text: string,
  ): ConversationMessage => {
    messageSequence.current += 1;

    return {
      id: `${patientCase.id}-${Date.now()}-${messageSequence.current}`,
      role,
      text,
      timestamp: new Date().toISOString(),
    };
  };

  const createEncounterEvent = (
    type: EncounterEventType,
    payload?: Record<string, unknown>,
  ): EncounterEvent => ({
    type,
    timestamp: new Date().toISOString(),
    payload,
  });

  const getViewedExaminationIds = useCallback(
    (events: EncounterEvent[]) =>
      appendUnique(
        [],
        events
          .filter((event) => event.type === "examination_viewed")
          .map((event) => event.payload?.examinationId)
          .filter((examinationId): examinationId is string =>
            typeof examinationId === "string",
          ),
      ),
    [],
  );

  const getActiveDurationMs = useCallback(() => {
    const now = Date.now();
    const segmentStartedAt = activeSegmentStartedAt.current ?? now;

    return accumulatedActiveMs.current + (now - segmentStartedAt);
  }, []);

  const buildEncounterSnapshot = useCallback(
    (
      lifecycleStatus: Extract<
        EncounterLifecycleStatus,
        "in-progress" | "paused"
      >,
      options: {
        encounterState?: EncounterState;
        draft?: string;
        extraEvents?: EncounterEvent[];
        mentorInterventionState?: MentorInterventionState;
        facultyRubricEvaluationState?: FacultyRubricEvaluationState;
        timestamp?: string;
      } = {},
    ): LocalEncounterSnapshot => {
      const snapshotState = options.encounterState ?? state;
      const encounterEvents = [
        ...snapshotState.encounterEvents,
        ...(options.extraEvents ?? []),
      ];
      const nowIso = options.timestamp ?? new Date().toISOString();
      const activeDurationMs = getActiveDurationMs();

      return {
        caseId: patientCase.id,
        serverEncounterId,
        serverEncounterRevision: serverEncounterRevisionRef.current,
        conversationHistory: snapshotState.messages,
        coveredFacts: snapshotState.coveredFacts,
        coveredChecklistItems: snapshotState.coveredChecklistItems,
        coverageEvidence: snapshotState.coverageEvidence,
        encounterEvents,
        examinationsViewed: getViewedExaminationIds(encounterEvents),
        savedAt: nowIso,
        lifecycleStatus,
        activeDurationMs,
        pausedDurationMs: accumulatedPausedMs.current,
        currentView: {
          communicationMode: snapshotState.communicationMode,
          activePanel: snapshotState.activePanel,
          selectedExaminationId: snapshotState.selectedExaminationId,
          isInputFocused: snapshotState.isInputFocused,
        },
        draftQuestion: options.draft ?? draftQuestion,
        mentorIntervention:
          options.mentorInterventionState ?? mentorIntervention,
        facultyRubricEvaluation:
          options.facultyRubricEvaluationState ?? facultyRubricEvaluation,
        timers: {
          activeDurationMs,
          pausedDurationMs: accumulatedPausedMs.current,
          activeSegmentStartedAt:
            lifecycleStatus === "in-progress" && activeSegmentStartedAt.current
              ? new Date(activeSegmentStartedAt.current).toISOString()
              : undefined,
          pausedAt: lifecycleStatus === "paused" ? nowIso : undefined,
        },
        metadata: {
          createdAt: encounterCreatedAt.current ?? nowIso,
          updatedAt: nowIso,
        },
      };
    },
    [
      draftQuestion,
      getActiveDurationMs,
      getViewedExaminationIds,
      facultyRubricEvaluation,
      mentorIntervention,
      patientCase.id,
      serverEncounterId,
      state,
    ],
  );

  const saveEncounterSnapshot = useCallback(
    (
      lifecycleStatus: Extract<
        EncounterLifecycleStatus,
        "in-progress" | "paused"
      >,
      options: {
        encounterState?: EncounterState;
        draft?: string;
        extraEvents?: EncounterEvent[];
        mentorInterventionState?: MentorInterventionState;
        facultyRubricEvaluationState?: FacultyRubricEvaluationState;
        timestamp?: string;
      } = {},
    ) => {
      writeEncounterSnapshot(
        buildEncounterSnapshot(lifecycleStatus, {
          encounterState: options.encounterState,
          draft: options.draft,
          extraEvents: options.extraEvents,
          mentorInterventionState: options.mentorInterventionState,
          facultyRubricEvaluationState:
            options.facultyRubricEvaluationState,
          timestamp: options.timestamp,
        }),
      );
      lastSnapshotStatus.current = lifecycleStatus;
    },
    [buildEncounterSnapshot],
  );

  const handleEncounterSyncState = useCallback((syncState: EncounterSyncState) => {
    serverEncounterRevisionRef.current = syncState.revision;
    setEncounterSyncStatus(syncState.status);
    if (syncState.status === "conflict") {
      setEncounterSyncError(
        "This encounter changed on the server. Your local work is preserved and was not overwritten.",
      );
    } else if (syncState.status === "network-error") {
      setEncounterSyncError(
        "Encounter sync was interrupted. Your work is saved locally.",
      );
    } else if (syncState.status === "synced") {
      setEncounterSyncError(undefined);
    }
  }, []);

  const syncServerEncounter = useCallback(async () => {
    if (isSyncingEncounterRef.current) return false;
    isSyncingEncounterRef.current = true;
    setIsSyncingEncounter(true);
    setEncounterSyncError(undefined);

    try {
      const response = await fetch("/api/encounters/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId: patientCase.id }),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok || !isServerEncounterResponse(payload)) {
        throw new Error("encounter_sync_failed");
      }
      const cachedSnapshot = readEncounterSnapshot(patientCase.id);
      const initialRevision =
        cachedSnapshot?.serverEncounterId === payload.id &&
        typeof cachedSnapshot.serverEncounterRevision === "number"
          ? cachedSnapshot.serverEncounterRevision
          : payload.version;
      encounterSyncServiceRef.current?.destroy();
      const syncService = new EncounterSyncService({
        encounterId: payload.id,
        revision: initialRevision,
        onStateChange: (syncState) => {
          handleEncounterSyncState(syncState);
          writeEncounterSnapshotServerRevision(
            patientCase.id,
            payload.id,
            syncState.revision,
          );
        },
      });
      encounterSyncServiceRef.current = syncService;
      serverEncounterRevisionRef.current = initialRevision;
      setServerEncounterId(payload.id);
      if (!cachedSnapshot) {
        const serverDocument = await syncService.load();
        if (serverDocument) {
          encounterCreatedAt.current = serverDocument.createdAt;
          accumulatedActiveMs.current = serverDocument.timing.activeDurationMs;
          accumulatedPausedMs.current = serverDocument.timing.pausedDurationMs;
          activeSegmentStartedAt.current = Date.now();
          messageSequence.current = serverDocument.messages.length;
          dispatch({
            type: "restoreEncounter",
            state: {
              communicationMode: "voice",
              activePanel: "controls",
              isSpeaking: false,
              isInputFocused: false,
              responseError: undefined,
              messages: serverDocument.messages,
              coveredFacts: serverDocument.disclosedFacts,
              coveredChecklistItems: serverDocument.checklistCoverage.itemIds,
              coverageEvidence: serverDocument.checklistCoverage.evidence,
              encounterEvents:
                serverDocument.lifecycleEvents as EncounterEvent[],
            },
          });
        }
      }
      return true;
    } catch {
      setEncounterSyncError(
        "Encounter sync was interrupted. Your work is saved locally.",
      );
      return false;
    } finally {
      isSyncingEncounterRef.current = false;
      setIsSyncingEncounter(false);
    }
  }, [handleEncounterSyncState, patientCase.id]);

  useEffect(() => {
    let cancelled = false;

    const prepareEncounterEntry = async () => {
      setEntryError(undefined);
      const hasLocalSnapshot = Boolean(readEncounterSnapshot(patientCase.id));
      if (hasLocalSnapshot) {
        if (!cancelled) setEntryStatus("active");
        if (!cancelled) void syncServerEncounter();
        return;
      }

      try {
        const response = await fetch("/api/home/progression");
        if (!response.ok) throw new Error("progression_unavailable");
        const payload = (await response.json()) as {
          activeEncounters?: Array<{ caseId?: unknown }>;
        };
        const hasActiveServerEncounter = (payload.activeEncounters ?? []).some(
          (encounter) => encounter.caseId === patientCase.id,
        );
        if (cancelled) return;
        if (
          shouldShowEncounterOnboarding({
            hasLocalSnapshot,
            hasActiveServerEncounter,
          })
        ) {
          setEntryStatus("onboarding");
        } else {
          setEntryStatus("active");
          void syncServerEncounter();
        }
      } catch {
        if (!cancelled) {
          setEntryError(
            "We couldn't check this encounter. Check your connection and try again.",
          );
        }
      }
    };

    void prepareEncounterEntry();
    return () => {
      cancelled = true;
    };
  }, [entryCheckSequence, patientCase.id, syncServerEncounter]);

  useEffect(() => {
    return () => encounterSyncServiceRef.current?.destroy();
  }, []);

  const saveLocalEncounterSummary = (
    finishEvent: EncounterEvent,
    attemptId: string,
  ) => {
    const encounterEvents = [...state.encounterEvents, finishEvent];
    const completedAt = finishEvent.timestamp;
    const localSummary: CompletedEncounterAttempt = {
      attemptId,
      caseId: patientCase.id,
      serverEncounterId,
      serverEncounterRevision: serverEncounterRevisionRef.current,
      conversationHistory: state.messages,
      coveredFacts: state.coveredFacts,
      coveredChecklistItems: state.coveredChecklistItems,
      coverageEvidence: state.coverageEvidence,
      encounterEvents,
      examinationsViewed: getViewedExaminationIds(encounterEvents),
      savedAt: completedAt,
      lifecycleStatus: "completed",
      activeDurationMs: getActiveDurationMs(),
      pausedDurationMs: accumulatedPausedMs.current,
      facultyRubricEvaluation: undefined,
      facultyRubricScore: undefined,
      facultyReport: undefined,
      facultyReportGeneration: createFacultyGenerationAttempt("pending"),
      metadata: {
        createdAt: encounterCreatedAt.current ?? completedAt,
        updatedAt: completedAt,
        completedAt,
      },
      persistence: {
        status: "pending-sync",
        attempts: 0,
        updatedAt: completedAt,
      },
    };

    const encounterDocument = buildEncounterDocument({
      serverEncounterId,
      caseId: patientCase.id,
      attemptId: localSummary.attemptId,
      encounterVersion: serverEncounterRevisionRef.current,
      messages: state.messages,
      examinationIds: localSummary.examinationsViewed,
      lifecycleEvents: encounterEvents,
      disclosedFacts: state.coveredFacts,
      coveredChecklistItemIds: state.coveredChecklistItems,
      coverageEvidence: state.coverageEvidence,
      activeDurationMs: localSummary.activeDurationMs,
      pausedDurationMs: localSummary.pausedDurationMs,
      startedAt: encounterCreatedAt.current ?? undefined,
      completedAt,
      createdAt: localSummary.metadata?.createdAt ?? completedAt,
      updatedAt: completedAt,
    });

    writeCompletedEncounterAttempt(localSummary);
    void persistCompletedAttemptToServer(localSummary).catch(() => {
      // The local completed-attempt cache remains available for a later retry.
    });
    if (process.env.NODE_ENV !== "production") {
      console.info("Canonical faculty completion persistence diagnostics.", {
        caseId: patientCase.id,
        evaluationStatus: "pending",
        evaluationCount: 0,
        scoreGenerated: false,
        reportConstructed: false,
        persistenceSucceeded: true,
        encounterDocumentSchemaVersion: encounterDocument.schemaVersion,
      });
    }
    // The mentor page can take longer to load than the autosave delay.
    lastSnapshotStatus.current = "completed";
    removeEncounterSnapshot(patientCase.id);
    return localSummary;
  };

  useEffect(() => {
    if (entryStatus !== "active") return;
    const timer = window.setTimeout(() => {
      const snapshot = readEncounterSnapshot(patientCase.id);

      if (!snapshot) {
        hasRestoredSnapshot.current = true;
        encounterCreatedAt.current = new Date().toISOString();
        activeSegmentStartedAt.current = Date.now();
        return;
      }

      if (snapshot.serverEncounterId) {
        setServerEncounterId(snapshot.serverEncounterId);
      }
      if (typeof snapshot.serverEncounterRevision === "number") {
        serverEncounterRevisionRef.current = snapshot.serverEncounterRevision;
      }
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const pausedAt = snapshot.timers.pausedAt
        ? Date.parse(snapshot.timers.pausedAt)
        : NaN;
      const additionalPausedMs =
        snapshot.lifecycleStatus === "paused" && Number.isFinite(pausedAt)
          ? Math.max(0, now - pausedAt)
          : 0;

      encounterCreatedAt.current = snapshot.metadata.createdAt ?? nowIso;
      accumulatedActiveMs.current =
        snapshot.timers.activeDurationMs ?? snapshot.activeDurationMs ?? 0;
      accumulatedPausedMs.current =
        (snapshot.timers.pausedDurationMs ?? snapshot.pausedDurationMs ?? 0) +
        additionalPausedMs;
      activeSegmentStartedAt.current = now;
      messageSequence.current = snapshot.conversationHistory.length;
      lastSnapshotStatus.current = "in-progress";

      dispatch({
        type: "restoreEncounter",
        state: {
          communicationMode: snapshot.currentView.communicationMode,
          activePanel: snapshot.currentView.activePanel,
          selectedExaminationId: snapshot.currentView.selectedExaminationId,
          isSpeaking: false,
          isInputFocused: snapshot.currentView.isInputFocused ?? false,
          responseError: undefined,
          messages: snapshot.conversationHistory,
          coveredFacts: snapshot.coveredFacts,
          coveredChecklistItems: snapshot.coveredChecklistItems,
          coverageEvidence: snapshot.coverageEvidence ?? [],
          encounterEvents: snapshot.encounterEvents as EncounterEvent[],
        },
      });
      setDraftQuestion(snapshot.draftQuestion ?? "");
      setMentorIntervention(
        snapshot.mentorIntervention ?? initialMentorInterventionState,
      );
      setFacultyRubricEvaluation(snapshot.facultyRubricEvaluation);
      writeEncounterSnapshot({
        ...snapshot,
        lifecycleStatus: "in-progress",
        savedAt: nowIso,
        pausedDurationMs: accumulatedPausedMs.current,
        timers: {
          activeDurationMs: accumulatedActiveMs.current,
          pausedDurationMs: accumulatedPausedMs.current,
          activeSegmentStartedAt: nowIso,
        },
        metadata: {
          ...snapshot.metadata,
          updatedAt: nowIso,
          resumedAt: nowIso,
        },
      });
      hasRestoredSnapshot.current = true;
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [entryStatus, patientCase.id]);

  useEffect(() => {
    if (!hasRestoredSnapshot.current) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (lastSnapshotStatus.current !== "in-progress") {
        return;
      }

      saveEncounterSnapshot("in-progress");
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [draftQuestion, saveEncounterSnapshot, state]);

  useEffect(() => {
    if (!serverEncounterId || !hasRestoredSnapshot.current) return;
    const timer = window.setTimeout(() => {
      // Completion flushes the final document itself, including its attempt ID.
      if (isCompletingRef.current) return;
      const updatedAt = new Date().toISOString();
      encounterSyncServiceRef.current?.schedule(
        buildEncounterDocument({
          serverEncounterId,
          caseId: patientCase.id,
          encounterVersion: serverEncounterRevisionRef.current,
          messages: state.messages,
          examinationIds: getViewedExaminationIds(state.encounterEvents),
          lifecycleEvents: state.encounterEvents,
          disclosedFacts: state.coveredFacts,
          coveredChecklistItemIds: state.coveredChecklistItems,
          coverageEvidence: state.coverageEvidence,
          activeDurationMs: getActiveDurationMs(),
          pausedDurationMs: accumulatedPausedMs.current,
          startedAt: encounterCreatedAt.current ?? undefined,
          createdAt: encounterCreatedAt.current ?? updatedAt,
          updatedAt,
        }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    getActiveDurationMs,
    getViewedExaminationIds,
    patientCase.id,
    serverEncounterId,
    state.coverageEvidence,
    state.coveredChecklistItems,
    state.coveredFacts,
    state.encounterEvents,
    state.messages,
  ]);

  const acceptPatientResponse = (
    envelope: PatientResponseRequestEnvelope,
    data: Extract<ConversationApiResponse, { success: true }>,
  ) => {
    if (knownMessageIdsRef.current.has(data.patientMessageId)) return;

    const patientConversationMessage: ConversationMessage = {
      id: data.patientMessageId,
      role: "patient",
      text: data.response,
      timestamp: new Date().toISOString(),
    };
    knownMessageIdsRef.current.add(patientConversationMessage.id);
    dispatch({ type: "appendMessage", message: patientConversationMessage });
    const patientTurnIndex = state.messages.filter(
      (message) => message.role === "patient",
    ).length;
    if (patientAudio()) speechPlayback.speak(patientConversationMessage.text, patientTurnIndex);
    dispatch({
      type: "recordEvent",
      event: createEncounterEvent("patient_response_generated", {
        messageId: patientConversationMessage.id,
        provider: data.provider,
        encounterId: envelope.encounterId,
      }),
    });
  };

  const executePatientResponseRequest = async (
    envelope: PatientResponseRequestEnvelope,
    isRetry: boolean,
    requestAlreadyClaimed = false,
  ) => {
    if (!requestAlreadyClaimed) {
      if (patientResponseRequestActiveRef.current) return;
      patientResponseRequestActiveRef.current = true;
    }
    const requestSequence = patientResponseRequestSequenceRef.current + 1;
    const controller = new AbortController();
    patientResponseRequestSequenceRef.current = requestSequence;
    patientResponseAbortRef.current?.abort();
    patientResponseAbortRef.current = controller;
    if (isRetry) setIsRetryingPatientResponse(true);
    dispatch({ type: "setResponseError", error: undefined });
    dispatch({ type: "startSpeaking" });

    try {
      const result = await requestPatientResponse(envelope, controller.signal);
      if (
        controller.signal.aborted ||
        patientResponseRequestSequenceRef.current !== requestSequence
      ) {
        return;
      }

      emitAudioDiagnostic("patient_response.received", {
        submissionSource: envelope.submissionSource,
        httpStatus: result.httpStatus,
        ok: result.kind === "success",
        responseId:
          result.kind === "success" ? result.data.patientMessageId : "invalid",
        isListening: speechRecognition.isListeningNow(),
        isSpeaking: speechPlayback.isSpeaking,
        audioContextState: currentAudioContextState(),
      });

      if (result.kind === "success") {
        acceptPatientResponse(envelope, result.data);
        setFailedPatientResponseRequest(null);
        dispatch({ type: "setResponseError", error: undefined });
      } else if (result.kind === "retryable") {
        setFailedPatientResponseRequest(envelope);
        dispatch({
          type: "setResponseError",
          error: patientResponseInterruptedMessage,
        });
      } else {
        setFailedPatientResponseRequest(null);
        dispatch({
          type: "setResponseError",
          error: patientResponseUnavailableMessage,
        });
      }
    } finally {
      if (patientResponseRequestSequenceRef.current === requestSequence) {
        patientResponseRequestActiveRef.current = false;
        if (!controller.signal.aborted) {
          setIsRetryingPatientResponse(false);
          dispatch({ type: "stopSpeaking" });
        }
      }
    }
  };

  const submitStudentMessage = async (
    studentMessage: string,
    submissionSource: "text" | "voice" = "text",
  ) => {
    const text = studentMessage.trim();

    if (
      !text ||
      isGeneratingPatientResponse ||
      patientResponseRequestActiveRef.current ||
      !serverEncounterId
    ) {
      return;
    }
    patientResponseRequestActiveRef.current = true;

    if (submissionSource === "text" && patientAudio()) {
      speechPlayback.primePlayback();
    }

    if (speechPlayback.isSpeaking) {
      speechPlayback.stop();
    }

    if (mentorSpeechPlayback.isSpeaking) {
      mentorSpeechPlayback.stop();
    }

    const studentConversationMessage = createConversationMessage(
      "student",
      text,
    );
    const conversationHistory = state.messages;
    const coverageResult = detectStudentMessageChecklistCoverage({
      caseData: patientCase,
      latestStudentMessage: text,
      existingCoveredChecklistIds: state.coveredChecklistItems,
      timestamp: studentConversationMessage.timestamp,
    });
    const coveredChecklistItemsForRequest = appendUnique(
      state.coveredChecklistItems,
      coverageResult.newlyCoveredChecklistIds,
    );
    const requestEnvelope = freezePatientResponseRequest({
      encounterId: serverEncounterId,
      caseId: patientCase.id,
      requestId: `${studentConversationMessage.id}-response`,
      studentMessageId: studentConversationMessage.id,
      userMessage: text,
      message: text,
      conversation: conversationHistory,
      coveredChecklistItems: coveredChecklistItemsForRequest,
      submissionSource,
    });
    knownMessageIdsRef.current.add(studentConversationMessage.id);
    setFailedPatientResponseRequest(null);

    dispatch({
      type: "appendMessage",
      message: studentConversationMessage,
    });
    if (coverageResult.newlyCoveredChecklistIds.length > 0) {
      dispatch({
        type: "applyCoverage",
        checklistItemIds: coverageResult.newlyCoveredChecklistIds,
        evidence: coverageResult.evidence,
      });
    }
    dispatch({ type: "setResponseError", error: undefined });
    dispatch({
      type: "recordEvent",
      event: createEncounterEvent("student_message_sent", {
        messageId: studentConversationMessage.id,
        role: studentConversationMessage.role,
        text,
        checklistCoverage: coverageResult.evidence,
      }),
    });
    if (responseTimer.current) {
      window.clearTimeout(responseTimer.current);
      responseTimer.current = null;
    }

    await executePatientResponseRequest(requestEnvelope, false, true);
  };

  const retryPatientResponse = async () => {
    if (!failedPatientResponseRequest) return;
    speechRecognition.cancelListening();
    await executePatientResponseRequest(failedPatientResponseRequest, true);
  };

  const toggleVoiceInput = () => {
    if (!speechRecognition.isSupported || isCompletingRef.current || !serverEncounterId) {
      return;
    }

    if (patientAudio()) speechPlayback.primePlayback();

    if (speechPlayback.isSpeaking) {
      speechPlayback.stop();
    }

    if (mentorSpeechPlayback.isSpeaking) {
      mentorSpeechPlayback.stop();
    }

    dispatch({
      type: "recordEvent",
      event: createEncounterEvent("voice_placeholder_used", {
        action: speechRecognition.isListening ? "stop" : "start",
      }),
    });
    speechRecognition.toggleListening();
  };

  useEffect(() => {
    voiceSubmitRef.current = (transcript: string) => {
      void submitStudentMessage(transcript, "voice");
    };
  });

  const openExaminationSheet = () => {
    if (isInputFocused) {
      keepFocusedModeForExamination.current = true;
    }

    dispatch({ type: "openExamination" });
    dispatch({
      type: "recordEvent",
      event: createEncounterEvent("examination_opened"),
    });
  };

  const closeExaminationSheet = () => {
    dispatch({ type: "closeExamination" });

    if (keepFocusedModeForExamination.current) {
      keepFocusedModeForExamination.current = false;
      dispatch({ type: "setInputFocused", focused: true });
      requestAnimationFrame(() => {
        inputRef.current?.focus({ preventScroll: true });
      });
    }
  };

  const viewExamination = (
    examination: (typeof orderedExaminations)[number],
    openViewer = true,
  ) => {
    const examinationViewedEvent = createEncounterEvent(
      "examination_viewed",
      {
        examinationId: examination.id,
        label: examination.label,
        caseId: patientCase.id,
        action: "viewed",
      },
    );
    const encounterEvents = [
      ...state.encounterEvents,
      examinationViewedEvent,
    ];
    const clinicalCoverageResult =
      detectClinicalChecklistCoverage({
        caseData: patientCase,
        encounterEvents,
        examinationsViewed:
          getViewedExaminationIds(encounterEvents),
        existingCoveredChecklistIds:
          state.coveredChecklistItems,
      });

    if (openViewer) {
      dispatch({ type: "openViewer", examinationId: examination.id });
    }
    dispatch({
      type: "recordEvent",
      event: examinationViewedEvent,
    });
    if (
      clinicalCoverageResult.newlyCoveredChecklistIds.length > 0
    ) {
      dispatch({
        type: "applyCoverage",
        checklistItemIds:
          clinicalCoverageResult.newlyCoveredChecklistIds,
        evidence: clinicalCoverageResult.evidence,
      });
    }
  };

  const closeViewerToEncounter = () => {
    dispatch({ type: "closeViewerToEncounter" });

    if (keepFocusedModeForExamination.current) {
      keepFocusedModeForExamination.current = false;
      dispatch({ type: "setInputFocused", focused: true });
      requestAnimationFrame(() => {
        inputRef.current?.focus({ preventScroll: true });
      });
    }
  };

  useEffect(() => {
    const visualViewport = window.visualViewport;

    const getViewportHeight = () =>
      visualViewport?.height ?? window.innerHeight;

    fullViewportHeight.current = Math.max(
      fullViewportHeight.current,
      getViewportHeight(),
    );

    const clearFocusedTypingIfKeyboardClosed = () => {
      const currentHeight = getViewportHeight();

      fullViewportHeight.current = Math.max(
        fullViewportHeight.current,
        currentHeight,
      );

      const keyboardClosed =
        currentHeight >= fullViewportHeight.current - 48;

      if (
        isTypingMode &&
        isInputFocused &&
        keyboardClosed &&
        !keepFocusedModeForExamination.current
      ) {
        dispatch({ type: "setInputFocused", focused: false });
      }
    };

    window.addEventListener("resize", clearFocusedTypingIfKeyboardClosed);
    visualViewport?.addEventListener(
      "resize",
      clearFocusedTypingIfKeyboardClosed,
    );

    return () => {
      window.removeEventListener("resize", clearFocusedTypingIfKeyboardClosed);
      visualViewport?.removeEventListener(
        "resize",
        clearFocusedTypingIfKeyboardClosed,
      );
    };
  }, [isInputFocused, isTypingMode]);

  useEffect(() => {
    return () => {
      if (responseTimer.current) {
        window.clearTimeout(responseTimer.current);
      }
      patientResponseAbortRef.current?.abort();
    };
  }, []);

  const requestPauseConsultation = () => {
    speechRecognition.cancelListening();
    setIsPauseDialogOpen(true);
  };

  const continueConsultation = () => {
    setIsPauseDialogOpen(false);
  };

  const pauseAndExit = (mentorInterventionOverride?: MentorInterventionState) => {
    const pauseEvent = createEncounterEvent("pause_consultation_clicked", {
      coveredFacts: state.coveredFacts,
      coveredChecklistItems: state.coveredChecklistItems,
      coverageEvidence: state.coverageEvidence,
      mentorIntervention:
        mentorInterventionOverride ?? mentorIntervention,
    });

    if (speechPlayback.isSpeaking) {
      speechPlayback.stop();
    }

    if (mentorSpeechPlayback.isSpeaking) {
      mentorSpeechPlayback.stop();
    }

    speechRecognition.cancelListening();

    accumulatedActiveMs.current = getActiveDurationMs();
    activeSegmentStartedAt.current = Date.now();
    saveEncounterSnapshot("paused", {
      extraEvents: [pauseEvent],
      mentorInterventionState:
        mentorInterventionOverride ?? mentorIntervention,
      timestamp: pauseEvent.timestamp,
    });
    setIsPauseDialogOpen(false);
    router.push("/home");
  };

  const completeConsultation = async () => {
    // A resumed transcript can render before its server sync service is ready.
    // Do not treat that brief interval as an offline completion.
    if (isCompletingRef.current || isSyncingEncounterRef.current || patientResponseRequestActiveRef.current) {
      return;
    }
    isCompletingRef.current = true;
    setIsCompleting(true);

    const finishEvent = createEncounterEvent("finish_consultation_clicked", {
      coveredFacts: state.coveredFacts,
      coveredChecklistItems: state.coveredChecklistItems,
      coverageEvidence: state.coverageEvidence,
      mentorIntervention,
    });
    const completedAttemptId = createCompletedEncounterAttemptId();

    if (speechPlayback.isSpeaking) {
      speechPlayback.stop();
    }

    if (mentorSpeechPlayback.isSpeaking) {
      mentorSpeechPlayback.stop();
    }

    speechRecognition.cancelListening();

    const completeLocallyAndShowFeedback = () => {
      dispatch({
        type: "recordEvent",
        event: finishEvent,
      });
      const completedAttempt = saveLocalEncounterSummary(
        finishEvent,
        completedAttemptId,
      );
      // Begin report generation on completion even if the student immediately leaves.
      // The report page can join or recover the same server-owned operation.
      void ensureCanonicalFacultyArtifacts({
        caseId: completedAttempt.caseId,
        attemptId: completedAttempt.attemptId,
      }).catch(() => undefined);
      router.push(
        `/mentor/${patientCase.id}?attemptId=${encodeURIComponent(completedAttempt.attemptId)}`,
      );
    };

    if (!serverEncounterId) {
      console.warn("Local completion fallback activated.", {
        event: "local_completion_fallback_activated",
        caseId: patientCase.id,
        attemptId: completedAttemptId,
        correlationId: completedAttemptId,
        reason: "server_encounter_unavailable",
      });
      completeLocallyAndShowFeedback();
      return;
    }

    try {
      const syncService = encounterSyncServiceRef.current;
      if (!syncService) throw new Error("encounter_sync_unavailable");
      const completedAt = finishEvent.timestamp;
      await syncService.flush(
        buildEncounterDocument({
          serverEncounterId,
          caseId: patientCase.id,
          attemptId: completedAttemptId,
          encounterVersion: serverEncounterRevisionRef.current,
          messages: state.messages,
          examinationIds: getViewedExaminationIds(state.encounterEvents),
          lifecycleEvents: [...state.encounterEvents, finishEvent],
          disclosedFacts: state.coveredFacts,
          coveredChecklistItemIds: state.coveredChecklistItems,
          coverageEvidence: state.coverageEvidence,
          activeDurationMs: getActiveDurationMs(),
          pausedDurationMs: accumulatedPausedMs.current,
          startedAt: encounterCreatedAt.current ?? undefined,
          completedAt,
          createdAt: encounterCreatedAt.current ?? completedAt,
          updatedAt: completedAt,
        }),
      );
      const response = await fetch(
        `/api/encounters/${encodeURIComponent(serverEncounterId)}/complete`,
        { method: "POST" },
      );
      const payload: unknown = await response.json().catch(() => undefined);
      if (
        !response.ok ||
        !isServerEncounterResponse(payload) ||
        payload.id !== serverEncounterId ||
        payload.status !== "COMPLETED"
      ) {
        throw new Error("encounter_completion_sync_failed");
      }

      completeLocallyAndShowFeedback();
    } catch {
      if (encounterSyncServiceRef.current?.getState().status === "conflict") {
        setEncounterSyncError(
          "This encounter changed on the server. Your local work is preserved and was not overwritten.",
        );
        isCompletingRef.current = false;
        setIsCompleting(false);
        return;
      }

      console.warn("Local completion fallback activated.", {
        event: "local_completion_fallback_activated",
        caseId: patientCase.id,
        attemptId: completedAttemptId,
        correlationId: completedAttemptId,
        reason: "server_completion_unavailable",
      });
      completeLocallyAndShowFeedback();
    }
  };

  const requestFinishConsultation = () => {
    void completeConsultation();
  };

  const dismissMentorGuidanceCard = () => {
    setMentorIntervention((current) => ({
      ...current,
      guidanceCardVisible: false,
    }));
  };

  const beginConsultation = async () => {
    if (startRequestedRef.current) return;
    startRequestedRef.current = true;
    setEntryError(undefined);
    const started = await syncServerEncounter();
    if (started) {
      setEntryStatus("active");
      return;
    }
    startRequestedRef.current = false;
    setEntryError(
      "We couldn't start the consultation. Check your connection and try again.",
    );
  };

  if (entryStatus === "checking") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[var(--color-background)] px-4 text-[var(--color-text-primary)]">
        <div className="max-w-md text-center" role="status">
          <p className="font-semibold">Preparing your encounter...</p>
          {entryError ? (
            <>
              <p role="alert" className="mt-3 text-sm text-amber-900">
                {entryError}
              </p>
              <Button
                type="button"
                className="mt-4"
                onClick={() => setEntryCheckSequence((value) => value + 1)}
              >
                Try again
              </Button>
            </>
          ) : null}
        </div>
      </main>
    );
  }

  if (entryStatus === "onboarding") {
    return (
      <EncounterOnboarding
        isStarting={isSyncingEncounter}
        error={entryError ?? encounterSyncError}
        onBegin={() => void beginConsultation()}
      />
    );
  }

  return (
    <main
      data-testid="encounter-root"
      data-server-encounter-id={serverEncounterId}
      data-typing-mode={isTypingMode ? "true" : "false"}
      data-input-focused={isInputFocused ? "true" : "false"}
      className="encounter-root min-h-dvh bg-[var(--color-background)] text-[var(--color-text-primary)]"
    >
      <AudioDebugPanel />
      <EncounterKeyboardFocus />
      <div className="mx-auto flex h-dvh min-h-0 w-full max-w-[30rem] flex-col px-4 pb-3 pt-4 md:max-w-[48rem] md:px-6 lg:max-w-[100rem]">
        {encounterSyncError ? (
          <div
            role="alert"
            className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            <span>{encounterSyncError}</span>
            <button
              type="button"
              className="shrink-0 font-semibold underline underline-offset-2"
              onClick={() => {
                const syncService = encounterSyncServiceRef.current;
                if (syncService) void syncService.retry().catch(() => undefined);
                else void syncServerEncounter();
              }}
              disabled={isSyncingEncounter || encounterSyncStatus === "conflict"}
            >
              {encounterSyncStatus === "conflict"
                ? "Conflict detected"
                : isSyncingEncounter
                  ? "Syncing..."
                  : "Retry sync"}
            </button>
          </div>
        ) : null}
        <header className="encounter-header flex items-center justify-between gap-3">
          <Button asChild variant="ghost" size="icon-lg" className="rounded-full">
            <Link href="/home" aria-label="Back to My Cases" onClick={speechRecognition.cancelListening}>
              <ChevronLeft className="size-6" />
            </Link>
          </Button>
          <div className="min-w-0 text-center">
            <p className="truncate text-lg font-semibold">
              {patientCase.patientName}
            </p>
          </div>
          <QuickSettings />
        </header>

        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,2.6fr)_minmax(16rem,1fr)] lg:gap-4">
          <InteractionExperienceShell
            className="mt-2 max-sm:mt-[calc(3.75rem+env(safe-area-inset-top))] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:grid-rows-[minmax(0,1fr)_auto_auto] lg:gap-x-4"
            characterLayerClassName="lg:pointer-events-auto lg:flex! lg:static lg:col-start-1 lg:row-span-3 lg:row-start-1 lg:h-full! lg:overflow-hidden lg:rounded-2xl lg:bg-[var(--color-surface)]"
            conversationCardClassName="lg:col-start-2 lg:row-start-1 lg:rounded-2xl"
            composerCardClassName="lg:col-start-2 lg:row-start-2 lg:rounded-2xl"
            protectedHeightClassName="h-[clamp(10rem,32dvh,15.75rem)] md:h-[clamp(12rem,28dvh,18rem)] lg:hidden"
            character={
              <div
                data-encounter-patient-viewport
                className="pointer-events-none relative flex h-full w-full justify-center bg-transparent"
              >
                <InteractionCharacterStage
                  mode="media"
                  idleSrc={patientCase.assets.rest}
                  talkingSrc={patientCase.assets.talking}
                  alt={`${patientCase.patientName} speaking`}
                  isTalking={isPatientSpeechSegmentActive}
                  breathingSrc={
                    amaraBreathingAnimationSrc
                  }
                  isBreathing={isAmaraBreathingEffectActive}
                  ref={talkingVideoRef}
                  className="encounter-patient-viewport z-10 h-full w-full max-w-[28rem] md:w-auto md:max-w-[32rem] lg:w-full lg:max-w-none"
                />
              </div>
            }
            conversation={
              <InteractionConversation
                messages={state.messages}
                isActive={isConversationOpen}
                roleLabels={{
                  student: "Student",
                  patient: "Patient",
                }}
                bottomPaddingClassName="pb-3"
                className="!max-h-none h-full min-h-0 flex-1 pt-3"
              />
            }
            conversationFooter={
              failedPatientResponseRequest ||
              (mentorIntervention.guidanceCardVisible && mentorIntervention.promptText) ||
              speechPlayback.needsPlaybackTap ? (
                <div className="space-y-2">
                  {failedPatientResponseRequest ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-3 shadow-sm">
                      <p className="text-sm leading-6 text-red-700" role="status">
                        {isRetryingPatientResponse
                          ? patientResponseRetryingMessage
                          : patientResponseInterruptedMessage}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        className="mt-3"
                        disabled={isRetryingPatientResponse}
                        onClick={() => void retryPatientResponse()}
                      >
                        {isRetryingPatientResponse
                          ? "Retrying response…"
                          : "Retry response"}
                      </Button>
                    </div>
                  ) : null}
                  {speechPlayback.needsPlaybackTap ? (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-brand)] bg-[var(--color-surface)] px-3 py-2 shadow-sm">
                      <button
                        type="button"
                        onClick={speechPlayback.retryPlayback}
                        className="min-h-11 flex-1 touch-manipulation rounded-lg bg-[var(--color-action)] px-4 text-sm font-semibold text-white"
                      >
                        Tap to hear patient
                      </button>
                      <button
                        type="button"
                        onClick={speechPlayback.dismissPlaybackRetry}
                        className="min-h-11 touch-manipulation px-2 text-sm font-semibold text-[var(--color-text-secondary)]"
                      >
                        Dismiss
                      </button>
                    </div>
                  ) : null}
                  {mentorIntervention.guidanceCardVisible && mentorIntervention.promptText ? (
                    <MentorGuidanceCard
                      promptText={mentorIntervention.promptText}
                      bullets={getMentorGuidanceBullets(
                        mentorIntervention.missingCategories,
                      )}
                      onDismiss={dismissMentorGuidanceCard}
                    />
                  ) : null}
                </div>
              ) : null
            }
            composer={
              <InteractionComposer
                value={draftQuestion}
                placeholder="Type your question..."
                isSubmitting={isGeneratingPatientResponse || isCompleting || !serverEncounterId}
                isListening={speechRecognition.isListening}
                onCancelVoiceInput={speechRecognition.cancelListening}
                voicePreview={speechRecognition.preview}
                isVoiceSupported={speechRecognition.isSupported}
                errorMessage={
                  failedPatientResponseRequest ? undefined : state.responseError
                }
                statusMessage={
                  !state.responseError && !failedPatientResponseRequest
                    ? voiceInputMessage
                    : undefined
                }
                submitLabel="Send question"
                leftAction={
                  <button
                    type="button"
                    aria-label="Perform Examination"
                    onClick={openExaminationSheet}
                    className="inline-flex min-h-11 touch-manipulation items-center justify-center gap-1.5 rounded-full border border-[var(--color-brand)] bg-[var(--color-surface)] px-3 text-xs font-semibold text-[var(--color-brand)] lg:hidden"
                  >
                    <Stethoscope className="size-4" />
                    Exam
                  </button>
                }
                inputRef={inputRef}
                inputDataAttribute="encounter-keyboard-input"
                onInputFocus={() =>
                  dispatch({ type: "setInputFocused", focused: true })
                }
                onInputBlur={() => {
                  if (keepFocusedModeForExamination.current) {
                    return;
                  }

                  dispatch({ type: "setInputFocused", focused: false });
                }}
                onSendPointerDown={(event) => {
                  event.preventDefault();
                }}
                onChange={setDraftQuestion}
                onSubmit={() => {
                  const text = draftQuestion;

                  void submitStudentMessage(text);

                  if (text.trim()) {
                    setDraftQuestion("");
                  }

                  dispatch({ type: "setInputFocused", focused: true });
                  inputRef.current?.focus({ preventScroll: true });
                }}
                onToggleVoiceInput={toggleVoiceInput}
              />
            }
            bottomAction={
              <div className="mt-2 grid grid-cols-[0.8fr_1fr] gap-2 lg:col-start-2 lg:row-start-3">
                <Button
                  type="button"
                  disabled={isCompleting}
                  variant="outline"
                  className="min-h-12 touch-manipulation rounded-xl border-[var(--color-brand)] bg-[var(--color-surface)] text-base font-semibold text-[var(--color-brand)]"
                  onClick={requestPauseConsultation}
                >
                  Pause
                </Button>
                <Button
                  type="button"
                  className="min-h-12 touch-manipulation rounded-xl bg-[var(--color-action)] text-base font-semibold text-white shadow-[0_8px_20px_rgba(63,166,107,0.18)] hover:bg-[color-mix(in_srgb,var(--color-action)_88%,black)]"
                  disabled={isSyncingEncounter || isGeneratingPatientResponse || isCompleting}
                  onClick={requestFinishConsultation}
                >
                  {isCompleting ? "Finishing…" : "Finish Consultation"}
                </Button>
              </div>
            }
          />
          <aside
            aria-labelledby="desktop-examination-title"
            className="mt-2 hidden min-h-0 overflow-y-auto rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 lg:block"
          >
            <h2 id="desktop-examination-title" className="text-xl font-semibold">
              Examination
            </h2>
            <div className="mt-4 space-y-3">
              {orderedExaminations.filter(isFindingsExamination).map((examination) => (
                <details
                  key={examination.id}
                  className="rounded-xl border border-[var(--color-border)] p-3"
                  onToggle={(event) => {
                    if (event.currentTarget.open) viewExamination(examination, false);
                  }}
                >
                  <summary className="cursor-pointer font-semibold">{examination.label}</summary>
                  <dl className="mt-2 divide-y divide-[var(--color-border)]">
                    {examination.findings.map((finding) => (
                      <div key={finding.label} className="py-2 text-sm">
                        <dt className="text-[var(--color-text-secondary)]">{finding.label}</dt>
                        <dd className="font-medium">{finding.value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ))}
              <DesktopExaminationImages
                images={orderedExaminations.filter((item) => item.type === "image")}
                onView={(image) => viewExamination(image, false)}
              />
              {orderedExaminations.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">
                  No examination materials are available for this case.
                </p>
              ) : null}
            </div>
          </aside>
        </div>
      </div>

      {isPauseDialogOpen ? (
        <section className="fixed inset-0 z-[150] grid place-items-center bg-black/40 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pause-consultation-title"
            className="w-full max-w-sm rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--elevation-subtle)]"
          >
            <h2
              id="pause-consultation-title"
              className="text-xl font-semibold"
            >
              Pause Consultation?
            </h2>
            <p className="mt-3 text-sm leading-6 text-[var(--color-text-secondary)]">
              Your progress will be saved.
            </p>
            <p className="mt-2 text-sm leading-6 text-[var(--color-text-secondary)]">
              You can continue this consultation later exactly where you left
              off.
            </p>
            <div className="mt-5 grid gap-2">
              <Button
                type="button"
                className="h-11 rounded-xl bg-[var(--color-action)] text-white"
                onClick={() => pauseAndExit()}
              >
                Pause &amp; Exit
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-xl bg-[var(--color-surface)]"
                onClick={continueConsultation}
              >
                Continue Consultation
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      <section
        id="examination-sheet"
        className={`pointer-events-auto fixed inset-0 z-[120] bg-black/30 ${
          isExaminationSheetOpen && !selectedExamination ? "block lg:hidden" : "hidden"
        }`}
      >
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-[30rem] rounded-t-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--elevation-subtle)]">
          <div className="mb-6 flex items-center justify-between">
            <h2 className="text-xl font-semibold">Examination</h2>
            <button
              type="button"
              aria-label="Close examination sheet"
              onClick={closeExaminationSheet}
              className="inline-flex size-11 touch-manipulation items-center justify-center rounded-full text-[var(--color-text-primary)]"
            >
              <X className="size-5" />
            </button>
          </div>

          {patientCase.assets.examinations.length > 0 ? (
            <div className="space-y-3">
              {orderedExaminations.map((examination) => (
                <button
                  key={examination.id}
                  type="button"
                  data-examination-id={examination.id}
                  onClick={() => {
                    viewExamination(examination);
                  }}
                  className="flex min-h-14 w-full touch-manipulation items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] px-4 text-left font-semibold text-[var(--color-text-primary)]"
                >
                  {examination.type === "vital-signs" || examination.type === "clinical-findings" || examination.type === "diagnostic-results" ? (
                    <Activity className="size-5 text-[var(--color-brand)]" />
                  ) : (
                    <ImageIcon className="size-5 text-[var(--color-brand)]" />
                  )}
                  {examination.type === "vital-signs"
                    ? "Vital Signs"
                    : examination.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[var(--color-text-secondary)]">
              No examination images are available for this case yet.
            </p>
          )}
        </div>
      </section>

      {selectedExamination ? (
        <section
          id={`${patientCase.id}-${selectedExamination.id}`}
          className="pointer-events-auto fixed inset-0 z-[130] block bg-black"
        >
          <div className="absolute inset-x-0 top-0 z-10 grid grid-cols-[auto_1fr_auto] items-center gap-3 bg-black/70 p-4 text-white">
            <button
              type="button"
              onClick={() => dispatch({ type: "closeViewerToExamination" })}
              className="inline-flex min-h-11 touch-manipulation items-center justify-center gap-1 rounded-full px-3 text-white"
            >
              <ChevronLeft className="size-5" />
              Back
            </button>
            <p className="truncate text-center font-semibold">
              {selectedExamination.label}
            </p>
            <button
              type="button"
              aria-label="Close examination viewer"
              onClick={closeViewerToEncounter}
              className="inline-flex size-11 touch-manipulation items-center justify-center rounded-full text-white"
            >
              <X className="size-5" />
            </button>
          </div>
          {selectedExamination.type === "vital-signs" || selectedExamination.type === "clinical-findings" || selectedExamination.type === "diagnostic-results" ? (
            <div className="flex size-full items-start justify-center overflow-auto bg-[var(--color-background)] px-4 pb-8 pt-24 sm:items-center sm:pt-20">
              <div className="w-full max-w-xl rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--elevation-subtle)] sm:p-7">
                <h2 className="mb-5 text-xl font-semibold text-[var(--color-text-primary)] sm:text-2xl">
                  {selectedExamination.label}
                </h2>
                <dl className="divide-y divide-[var(--color-border)]">
                  {selectedExamination.findings.map((finding) => (
                    <div
                      key={finding.label}
                      className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-8"
                    >
                      <dt className="font-medium text-[var(--color-text-secondary)]">
                        {finding.label}
                      </dt>
                      <dd className="font-semibold text-[var(--color-text-primary)] sm:text-right">
                        {finding.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          ) : (
            <ZoomableExaminationImage
              key={selectedExamination.id}
              src={selectedExamination.file}
              alt={selectedExamination.label}
            />
          )}
        </section>
      ) : null}
    </main>
  );
}

type ExaminationImage = Extract<CaseExamination, { type: "image" }>;

function DesktopExaminationImages({
  images,
  onView,
}: {
  images: ExaminationImage[];
  onView: (image: ExaminationImage) => void;
}) {
  const [previewId, setPreviewId] = useState<string>();
  const preview = images.find((image) => image.id === previewId);
  const previewButton = useRef<HTMLButtonElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const [enlarged, setEnlarged] = useState(false);

  useEffect(() => {
    if (previewId) previewButton.current?.scrollIntoView({ block: "nearest" });
  }, [previewId]);

  if (!images.length) return null;

  return (
    <details
      className="rounded-xl border border-[var(--color-border)] p-3"
      onToggle={(event) => {
        if (!event.currentTarget.open) setPreviewId(undefined);
      }}
    >
      <summary className="cursor-pointer font-semibold">Images</summary>
      <div className="mt-2 grid gap-2">
        {images.map((image) => (
          <Button
            key={image.id}
            type="button"
            variant="outline"
            data-examination-id={image.id}
            aria-expanded={image.id === previewId}
            className="h-auto min-h-11 justify-start whitespace-normal text-left aria-expanded:border-[var(--color-brand)] aria-expanded:text-[var(--color-brand)]"
            onClick={() => {
              if (previewId === image.id) {
                setPreviewId(undefined);
                return;
              }
              setPreviewId(image.id);
              onView(image);
            }}
          >
            <ImageIcon aria-hidden="true" />
            {image.label}
            {image.id === previewId ? <X aria-hidden="true" className="ml-auto" /> : null}
          </Button>
        ))}
        {preview ? (
          <>
            <button
              ref={previewButton}
              type="button"
              aria-label={`Enlarge ${preview.label}`}
              aria-haspopup="dialog"
              className="scroll-mb-6 cursor-zoom-in overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] focus-visible:outline-2 focus-visible:outline-offset-2"
              onClick={() => {
                setEnlarged(true);
                viewer.current?.showModal();
              }}
            >
              <span className="relative block aspect-[4/3] max-h-[35dvh] w-full bg-black">
                <Image src={preview.file} alt={preview.label} fill unoptimized className="object-contain" />
              </span>
              <span className="flex min-h-10 items-center justify-center gap-2 text-sm font-semibold text-[var(--color-brand)]">
                <Maximize2 aria-hidden="true" className="size-4" />
                Enlarge
              </span>
            </button>
            <dialog
              ref={viewer}
              aria-label={preview.label}
              onClose={() => setEnlarged(false)}
              className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden rounded-none border-0 bg-black p-0 text-white"
            >
              <div className="absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-3 bg-black/70 p-4">
                <button type="button" onClick={() => viewer.current?.close()} className="flex min-h-11 items-center gap-1 justify-self-start px-3">
                  <ChevronLeft aria-hidden="true" className="size-5" />
                  Back
                </button>
                <p className="truncate font-semibold">{preview.label}</p>
                <button type="button" aria-label="Close examination viewer" onClick={() => viewer.current?.close()} className="inline-flex size-11 items-center justify-center justify-self-end">
                  <X aria-hidden="true" className="size-5" />
                </button>
              </div>
              {enlarged ? <ZoomableExaminationImage src={preview.file} alt={preview.label} /> : null}
            </dialog>
          </>
        ) : null}
      </div>
    </details>
  );
}

function isFindingsExamination(
  examination: CaseExamination,
): examination is Exclude<CaseExamination, { type: "image" }> {
  return "findings" in examination;
}

function MentorGuidanceCard({
  promptText,
  bullets,
  onDismiss,
}: {
  promptText: string;
  bullets: string[];
  onDismiss: () => void;
}) {
  return (
    <aside className="mx-3 mb-2 rounded-2xl border border-[color-mix(in_srgb,var(--color-brand)_28%,white)] bg-[color-mix(in_srgb,var(--color-brand)_7%,white)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[var(--color-brand)]">
            Mentor Guidance
          </p>
          <p className="mt-2 text-sm leading-6 text-[var(--color-text-secondary)]">
            {promptText}
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss mentor guidance"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--color-text-secondary)]"
          onClick={onDismiss}
        >
          <X className="size-4" />
        </button>
      </div>
      {bullets.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm leading-6 text-[var(--color-text-secondary)]">
          {bullets.map((bullet) => (
            <li key={bullet}>- {bullet}</li>
          ))}
        </ul>
      ) : null}
    </aside>
  );
}

type PatientResponseRequestResult =
  | {
      kind: "success";
      data: Extract<ConversationApiResponse, { success: true }>;
      httpStatus: number;
    }
  | { kind: "retryable" | "non-retryable"; httpStatus: number };

function freezePatientResponseRequest(
  request: PatientResponseRequestEnvelope,
): PatientResponseRequestEnvelope {
  return Object.freeze({
    ...request,
    conversation: Object.freeze(
      request.conversation.map((message) => Object.freeze({ ...message })),
    ),
    coveredChecklistItems: Object.freeze([...request.coveredChecklistItems]),
  });
}

async function requestPatientResponse(
  request: PatientResponseRequestEnvelope,
  signal: AbortSignal,
): Promise<PatientResponseRequestResult> {
  try {
    const response = await fetch("/api/conversation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        encounterId: request.encounterId,
        caseId: request.caseId,
        requestId: request.requestId,
        studentMessageId: request.studentMessageId,
        userMessage: request.userMessage,
        message: request.message,
        conversation: request.conversation,
        coveredChecklistItems: request.coveredChecklistItems,
      }),
      signal,
    });
    const data: unknown = await response.json().catch(() => undefined);
    if (
      response.ok &&
      isSuccessfulConversationResponse(data) &&
      data.encounterId === request.encounterId &&
      data.requestId === request.requestId
    ) {
      return { kind: "success", data, httpStatus: response.status };
    }
    return {
      kind: isNonRetryablePatientResponseStatus(response.status)
        ? "non-retryable"
        : "retryable",
      httpStatus: response.status,
    };
  } catch {
    return { kind: "retryable", httpStatus: 0 };
  }
}

function isNonRetryablePatientResponseStatus(status: number) {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 409;
}

function isSuccessfulConversationResponse(
  response: unknown,
): response is Extract<ConversationApiResponse, { success: true }> {
  if (!response || typeof response !== "object") {
    return false;
  }

  const candidate = response as Record<string, unknown>;

  return (
    candidate.success === true &&
    typeof candidate.provider === "string" &&
    typeof candidate.response === "string" &&
    candidate.response.trim().length > 0 &&
    typeof candidate.encounterId === "string" &&
    typeof candidate.requestId === "string" &&
    typeof candidate.patientMessageId === "string" &&
    typeof candidate.patientQuestionStateVersion === "number"
  );
}

function isServerEncounterResponse(
  value: unknown,
): value is ServerEncounterResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ServerEncounterResponse>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.caseId === "string" &&
    (candidate.status === "ACTIVE" || candidate.status === "COMPLETED") &&
    typeof candidate.version === "number" &&
    typeof candidate.createdAt === "string" &&
    typeof candidate.updatedAt === "string"
  );
}
