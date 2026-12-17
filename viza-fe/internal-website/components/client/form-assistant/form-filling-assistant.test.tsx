import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import zhMessages from "../../../messages/zh.json";
import { FORM_ASSISTANT_PROVIDERS_UNAVAILABLE_CODE } from "@/types/form-assistant";
import {
  FormFillingAssistant,
  type FormFillingAssistantProps,
} from "./form-filling-assistant";

function renderAssistant(
  overrides: Partial<FormFillingAssistantProps> = {},
  provider: { locale: string; messages: typeof messages } = { locale: "en", messages },
) {
  const props: FormFillingAssistantProps = {
    applicationId: "application-id",
    locale: "en",
    progress: { completed: 2, total: 5 },
    messages: [{ id: "assistant-1", role: "assistant", content: "What is your passport number?" }],
    missingFields: [{ fieldName: "passport_number", label: "Passport number", required: true }],
    onSend: vi.fn(),
    onConfirm: vi.fn(),
    onTranscribe: vi.fn().mockResolvedValue("A1234567"),
    onAcknowledgeWarnings: vi.fn(),
    onValidate: vi.fn(),
    onGoToReview: vi.fn(),
    ...overrides,
  };

  return {
    ...render(
      <NextIntlClientProvider locale={provider.locale} messages={provider.messages}>
        <FormFillingAssistant {...props} />
      </NextIntlClientProvider>,
    ),
    props,
  };
}

