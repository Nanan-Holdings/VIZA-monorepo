"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ArrowUp, Robot as Bot, Microphone as Mic, Square, Warning as TriangleAlert } from "@phosphor-icons/react";
import { useTranslations } from "next-intl";
import { BrandActionButton } from "@/components/client/brand-action-button";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { ChatMessage } from "@/components/client/companion/chat-message";
import { ScrollToBottomFab } from "@/components/client/companion/scroll-to-bottom-fab";
import { ApplicationCheckbox } from "@/components/ui/application-checkbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  getBrowserSpeechRecognition,
  joinSpeechResults,
  type BrowserSpeechRecognition,
} from "@/lib/browser-speech";
import { FORM_ASSISTANT_PROVIDERS_UNAVAILABLE_CODE } from "@/types/form-assistant";

export interface FormAssistantMessage {
  id: string;
  role: "assistant" | "user";
  content: string;
  createdAt?: string;
  inputMode?: "text" | "voice" | "system" | "confirmation";
}

export interface FormAssistantMissingField {
  fieldName: string;
  label: string;
  fieldType?: string;
  requiresConfirmation?: boolean;
  required?: boolean;
  section?: string;
}

export interface FormAssistantValidationIssue {
  id?: string;
  fieldName?: string;
  message: string;
  severity?: "error" | "warning";
}

export interface FormAssistantValidationResult {
  errors: FormAssistantValidationIssue[];
  warnings: FormAssistantValidationIssue[];
  warningsAcknowledged?: boolean;
  dirty?: boolean;
}

export type FormAssistantTranscription =
  | string
  | {
      transcript: string;
      detectedLanguage?: string;
      durationMs?: number;
    };

export interface FormFillingAssistantProps {
  applicationId: string;
  locale: string;
  isZh?: boolean;
  progress: { completed: number; total: number };
  messages: FormAssistantMessage[];
  missingFields: FormAssistantMissingField[];
  loading?: boolean;
  readOnly?: boolean;
  /** Why answers are locked; only changes the wording. */
  readOnlyReason?: "submitted" | "submitting";
  validationResult?: FormAssistantValidationResult | null;
  showReviewAction?: boolean;
  onSend: (text: string) => void | Promise<void>;
  onConfirm: (field: FormAssistantMissingField) => void | Promise<void>;
  onTranscribe: (file: File) => FormAssistantTranscription | Promise<FormAssistantTranscription>;
  onAcknowledgeWarnings: () => void | Promise<void>;
  onValidate: () => unknown | Promise<unknown>;
  onGoToReview: () => void | Promise<void>;
  requiredDocumentUploader?: ReactNode;
  renderIssueField?: (issue: FormAssistantValidationIssue) => ReactNode;
  onJumpToIssue?: (fieldName: string) => void;
  className?: string;
}

const MAX_RECORDING_MS = 60_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

type RecordingState = "idle" | "recording" | "transcribing";

/**
 * Uploading a recording for server transcription needs a paid speech API, so
 * it is off unless NEXT_PUBLIC_FORM_ASSISTANT_SERVER_TRANSCRIPTION is "true".
 * Without it, only the browser's own speech recognition is used.
 */
function canUploadRecording(): boolean {
  return process.env.NEXT_PUBLIC_FORM_ASSISTANT_SERVER_TRANSCRIPTION === "true" &&
    typeof MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);
}

function getMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";

  return MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? "";
}

function getExtension(mimeType: string): string {
  if (mimeType.includes("mp4")) return "m4a";
  if (mimeType.includes("ogg")) return "ogg";
  return "webm";
}

function isTranscriptionResult(value: FormAssistantTranscription): value is Exclude<FormAssistantTranscription, string> {
  return typeof value !== "string";
}