describe("FormFillingAssistant", () => {
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    // The recording-upload tests below exercise the opt-in server path.
    vi.stubEnv("NEXT_PUBLIC_FORM_ASSISTANT_SERVER_TRANSCRIPTION", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: originalMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalMediaDevices,
      writable: true,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it("keeps missing fields inside the conversation instead of rendering a jump list", () => {
    renderAssistant();

    expect(screen.getByRole("region", { name: "Form filling assistant" })).toBeInTheDocument();
    expect(screen.getByText("Form filling assistant")).toBeInTheDocument();
    expect(screen.queryByText("Details still needed")).not.toBeInTheDocument();
    expect(screen.queryByText(/Filled Given name/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.queryByText("given_name")).not.toBeInTheDocument();
    expect(screen.getByText("2 of 5 required items complete")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Application readiness" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Passport number/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review answers" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Press Enter to send/)).not.toBeInTheDocument();
  });

  it("does not render a loading answer-check action before assistant state is ready", () => {
    renderAssistant({
      loading: true,
      progress: { completed: 0, total: 0 },
      missingFields: [],
    });

    expect(screen.queryByRole("button", { name: "Checking answers..." })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review answers" })).not.toBeInTheDocument();
  });

  it("renders the required document uploader inside the conversation", () => {
    renderAssistant({
      progress: { completed: 4, total: 5 },
      missingFields: [],
      showReviewAction: false,
      requiredDocumentUploader: <button type="button">Upload profile photo</button>,
    });

    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });
    expect(within(conversation).getByTestId("form-assistant-required-document-uploader")).toBeInTheDocument();
    expect(within(conversation).getByRole("button", { name: "Upload profile photo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review answers" })).not.toBeInTheDocument();
  });

  it("keeps the full conversation history available", () => {
    renderAssistant({
      messages: [
        { id: "old-assistant", role: "assistant", content: "Old question" },
        { id: "old-user", role: "user", content: "Old answer" },
        { id: "current-assistant", role: "assistant", content: "Current question" },
      ],
    });

    expect(screen.getByText("Old question")).toBeInTheDocument();
    expect(screen.getByText("Old answer")).toBeInTheDocument();
    expect(screen.getByText("Current question")).toBeInTheDocument();
  });

  it("says the application is being submitted, not submitted, while a run is in flight", () => {
    renderAssistant({ readOnly: true, readOnlyReason: "submitting" }, { locale: "zh", messages: zhMessages });

    expect(screen.getByTestId("form-assistant-read-only-notice")).toHaveTextContent(
      zhMessages.application.formAssistant.readOnly.submitting.notice,
    );
    expect(screen.queryByText(zhMessages.application.formAssistant.readOnly.notice)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(zhMessages.application.formAssistant.readOnly.submitting.composerPlaceholder)).toBeDisabled();
  });

  it("keeps submitted application history visible while disabling every write action", () => {
    const { props } = renderAssistant({
      readOnly: true,
      progress: { completed: 5, total: 5 },
      messages: [
        { id: "old-assistant", role: "assistant", content: "Old question" },
        { id: "old-user", role: "user", content: "Old answer" },
        { id: "confirmation-prompt", role: "assistant", content: "Confirm the declaration" },
      ],
      missingFields: [{
        fieldName: "declaration",
        fieldType: "checkbox",
        requiresConfirmation: true,
        label: "I confirm the declaration",
        required: true,
      }],
      showReviewAction: true,
      validationResult: {
        errors: [{ fieldName: "passport_number", message: "Passport number needs review." }],
        warnings: [],
      },
      requiredDocumentUploader: <button type="button">Upload document</button>,
    });

    expect(screen.getByText("Old question")).toBeInTheDocument();
    expect(screen.getByText("Old answer")).toBeInTheDocument();
    expect(screen.getByText("5 of 5 required items complete")).toBeInTheDocument();
    expect(screen.getByTestId("form-assistant-read-only-notice")).toHaveTextContent(
      "This application has been submitted",
    );
    expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start voice input" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /I confirm the declaration/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Upload document" })).not.toBeInTheDocument();
    expect(screen.queryByText("Passport number needs review.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("form-assistant-review-action")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm the declaration/ }));
    expect(props.onSend).not.toHaveBeenCalled();
    expect(props.onConfirm).not.toHaveBeenCalled();
    expect(props.onTranscribe).not.toHaveBeenCalled();
    expect(props.onValidate).not.toHaveBeenCalled();
    expect(props.onGoToReview).not.toHaveBeenCalled();
  });

  it("allows scrolling upward and jumping back to the latest message", () => {
    renderAssistant({
      messages: Array.from({ length: 8 }, (_, index) => ({
        id: `message-${index}`,
        role: index % 2 === 0 ? "assistant" as const : "user" as const,
        content: `Message ${index + 1}`,
      })),
    });

    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });
    Object.defineProperties(conversation, {
      clientHeight: { configurable: true, value: 200 },
      scrollHeight: { configurable: true, value: 800 },
      scrollTop: { configurable: true, value: 100, writable: true },
    });
    fireEvent.scroll(conversation);

    const jumpButton = screen.getByRole("button", { name: "Jump to latest message" });
    expect(jumpButton).toHaveClass("right-3");
    expect(jumpButton).not.toHaveClass("left-1/2", "-translate-x-1/2");
    fireEvent.click(jumpButton);
    expect(conversation.scrollTop).toBe(800);
  });

  it("uses a compact single-line composer at rest", () => {
    renderAssistant();

    const composer = screen.getByRole("textbox", { name: "Message for the form filling assistant" });
    expect(composer).toHaveAttribute("rows", "1");
    expect(composer.closest(".max-w-\\[760px\\]")).toBeInTheDocument();
  });

  it("uses a flat robot-branded panel without the assistant badge and centers the composer controls", () => {
    renderAssistant();

    const panel = screen.getByRole("region", { name: "Form filling assistant" });
    const composer = screen.getByRole("textbox", { name: "Message for the form filling assistant" });
    const composerRow = composer.parentElement;

    expect(panel).toHaveClass("shadow-none");
    expect(screen.getByTestId("form-assistant-icon")).toBeInTheDocument();
    expect(screen.queryByText("AI assistant")).not.toBeInTheDocument();
    expect(composerRow).toHaveClass("items-center", "shadow-none");
    expect(composerRow).not.toHaveClass("items-end");
    expect(screen.getByRole("button", { name: "Start voice input" }).parentElement?.parentElement).not.toHaveClass("pb-1");
  });

  it("uses the shared VIZA Agent message treatment", () => {
    renderAssistant({
      messages: [
        { id: "assistant", role: "assistant", content: "Current question" },
        { id: "user", role: "user", content: "Current answer" },
      ],
    });

    expect(screen.getByText("Current question").closest(".text-gray-700")).toBeInTheDocument();
    expect(screen.getByText("Current answer").parentElement).toHaveClass("bg-brand-500");
  });

  it("renders only the canonical checkbox and saves immediately when a declaration is checked", async () => {
    const { props } = renderAssistant({
      onConfirm: vi.fn(() => new Promise<void>(() => undefined)),
      messages: [{
        id: "assistant-consent",
        role: "assistant",
        content: "Please review and confirm the complete declaration shown below.",
      }],
      missingFields: [{
        fieldName: "data_privacy_agreement",
        fieldType: "checkbox",
        requiresConfirmation: true,
        label: "By continuing, I agree to the Data Privacy notice and Affidavit of Undertaking.",
        required: true,
      }],
    });

    expect(screen.getByText(/Data Privacy notice and Affidavit of Undertaking/)).toBeInTheDocument();
    expect(screen.queryByText("Confirm this declaration")).not.toBeInTheDocument();
    expect(screen.queryByText(/Select the checkbox/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();

    const confirmationCheckbox = screen.getByRole("checkbox");
    expect(confirmationCheckbox.closest("label")).toHaveClass("relative");
    confirmationCheckbox.focus();
    expect(confirmationCheckbox).toHaveFocus();
    fireEvent.click(confirmationCheckbox);

    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledWith({
      fieldName: "data_privacy_agreement",
      fieldType: "checkbox",
      requiresConfirmation: true,
      label: "By continuing, I agree to the Data Privacy notice and Affidavit of Undertaking.",
      required: true,
    }));
    expect(props.onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(confirmationCheckbox).not.toHaveFocus();
  });

  it("shows a checkbox-specific retry message when a declaration cannot be saved", async () => {
    renderAssistant({
      onConfirm: vi.fn().mockRejectedValue(new Error("Confirmation failed")),
      messages: [{
        id: "assistant-consent",
        role: "assistant",
        content: "Please review and confirm the complete declaration shown below.",
      }],
      missingFields: [{
        fieldName: "customs_information_acknowledgement",
        fieldType: "checkbox",
        requiresConfirmation: true,
        label: "I confirm that I have read and understood the customs declaration.",
        required: true,
      }],
    });

    fireEvent.click(screen.getByRole("checkbox"));

    expect(await screen.findByText("This confirmation was not saved. Please try the checkbox again."))
      .toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("checkbox")).toBeEnabled();
    expect(screen.queryByText(/Your text has been kept/)).not.toBeInTheDocument();
  });

  it("keeps a persisted confirmation as a checked checkbox beneath its prompt", () => {
    renderAssistant({
      messages: [
        {
          id: "assistant-consent",
          role: "assistant",
          inputMode: "system",
          content: "Please review and confirm the complete declaration shown below.",
        },
        {
          id: "user-consent",
          role: "user",
          inputMode: "confirmation",
          content: "By continuing, I agree to the Data Privacy notice and Affidavit of Undertaking.",
        },
        {
          id: "assistant-next",
          role: "assistant",
          inputMode: "system",
          content: "What is your flight number?",
        },
      ],
      missingFields: [{ fieldName: "flight_number", label: "Flight number", required: true }],
    });

    const prompt = screen.getByText("Please review and confirm the complete declaration shown below.");
    const checkbox = screen.getByRole("checkbox");

    const confirmationGroup = prompt.closest(".space-y-2");
    expect(confirmationGroup).toContainElement(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    expect(screen.queryByText(/^I have read and agree to/)).not.toBeInTheDocument();
    expect(screen.getByText("What is your flight number?")).toBeInTheDocument();
    expect(screen.queryByTestId("form-assistant-fill-notice")).not.toBeInTheDocument();
  });

  it("keeps an ordinary boolean field as a direct chat question", () => {
    renderAssistant({
      messages: [{
        id: "assistant-transit",
        role: "assistant",
        content: "Will you have a connecting flight?",
      }],
      missingFields: [{
        fieldName: "with_transit",
        fieldType: "checkbox",
        requiresConfirmation: false,
        label: "Will you have a connecting flight?",
        required: true,
      }],
    });

    expect(screen.getByText("Will you have a connecting flight?")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).toBeInTheDocument();
  });

  it("reviews answers before offering final review", async () => {
    const { props, rerender } = renderAssistant({ missingFields: [] });
    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });

    expect(within(conversation).getByTestId("form-assistant-review-action")).toBeInTheDocument();
    fireEvent.click(within(conversation).getByRole("button", { name: "Review answers" }));
    expect(props.onValidate).toHaveBeenCalledOnce();
    expect(props.onGoToReview).not.toHaveBeenCalled();
    await waitFor(() => expect(within(conversation).getByRole("button", { name: "Review answers" })).toBeEnabled());

    rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FormFillingAssistant
          {...props}
          missingFields={[]}
          validationResult={{ errors: [], warnings: [], warningsAcknowledged: true }}
        />
      </NextIntlClientProvider>,
    );
    expect(within(conversation).getByTestId("form-assistant-review-action")).toBeInTheDocument();
    fireEvent.click(within(conversation).getByRole("button", { name: "Go to final review" }));
    expect(props.onGoToReview).toHaveBeenCalledOnce();
    await waitFor(() => expect(within(conversation).getByRole("button", { name: "Go to final review" })).toBeEnabled());
  });

  it("uses the Chinese two-stage review labels", () => {
    renderAssistant(
      { missingFields: [], locale: "zh", isZh: true },
      { locale: "zh", messages: zhMessages },
    );

    expect(screen.getByRole("button", { name: "审核答案" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "进入最终审核页面" })).not.toBeInTheDocument();
  });

  it("shows a retryable error when the final-review action fails", async () => {
    const onValidate = vi.fn().mockRejectedValue(new Error("network failed"));
    renderAssistant({
      missingFields: [],
      onValidate,
    });
    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });

    fireEvent.click(within(conversation).getByRole("button", { name: "Review answers" }));

    expect(await within(conversation).findByRole("alert")).toHaveTextContent(
      "We couldn't check your answers or open final review. Please try again.",
    );
    fireEvent.click(within(conversation).getByRole("button", { name: "Review answers" }));
    await waitFor(() => expect(onValidate).toHaveBeenCalledTimes(2));
  });

  it("shows validation failures beside the final-review action", () => {
    renderAssistant({
      missingFields: [],
      validationResult: {
        errors: [{ id: "invalid-option", message: "Nationality must use an official option." }],
        warnings: [],
      },
    });
    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });

    expect(within(conversation).getByText("Answer check")).toBeInTheDocument();
    expect(within(conversation).getByText("Nationality must use an official option.")).toBeInTheDocument();
    expect(within(conversation).getByRole("button", { name: "Review final answers" })).toBeInTheDocument();
  });

  it("offers inline editing and an original-form jump for every field issue", () => {
    const onJumpToIssue = vi.fn();
    renderAssistant({
      missingFields: [],
      validationResult: {
        errors: [{
          id: "invalid-nationality",
          fieldName: "nationality",
          message: "Nationality must use an official option.",
          severity: "error",
        }],
        warnings: [],
      },
      renderIssueField: (issue) => (
        <label>
          Nationality
          <input aria-label="Nationality" defaultValue={issue.fieldName} />
        </label>
      ),
      onJumpToIssue,
    });

    expect(screen.getByRole("textbox", { name: "Nationality" })).toHaveValue("nationality");
    fireEvent.click(screen.getByRole("button", { name: "Edit in the original form" }));
    expect(onJumpToIssue).toHaveBeenCalledExactlyOnceWith("nationality");
  });

  it("requires another validation after an edited passing result", async () => {
    const { props } = renderAssistant({
      missingFields: [],
      validationResult: {
        errors: [],
        warnings: [],
        warningsAcknowledged: true,
        dirty: true,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Review final answers" }));
    await waitFor(() => expect(props.onValidate).toHaveBeenCalledOnce());
    expect(props.onGoToReview).not.toHaveBeenCalled();
  });

  it("revalidates an edited warning instead of acknowledging stale risk", async () => {
    const { props } = renderAssistant({
      missingFields: [],
      validationResult: {
        errors: [],
        warnings: [{ id: "timing", message: "Please confirm the timing." }],
        warningsAcknowledged: false,
        dirty: true,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Review final answers" }));
    await waitFor(() => expect(props.onValidate).toHaveBeenCalledOnce());
    expect(props.onAcknowledgeWarnings).not.toHaveBeenCalled();
  });

  it("keeps warning acknowledgement in the conversation before final review", async () => {
    const { props } = renderAssistant({
      missingFields: [],
      validationResult: {
        errors: [],
        warnings: [{ id: "warning", message: "Please confirm the timing warning." }],
        warningsAcknowledged: false,
      },
    });
    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });

    fireEvent.click(within(conversation).getByRole("button", { name: "Keep these answers and continue" }));
    expect(props.onAcknowledgeWarnings).toHaveBeenCalledOnce();
    expect(props.onValidate).not.toHaveBeenCalled();
    expect(props.onGoToReview).not.toHaveBeenCalled();
    await waitFor(() => expect(within(conversation).getByRole("button", { name: "Keep these answers and continue" })).toBeEnabled());
  });

  it("requires a suspicious answer to be double-checked before final review", async () => {
    const suspiciousName = {
      id: "suspicious_answer:surname",
      fieldName: "surname",
      message: "Surname is “123”, which doesn't look like a real name. Please double-check it.",
      severity: "warning" as const,
    };
    const { props, rerender } = renderAssistant({
      missingFields: [],
      validationResult: { errors: [], warnings: [suspiciousName], warningsAcknowledged: false },
    });
    const conversation = screen.getByRole("log", { name: "Form filling assistant conversation" });

    expect(within(conversation).getByText(suspiciousName.message)).toBeInTheDocument();
    expect(within(conversation).queryByRole("button", { name: "Review final answers" })).not.toBeInTheDocument();
    fireEvent.click(within(conversation).getByRole("button", { name: "Keep these answers and continue" }));
    await waitFor(() => expect(props.onAcknowledgeWarnings).toHaveBeenCalledOnce());
    expect(props.onGoToReview).not.toHaveBeenCalled();

    rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FormFillingAssistant
          {...props}
          validationResult={{ errors: [], warnings: [suspiciousName], warningsAcknowledged: true }}
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(within(conversation).getByRole("button", { name: "Go to final review" }));
    await waitFor(() => expect(props.onGoToReview).toHaveBeenCalledOnce());
  });

  it("sends only explicit text submissions", () => {
    const { props } = renderAssistant();
    const textarea = screen.getByRole("textbox", { name: "Message for the form filling assistant" });

    fireEvent.change(textarea, { target: { value: "My passport number is A1234567" } });
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });

    expect(props.onSend).toHaveBeenCalledWith("My passport number is A1234567");
    expect(textarea).toHaveValue("");
  });

  it("queues a message sent while the assistant is thinking and sends it after the reply", () => {
    const { props, rerender } = renderAssistant({ loading: true });
    const textarea = screen.getByRole("textbox", { name: "Message for the form filling assistant" });
    const sendButton = screen.getByRole("button", { name: "Send message" });

    expect(textarea).toBeEnabled();
    fireEvent.change(textarea, { target: { value: "My next answer" } });
    expect(textarea).toHaveValue("My next answer");
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });

    expect(props.onSend).not.toHaveBeenCalled();
    expect(textarea).toHaveValue("My next answer");
    expect(screen.getByText("Sends after this reply")).toBeInTheDocument();
    expect(sendButton).toBeDisabled();

    rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FormFillingAssistant {...props} loading={false} />
      </NextIntlClientProvider>,
    );

    expect(props.onSend).toHaveBeenCalledWith("My next answer");
    expect(textarea).toHaveValue("");
  });

  it("keeps the answer and shows a provider outage instead of repeating the question", async () => {
    const providerError = Object.assign(new Error("Provider unavailable"), {
      code: FORM_ASSISTANT_PROVIDERS_UNAVAILABLE_CODE,
    });
    renderAssistant({ onSend: vi.fn().mockRejectedValue(providerError) });
    const textarea = screen.getByRole("textbox", { name: "Message for the form filling assistant" });

    fireEvent.change(textarea, { target: { value: "张" } });
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The AI service is temporarily unavailable. Your answer was not saved",
    );
    expect(textarea).toHaveValue("张");
  });

  it("transcribes a recording into the composer without sending it", async () => {
    const trackStop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });

    class MockMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      state: RecordingState = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) } as BlobEvent);
        this.onstop?.();
      }
    }

    type RecordingState = "inactive" | "recording";
    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: MockMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
      writable: true,
    });

    const { props } = renderAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({ audio: true }));
    fireEvent.click(screen.getByRole("button", { name: "Stop voice input" }));

    const textarea = screen.getByRole("textbox", { name: "Message for the form filling assistant" });
    await waitFor(() => expect(textarea).toHaveValue("A1234567"));
    expect(props.onSend).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
  });

  it("renders transcription failures with the canonical client error alert", async () => {
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });

    class FailedTranscriptionMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      state: "inactive" | "recording" = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;

      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) } as BlobEvent);
        this.onstop?.();
      }
    }

    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: FailedTranscriptionMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
      writable: true,
    });

    renderAssistant({ onTranscribe: vi.fn().mockRejectedValue(new Error("provider failed")) });
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Stop voice input" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "The recording could not be transcribed. Please try again or type your answer."
    );
    expect(alert).toHaveAttribute("data-client-error-alert");
    expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).toBeEnabled();
  });

  it("keeps typing available when microphone permission is denied", async () => {
    class PermissionMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
    }
    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: PermissionMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new Error("NotAllowedError")) },
      writable: true,
    });

    renderAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Microphone access was not granted");
    expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).toBeEnabled();
  });

  it("cancels recording without calling transcription", async () => {
    const trackStop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });

    class CancelMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      state: "inactive" | "recording" = "inactive";
      mimeType = "audio/webm";
      onstop: (() => void) | null = null;
      ondataavailable: ((event: BlobEvent) => void) | null = null;

      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }

    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: CancelMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
      writable: true,
    });

    const { props } = renderAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Start voice input" })).toBeInTheDocument());
    expect(props.onTranscribe).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
  });

  it("stops and discards an active recording when the application becomes read-only", async () => {
    const trackStop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });

    class ReadOnlyMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      state: "inactive" | "recording" = "inactive";
      mimeType = "audio/webm";
      onstop: (() => void) | null = null;
      ondataavailable: ((event: BlobEvent) => void) | null = null;

      constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }

    Object.defineProperty(globalThis, "MediaRecorder", {
      configurable: true,
      value: ReadOnlyMediaRecorder,
      writable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
      writable: true,
    });

    const view = renderAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());

    view.rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FormFillingAssistant {...view.props} readOnly />
      </NextIntlClientProvider>,
    );

    await waitFor(() => expect(trackStop).toHaveBeenCalled());
    expect(view.props.onTranscribe).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).toBeDisabled();
  });

  describe("with the browser's built-in speech recognition", () => {
    type SpeechHandler = ((event: unknown) => void) | null;

    class FakeSpeechRecognition {
      static instances: FakeSpeechRecognition[] = [];
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: SpeechHandler = null;
      onerror: SpeechHandler = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn(() => this.onend?.());
      abort = vi.fn(() => this.onend?.());

      constructor() {
        FakeSpeechRecognition.instances.push(this);
      }

      hear(text: string, isFinal: boolean) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
      }
    }

    function installSpeech() {
      FakeSpeechRecognition.instances = [];
      Object.defineProperty(window, "webkitSpeechRecognition", {
        configurable: true,
        value: FakeSpeechRecognition,
        writable: true,
      });
    }

    afterEach(() => {
      Reflect.deleteProperty(window, "webkitSpeechRecognition");
    });

    it("writes recognised words into the composer without uploading or sending them", async () => {
      installSpeech();
      const getUserMedia = vi.fn();
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia }, writable: true });
      const { props } = renderAssistant();

      fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
      const recognition = FakeSpeechRecognition.instances[0];
      expect(recognition.lang).toBe("en-US");
      expect(recognition.start).toHaveBeenCalled();

      recognition.hear("A12", false);
      const textarea = screen.getByRole("textbox", { name: "Message for the form filling assistant" });
      await waitFor(() => expect(textarea).toHaveValue("A12"));
      recognition.hear("A1234567", true);
      fireEvent.click(screen.getByRole("button", { name: "Stop voice input" }));

      await waitFor(() => expect(textarea).toHaveValue("A1234567"));
      expect(props.onTranscribe).not.toHaveBeenCalled();
      expect(props.onSend).not.toHaveBeenCalled();
      expect(getUserMedia).not.toHaveBeenCalled();
    });

    it("recognises Chinese for a Chinese interface", () => {
      installSpeech();
      renderAssistant({ locale: "zh-CN", isZh: true });
      fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
      expect(FakeSpeechRecognition.instances[0].lang).toBe("zh-CN");
    });

    it("explains a blocked speech service and keeps the composer usable", async () => {
      installSpeech();
      renderAssistant();
      fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
      const recognition = FakeSpeechRecognition.instances[0];
      recognition.onerror?.({ error: "network" });
      recognition.onend?.();

      expect(await screen.findByText(/speech service can't be reached.*Edge or Safari/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Start voice input" })).toBeTruthy();
    });
  });

  describe("browsers without speech recognition", () => {
    it("says so on the button and never starts a recording that cannot be transcribed", async () => {
      vi.stubEnv("NEXT_PUBLIC_FORM_ASSISTANT_SERVER_TRANSCRIPTION", "");
      const getUserMedia = vi.fn();
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia }, writable: true });
      Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {}, writable: true });
      const { props } = renderAssistant();

      const button = screen.getByRole("button", { name: "Start voice input" });
      await waitFor(() => expect(button).toHaveAttribute("data-voice-supported", "false"));
      expect(button).toHaveAttribute("title", expect.stringMatching(/Edge or Safari/));

      fireEvent.click(button);
      expect(await screen.findByText(/isn't available in this browser/)).toBeTruthy();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(props.onTranscribe).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox", { name: "Message for the form filling assistant" })).not.toBeDisabled();
    });
  });
});