export function FormFillingAssistant({
  applicationId,
  locale,
  isZh,
  progress,
  messages,
  missingFields,
  loading = false,
  readOnly = false,
  readOnlyReason = "submitted",
  validationResult = null,
  showReviewAction,
  onSend,
  onConfirm,
  onTranscribe,
  onAcknowledgeWarnings,
  onValidate,
  onGoToReview,
  requiredDocumentUploader,
  renderIssueField,
  onJumpToIssue,
  className,
}: FormFillingAssistantProps) {
  const t = useTranslations("application.formAssistant");
  const readOnlyKey = readOnlyReason === "submitting" ? "readOnly.submitting" : "readOnly";
  const idPrefix = useId().replace(/:/g, "-");
  const titleId = `form-assistant-${idPrefix}-title`;
  const validationTitleId = `form-assistant-${idPrefix}-validation-title`;
  const composerStorageKey = `viza:form-assistant:composer:${applicationId}`;
  const [draft, setDraft] = useState(() => {
    if (typeof window === "undefined" || !window.localStorage) return "";
    return window.localStorage.getItem(`viza:form-assistant:composer:${applicationId}`) ?? "";
  });
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  // Known only in the browser; assume support until mounted so the server
  // render and the first client render match.
  const [voiceSupported, setVoiceSupported] = useState(true);
  // A message sent while the assistant is still replying waits and goes out after.
  const [sendQueued, setSendQueued] = useState(false);
  const [reviewActionPending, setReviewActionPending] = useState(false);
  const [reviewActionError, setReviewActionError] = useState<string | null>(null);
  const [pendingConfirmationFieldName, setPendingConfirmationFieldName] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timeoutRef = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const cancelRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldFollowLatestRef = useRef(true);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const resolvedIsZh = isZh ?? locale.toLowerCase().startsWith("zh");
  const currentConfirmationField = missingFields[0]?.fieldType === "checkbox" &&
    missingFields[0]?.requiresConfirmation === true
    ? missingFields[0]
    : null;
  const currentConfirmationPending = pendingConfirmationFieldName === currentConfirmationField?.fieldName;

  const clearRecordingTimers = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const resetRecordingUi = useCallback(() => {
    clearRecordingTimers();
    recorderRef.current = null;
    chunksRef.current = [];
    setRecordingState("idle");
    setRecordingSeconds(0);
  }, [clearRecordingTimers]);

  const transcribeRecordedAudio = useCallback(
    async (chunks: Blob[], mimeType: string) => {
      if (cancelRequestedRef.current || !mountedRef.current) return;

      const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
      if (blob.size === 0) {
        setRecordingError(t("errors.emptyRecording"));
        resetRecordingUi();
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        setRecordingError(t("errors.fileTooLarge"));
        resetRecordingUi();
        return;
      }

      setRecordingState("transcribing");
      try {
        const file = new File([blob], `form-assistant-recording.${getExtension(mimeType)}`, {
          type: blob.type,
        });
        const result = await onTranscribe(file);
        if (!mountedRef.current || cancelRequestedRef.current) return;

        const transcript = isTranscriptionResult(result) ? result.transcript : result;
        if (transcript.trim()) {
          setDraft((current) => (current.trim() ? `${current.trim()}\n${transcript.trim()}` : transcript.trim()));
          setRecordingError(null);
        } else {
          setRecordingError(t("errors.emptyTranscript"));
        }
      } catch {
        if (mountedRef.current) setRecordingError(t("errors.transcriptionFailed"));
      } finally {
        if (mountedRef.current) resetRecordingUi();
      }
    },
    [onTranscribe, resetRecordingUi, t],
  );

  const stopRecording = useCallback(
    (cancelled = false) => {
      cancelRequestedRef.current = cancelled;
      clearRecordingTimers();
      const recognition = recognitionRef.current;
      if (recognition) {
        // onend restores the draft on cancel and resets the UI.
        if (cancelled) recognition.abort();
        else recognition.stop();
        return;
      }
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
        return;
      }
      stopTracks();
      resetRecordingUi();
    },
    [clearRecordingTimers, resetRecordingUi, stopTracks],
  );

  const startTimers = useCallback(() => {
    setRecordingState("recording");
    setRecordingSeconds(0);
    intervalRef.current = window.setInterval(() => {
      setRecordingSeconds((current) => Math.min(current + 1, MAX_RECORDING_MS / 1000));
    }, 1000);
    timeoutRef.current = window.setTimeout(() => stopRecording(), MAX_RECORDING_MS);
  }, [stopRecording]);

  /**
   * Browser speech recognition: no upload and no paid speech API. The words
   * appear in the composer as they are recognised; nothing is sent until the
   * applicant presses send.
   */
  const startBrowserSpeech = useCallback((Recognition: NonNullable<ReturnType<typeof getBrowserSpeechRecognition>>) => {
    let recognition: BrowserSpeechRecognition;
    try {
      recognition = new Recognition();
    } catch {
      return false;
    }
    const draftBefore = composerRef.current?.value.trim() ?? "";
    const withDraft = (text: string) => (draftBefore ? `${draftBefore}\n${text}` : text);
    let heard = false;
    let failed = false;
    recognition.lang = resolvedIsZh ? "zh-CN" : "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const { text } = joinSpeechResults(event.results);
      if (!text || !mountedRef.current || cancelRequestedRef.current) return;
      heard = true;
      setDraft(withDraft(text));
    };
    recognition.onerror = (event) => {
      if (!mountedRef.current || event.error === "aborted") return;
      failed = true;
      setRecordingError(t(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "errors.permissionDenied"
          : event.error === "audio-capture"
            ? "errors.noDevice"
            : event.error === "no-speech"
              ? "errors.emptyTranscript"
              // Chrome sends speech to Google, which is unreachable in
              // mainland China; nothing was recorded or uploaded.
              : event.error === "network"
                ? "errors.speechServiceUnreachable"
                : "errors.transcriptionFailed",
      ));
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      if (!mountedRef.current) return;
      if (cancelRequestedRef.current) {
        setDraft(draftBefore);
      } else if (!heard && !failed) {
        setRecordingError(t("errors.emptyTranscript"));
      } else if (heard && !failed) {
        setRecordingError(null);
      }
      resetRecordingUi();
      composerRef.current?.focus();
    };
    try {
      recognition.start();
    } catch {
      return false;
    }
    recognitionRef.current = recognition;
    startTimers();
    return true;
  }, [resetRecordingUi, resolvedIsZh, startTimers, t]);

  const startRecording = useCallback(async () => {
    if (readOnly || loading || recordingState !== "idle") return;
    setRecordingError(null);
    cancelRequestedRef.current = false;

    const BrowserSpeech = getBrowserSpeechRecognition();
    if (BrowserSpeech && startBrowserSpeech(BrowserSpeech)) return;

    if (!canUploadRecording()) {
      setRecordingError(t("errors.unsupported"));
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      const errorName = cause instanceof Error ? cause.name : "";
      setRecordingError(t(errorName === "NotFoundError" ? "errors.noDevice" : "errors.permissionDenied"));
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const mimeType = getMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setRecordingError(t("errors.unsupported"));
      return;
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      cancelRequestedRef.current = true;
      if (mountedRef.current) setRecordingError(t("errors.recordingFailed"));
      stopTracks();
      resetRecordingUi();
    };
    recorder.onstop = () => {
      const chunks = chunksRef.current;
      chunksRef.current = [];
      const actualMimeType = recorder.mimeType || mimeType || "audio/webm";
      stopTracks();
      if (cancelRequestedRef.current) {
        if (mountedRef.current) resetRecordingUi();
        return;
      }
      void transcribeRecordedAudio(chunks, actualMimeType);
    };

    try {
      recorder.start();
    } catch {
      stopTracks();
      resetRecordingUi();
      setRecordingError(t("errors.recordingFailed"));
      return;
    }

    startTimers();
  }, [loading, readOnly, recordingState, resetRecordingUi, startBrowserSpeech, startTimers, stopTracks, t, transcribeRecordedAudio]);

  useEffect(() => {
    setVoiceSupported(Boolean(getBrowserSpeechRecognition()) || canUploadRecording());
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRequestedRef.current = true;
      clearRecordingTimers();
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      stopTracks();
      recorderRef.current = null;
    };
  }, [clearRecordingTimers, stopTracks]);

  useEffect(() => {
    if (readOnly) stopRecording(true);
  }, [readOnly, stopRecording]);

  useEffect(() => {
    if (!window.localStorage) return;
    if (draft.trim()) {
      window.localStorage.setItem(composerStorageKey, draft);
    } else {
      window.localStorage.removeItem(composerStorageKey);
    }
  }, [composerStorageKey, draft]);

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "auto";
    composer.style.height = `${Math.min(composer.scrollHeight, 168)}px`;
  }, [draft]);

  const scrollConversationToLatest = useCallback(() => {
    const conversation = conversationRef.current;
    if (!conversation) return;
    conversation.scrollTop = conversation.scrollHeight;
    shouldFollowLatestRef.current = true;
    setShowScrollToLatest(false);
  }, []);

  const handleConversationScroll = useCallback(() => {
    const conversation = conversationRef.current;
    if (!conversation) return;
    const distanceFromBottom = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight;
    const isNearBottom = distanceFromBottom <= 64;
    shouldFollowLatestRef.current = isNearBottom;
    setShowScrollToLatest(!isNearBottom);
  }, []);

  useEffect(() => {
    if (shouldFollowLatestRef.current) scrollConversationToLatest();
  }, [loading, messages, scrollConversationToLatest, validationResult]);

  const handleSend = useCallback(() => {
    const trimmed = draft.trim();
    if (readOnly || !trimmed || recordingState !== "idle") return;
    if (loading) {
      setSendQueued(true);
      return;
    }
    setSendQueued(false);
    setRecordingError(null);
    setDraft("");
    const result = onSend(trimmed);
    void Promise.resolve(result).catch((error: unknown) => {
      if (!mountedRef.current) return;
      setDraft((current) => current.trim() ? current : trimmed);
      const code = error instanceof Error && "code" in error
        ? (error as Error & { code?: unknown }).code
        : null;
      setRecordingError(t(
        code === FORM_ASSISTANT_PROVIDERS_UNAVAILABLE_CODE
          ? "errors.providersUnavailable"
          : "errors.sendFailed",
      ));
    });
  }, [draft, loading, onSend, readOnly, recordingState, t]);

  useEffect(() => {
    if (sendQueued && !loading) handleSend();
  }, [handleSend, loading, sendQueued]);

  useEffect(() => {
    // Clearing the box also cancels a waiting message.
    if (!draft.trim()) setSendQueued(false);
  }, [draft]);

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (readOnly) return;
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === "Escape" && draft) {
        event.preventDefault();
        setDraft("");
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleSend();
      }
    },
    [draft, handleSend, readOnly],
  );

  const handleConfirmationCheck = useCallback((checked: boolean) => {
    if (readOnly || !checked || !currentConfirmationField || currentConfirmationPending || loading) return;
    // The checkbox is replaced/disabled as soon as its answer is submitted.
    // Leaving that disappearing input focused can make the browser scroll the
    // outer application page to keep the stale focus target in view.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setRecordingError(null);
    setPendingConfirmationFieldName(currentConfirmationField.fieldName);
    const result = onConfirm(currentConfirmationField);
    void Promise.resolve(result)
      .then(() => setPendingConfirmationFieldName(null))
      .catch((error: unknown) => {
        setPendingConfirmationFieldName(null);
        const code = error instanceof Error && "code" in error
          ? (error as Error & { code?: unknown }).code
          : null;
        setRecordingError(t(
          code === FORM_ASSISTANT_PROVIDERS_UNAVAILABLE_CODE
            ? "errors.providersUnavailable"
            : "errors.confirmationFailed",
        ));
      });
  }, [currentConfirmationField, currentConfirmationPending, loading, onConfirm, readOnly, t]);

  const completed = Math.max(0, Math.min(progress.completed, progress.total));
  const progressPercent = progress.total > 0 ? Math.round((completed / progress.total) * 100) : 0;
  const errors = validationResult?.errors ?? [];
  const warnings = validationResult?.warnings ?? [];
  const validationIsClean = validationResult != null && !validationResult.dirty;
  const warningsAcknowledged = validationResult?.warningsAcknowledged ?? false;
  const canGoToReview = Boolean(
    validationIsClean &&
    errors.length === 0 &&
    (warnings.length === 0 || warningsAcknowledged),
  );
  const handleReviewAction = useCallback(async () => {
    if (readOnly || reviewActionPending || loading) return;
    setReviewActionPending(true);
    setReviewActionError(null);
    try {
      if (
        validationIsClean &&
        warnings.length > 0 &&
        errors.length === 0 &&
        !warningsAcknowledged
      ) {
        await onAcknowledgeWarnings();
      } else if (canGoToReview) {
        await onGoToReview();
      } else {
        await onValidate();
      }
    } catch {
      if (mountedRef.current) setReviewActionError(t("errors.reviewFailed"));
    } finally {
      if (mountedRef.current) setReviewActionPending(false);
    }
  }, [
    canGoToReview,
    errors.length,
    loading,
    onAcknowledgeWarnings,
    onGoToReview,
    onValidate,
    readOnly,
    reviewActionPending,
    t,
    validationIsClean,
    warningsAcknowledged,
    warnings.length,
  ]);

  return (
    <Card
      className={cn("w-full border-brand-100 bg-white shadow-none", className)}
      data-application-id={applicationId}
      data-locale={locale}
      data-is-zh={resolvedIsZh ? "true" : "false"}
      data-read-only={readOnly ? "true" : "false"}
      lang={locale}
      role="region"
      aria-labelledby={titleId}
    >
      <CardHeader className="gap-4 border-b border-brand-50 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-500" aria-hidden="true">
            <Bot className="h-5 w-5" data-testid="form-assistant-icon" />
          </span>
          <div className="min-w-0">
            <CardTitle id={titleId} className="text-lg text-brand-600">
              {t("title")}
            </CardTitle>
            <CardDescription className="mt-2 leading-6">
              {t(readOnly ? `${readOnlyKey}.description` : "description")}
            </CardDescription>
          </div>
        </div>
        <div className="space-y-2" aria-label={t("progressLabel")}>
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span>{t("progress", { completed, total: progress.total })}</span>
            <span className="font-medium text-brand-600">{progressPercent}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-brand-50"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent}
            aria-label={t("progressLabel")}
          >
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${progressPercent}%` }} />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 p-5 sm:p-6">
        <div className="relative mx-auto w-full max-w-[760px]">
          <div
            ref={conversationRef}
            className="max-h-[28rem] min-h-32 space-y-8 overflow-y-auto overscroll-y-contain py-2 pr-2"
            role="log"
            aria-live="polite"
            aria-label={t("conversationLabel")}
            tabIndex={0}
            onScroll={handleConversationScroll}
          >
            {messages.length === 0 ? (
              <ChatMessage
                role="agent"
                content={t(readOnly ? `${readOnlyKey}.emptyConversation` : "emptyConversation")}
                density="compact"
              />
            ) : (
              messages.map((message, index) => {
                const previousMessage = messages[index - 1];
                if (message.inputMode === "confirmation" && previousMessage?.role === "assistant") {
                  return null;
                }
                const followingMessage = messages[index + 1];
                const persistedConfirmation = message.role === "assistant" && followingMessage?.inputMode === "confirmation"
                  ? followingMessage
                  : null;
                const pendingConfirmation = message.role === "assistant" && index === messages.length - 1
                  ? currentConfirmationField
                  : null;
                const confirmationLabel = persistedConfirmation?.content ?? pendingConfirmation?.label;

                if (message.inputMode === "confirmation") {
                  return (
                    <ApplicationCheckbox
                      key={message.id}
                      checked
                      disabled
                      label={message.content}
                    />
                  );
                }

                return (
                  <div key={message.id} className={confirmationLabel ? "space-y-2" : undefined}>
                    <ChatMessage
                      role={message.role === "user" ? "user" : "agent"}
                      content={message.content}
                      density="compact"
                    />
                    {confirmationLabel ? (
                      <ApplicationCheckbox
                        checked={Boolean(persistedConfirmation) || currentConfirmationPending}
                        disabled={readOnly || Boolean(persistedConfirmation) || currentConfirmationPending}
                        required={pendingConfirmation?.required}
                        label={confirmationLabel}
                        onCheckedChange={persistedConfirmation ? undefined : handleConfirmationCheck}
                      />
                    ) : null}
                  </div>
                );
              })
            )}
            {loading ? (
              <div className="flex gap-1" aria-label={t("thinking")} aria-live="polite">
                {[0, 150, 300].map((delay) => (
                  <span
                    key={delay}
                    className="h-2 w-2 animate-bounce rounded-full bg-brand-500"
                    style={{ animationDelay: `${delay}ms` }}
                    aria-hidden="true"
                  />
                ))}
              </div>
            ) : null}
            {!readOnly && !loading && requiredDocumentUploader ? (
              <div data-testid="form-assistant-required-document-uploader">
                {requiredDocumentUploader}
              </div>
            ) : null}
            {!readOnly && validationResult ? (
              <section className="space-y-3" aria-labelledby={validationTitleId} aria-live="polite">
                <h3 id={validationTitleId} className="text-sm font-semibold text-brand-700">
                  {t("validation.title")}
                </h3>
                {errors.length > 0 ? (
                  <ClientErrorAlert
                    title={t("validation.errors", { count: errors.length })}
                    message={<ul className="space-y-3">
                      {errors.map((issue, index) => (
                        <li
                          key={issue.id ?? `${issue.fieldName ?? "error"}-${index}`}
                          className="space-y-3 rounded-lg border border-red-200 bg-white p-4"
                          data-form-assistant-review-issue="error"
                        >
                          <p className="text-sm leading-6 text-red-800">{issue.message}</p>
                          {renderIssueField?.(issue)}
                          {issue.fieldName && onJumpToIssue ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="border-red-300 text-red-800 hover:bg-red-100 hover:text-red-900"
                              onClick={() => onJumpToIssue(issue.fieldName!)}
                            >
                              {t("reviewRepair.jumpToOriginal")}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>}
                  />
                ) : null}
                {warnings.length > 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <div className="mb-2 flex items-center gap-2 text-amber-900">
                      <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                      <p className="text-sm font-semibold">{t("validation.warnings", { count: warnings.length })}</p>
                    </div>
                    <ul className="space-y-3">
                      {warnings.map((issue, index) => (
                        <li
                          key={issue.id ?? `${issue.fieldName ?? "warning"}-${index}`}
                          className="space-y-3 rounded-lg border border-amber-200 bg-white p-4"
                          data-form-assistant-review-issue="warning"
                        >
                          <p className="text-sm leading-6 text-amber-900">{issue.message}</p>
                          {renderIssueField?.(issue)}
                          {issue.fieldName && onJumpToIssue ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="border-amber-300 text-amber-900 hover:bg-amber-100 hover:text-amber-950"
                              onClick={() => onJumpToIssue(issue.fieldName!)}
                            >
                              {t("reviewRepair.jumpToOriginal")}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {errors.length === 0 && warnings.length === 0 ? (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-800">{t("validation.pass")}</p>
                ) : null}
              </section>
            ) : null}
            {reviewActionError ? <ClientErrorAlert message={reviewActionError} /> : null}
            {!readOnly && (showReviewAction ?? (missingFields.length === 0 && progress.total > 0)) && !loading ? (
              <div
                className="flex justify-start pb-1"
                data-testid="form-assistant-review-action"
              >
                {validationResult && !validationResult.dirty && warnings.length > 0 && errors.length === 0 && !validationResult.warningsAcknowledged ? (
                  <BrandActionButton onClick={() => void handleReviewAction()} loading={reviewActionPending} loadingText={t("actions.acknowledgingWarnings")}>
                    {t("actions.acknowledgeWarnings")}
                  </BrandActionButton>
                ) : (
                  <BrandActionButton
                    onClick={() => void handleReviewAction()}
                    loading={reviewActionPending}
                    loadingText={t("actions.checking")}
                  >
                    {canGoToReview
                      ? t("actions.goToFinalReview")
                      : validationResult
                        ? t("actions.checkAgain")
                        : t("actions.checkAnswers")}
                  </BrandActionButton>
                )}
              </div>
            ) : null}
          </div>
          <ScrollToBottomFab
            show={showScrollToLatest}
            onClick={scrollConversationToLatest}
            label={t("scrollToLatest")}
            className="bottom-3 right-3 px-4 py-2"
          />
        </div>

        {recordingError ? <ClientErrorAlert message={recordingError} /> : null}

        <div className="mx-auto w-full max-w-[760px]">
          {readOnly ? (
            <p
              className="mb-3 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm leading-6 text-brand-700"
              data-testid="form-assistant-read-only-notice"
              role="status"
            >
              {t(`${readOnlyKey}.notice`)}
            </p>
          ) : null}
          <div className="flex items-center gap-2 rounded-[26px] border border-gray-200 bg-white px-3 py-2 shadow-none transition-all duration-200 hover:border-gray-300 focus-within:border-brand-500">
            <Textarea
              ref={composerRef}
              value={readOnly ? "" : draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={t(readOnly ? `${readOnlyKey}.composerPlaceholder` : "composer.placeholder")}
              aria-label={t("composer.label")}
              disabled={readOnly || recordingState === "transcribing"}
              rows={1}
              className="min-h-11 max-h-[168px] flex-1 resize-none overflow-y-auto border-0 bg-transparent px-2 py-2 text-base leading-7 shadow-none outline-none placeholder:text-gray-400 focus-visible:ring-0"
            />
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Button
                  type="button"
                  variant={recordingState === "recording" ? "destructive" : "outline"}
                  size="icon"
                  className={cn("h-11 w-11 rounded-full border-gray-200", !voiceSupported && "text-gray-400 opacity-60")}
                  aria-label={recordingState === "recording" ? t("composer.stopRecording") : t("composer.startRecording")}
                  aria-pressed={recordingState === "recording"}
                  title={voiceSupported ? undefined : t("errors.unsupported")}
                  aria-description={voiceSupported ? undefined : t("errors.unsupported")}
                  data-voice-supported={voiceSupported ? "true" : "false"}
                  onClick={() => (recordingState === "recording" ? stopRecording() : void startRecording())}
                  disabled={readOnly || loading || recordingState === "transcribing"}
                >
                  {recordingState === "recording" ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </Button>
                {recordingState === "recording" ? <span aria-live="polite">{t("composer.recording", { seconds: recordingSeconds })}</span> : null}
                {recordingState === "transcribing" ? <span aria-live="polite">{t("composer.transcribing")}</span> : null}
                {sendQueued && loading ? <span aria-live="polite">{t("composer.queued")}</span> : null}
                {!readOnly && recordingState === "recording" ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 px-2 text-xs text-muted-foreground"
                    onClick={() => stopRecording(true)}
                  >
                    {t("composer.cancelRecording")}
                  </Button>
                ) : null}
              </div>
              <Button
                type="button"
                variant="default"
                size="icon"
                className="h-11 w-11 rounded-full bg-brand-500 text-white hover:bg-brand-600"
                aria-label={t("composer.send")}
                onClick={handleSend}
                disabled={readOnly || !draft.trim() || sendQueued || recordingState !== "idle"}
              >
                <ArrowUp className="size-5" weight="bold" />
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
