/**
 * Canonical SubmissionResult — written by per-country runners to
 * applications.submission_result (JSONB). User-facing.
 *
 * MIRROR THIS FILE in:
 *   - viza-be/agent-backend/src/types/submission-result.ts
 *   - viza-fe/internal-website/lib/submission-result.ts
 *
 * Discriminated by `country`. Status semantics:
 *   - submitted              terminal success (form fully submitted on portal)
 *   - stopped_at_sign        US: reached sign-and-submit gate, halted intentionally
 *   - stopped_at_pay         FR/UK/VN: reached payment gate, halted per policy
 *   - stopped_at_review      AU: form filled to the Review page; user must
 *                            log in to ImmiAccount and click Submit themselves
 *                            (legal requirement — VIZA cannot submit on the
 *                            user's behalf for Subclass 600).
 *   - submitted_pending_email VN: data captured, user must complete payment
 *                            externally; PDF arrives by email post-approval
 *   - registered             UK: account registered, application not yet started
 *   - appointment_held       FR: appointment slot tentatively held pre-payment
 *   - final_review_required FR: official draft created; applicant/operator
 *                            must review before final validation/payment
 *   - submitted              FR: application lodged through the France-Visas
 *                            visa-center handoff; offline payment/biometrics
 *                            may still be due at the visa center
 *   - submitted_mock         Dry-run only: internal lifecycle completed without
 *                            touching an official portal
 *   - unsupported            Controlled unsupported-country state
 *   - needs_user_action      Safe halt at a human checkpoint such as payment,
 *                            CAPTCHA, final review, or applicant submit
 *   - stopped_at_captcha     TW legacy rows: every field filled, halted at
 *                            the CAPTCHA + "確認資料" submit boundary.
 */

export type SubmissionResult =
  | UsSubmissionResult
  | FrSubmissionResult
  | UkSubmissionResult
  | VnSubmissionResult
  | SgArrivalCardSubmissionResult
  | DigitalArrivalCardSubmissionResult
  | JpVisitJapanWebSubmissionResult
  | KeEtaSubmissionResult
  | AuSubmissionResult
  | JpSubmissionResult
  | TwSubmissionResult
  | KrSubmissionResult
  | GenericEvisaSubmissionResult
  | GenericSubmissionResult;

export interface GenericEvisaSubmissionResult {
  country: "ID" | "EG" | "SA" | "MY" | "TH" | "AE" | "CA" | "TR" | "IT" | "IN";
  status: "submitted" | "stopped_at_pay" | "form_ready_for_agency";
  reference?: string;
  portalUrl?: string;
  artifactStoragePath?: string;
}

export interface UsSubmissionResult {
  country: "US";
  status: "stopped_at_sign" | "stopped_at_pay" | "submitted";
  applicationId: string;        // CEAC App ID, AA\w{8,10}
  confirmationNumber?: string;
  submittedAt?: string;
  surnameFirst5: string;        // uppercased first 5 chars of surname
  yearOfBirth: number;
  securityQuestion: string;
  /**
   * Legacy plaintext field kept optional for old rows only. New live-assisted
   * rows must write securityAnswerCipher and display a redacted placeholder.
   */
  securityAnswer?: string;
  securityAnswerCipher?: string;
  /**
   * The official photo service kept failing, so the DS-160 continued without
   * a photo. The applicant must bring a printed photo to the interview.
   */
  photoSkipped?: boolean;
  embassyOrConsulate: string;
  retrievalUrl: string;         // canonical CEAC retrieval entry URL
  datStoragePath?: string;      // bucket path; FE mints signed URL on demand
  confirmationPdfStoragePath?: string;
  applicationPdfStoragePath?: string;
  emailConfirmationPdfStoragePath?: string;
  finalSubmissionMode?: "applicant_handoff" | "external_verified";
  evidence?: {
    source?: "ceac_confirmation_page" | string;
    submittedAt?: string;
    confirmationText?: string;
    screenshotPath?: string;
  };
}

export interface FrSubmissionResult {
  country: "FR";
  status: "appointment_held" | "stopped_at_pay" | "final_review_required" | "submitted";
  mode?: "dry_run" | "live_assisted";
  provider?: "france_visas_dry_run" | "france_visas_live";
  applicationReference: string; // 13-digit FV reference; redacted for live-assisted rows
  reviewDiffStatus?: "not_run" | "passed" | "failed";
  /** How long each France-Visas phase took in this run (ops diagnostics). */
  stepTimings?: Array<{ phase: string; ms: number }>;
  manualAction?: {
    type:
      | "captcha"
      | "login_required"
      | "account_creation_required"
      | "email_verification_required"
      | "final_review_required"
      | "final_validation_required"
      | "payment_required"
      | "appointment_required"
      | "layout_changed"
      | "official_portal_error";
    status: "open" | "completed";
    instructions: string;
    evidence?: {
      filledSelectors?: string[];
      missingUploads?: string[];
      screenshotPath?: string | null;
      fillAuditFailures?: Array<{
        selector: string;
        expected: string;
        actual: string | null;
        ok: boolean;
        reason?: "missing_selector" | "empty_value" | "value_mismatch" | "radio_not_checked";
      }>;
    };
  };
  paymentStatus?: "not_required" | "manual_required" | "blocked" | "paid";
  appointmentStatus?: "not_required" | "manual_required" | "blocked" | "booked";
  officialStatus?:
    | "draft_prefilled"
    | "official_record_created"
    | "official_record_confirmed"
    | "appointment_required"
    | "payment_required"
    | "lodged_at_visa_centre";
  appointment?: {
    centerName: string;
    address: string;
    atIso: string;              // ISO-8601
  };
  printablePdfStoragePath?: string; // bucket path
  fieldFallbacks?: Array<{
    step: "step2" | "step5";
    field: string;
    reason: "missing" | "contains_non_latin" | "invalid_format";
    originalPreview: string | null;
    fallbackValue: string;
    vizaRuleSuggestion: string;
  }>;
  postConfirmationContinue?: {
    clickedDeclare: boolean;
    clickedContinue: boolean;
    clickedImportantYes?: boolean;
    clickedRateContinue?: boolean;
    clickedVisaCenterCertification?: boolean;
    clickedSubmitToVisaCenter?: boolean;
    clickedFinalComplete?: boolean;
    finalPdfPath?: string | null;
    feeText?: string | null;
    visaCenterText?: string | null;
    resultingUrl: string;
  };
}

export interface UkSubmissionResult {
  country: "UK";
  status:
    | "registered"
    | "needs_attention"
    | "stopped_at_pay"
    | "funding_required"
    | "payment_pending"
    | "payment_review_required"
    | "paid";
  paymentStatus?: "funding_required" | "pending" | "review_required" | "paid";
  paymentStateCode?: string;
  staffReviewCode?: string;
  /** Verified runner checkpoint. This is additive so historical rows remain readable. */
  checkpoint?: "registration" | "form_incomplete" | "review" | "declaration" | "payment";
  /** Safe operator/applicant-facing explanation for non-terminal checkpoints. */
  reason?: string;
  officialFeeReceiptId?: string;
  applicationReference?: string;
  /** @deprecated Legacy rows only; new runners must never write portal handoff data. */
  portalUrl?: string;
  /** @deprecated Legacy rows only; credentials belong in uk_accounts. */
  portalUsername?: string;
  /** @deprecated Legacy rows only; credentials belong in uk_accounts. */
  generatedPasswordCipher?: string;
  prefillProgress?: {
    pagesFilled: number;
    pagesSkipped: number;
    totalPages: number;
  };
}

/**
 * Taiwan Online Entry Permit (旅居海外大陸地區人民申請來臺觀光入境許可). No persistent
 * portal account exists for this country (the official site verifies the
 * applicant's email via a one-time OTP inline during automation, not a
 * registered account like UkSubmissionResult). Current automation solves the
 * final image CAPTCHA through the shared 2captcha client and clicks
 * "確認資料"; legacy rows may still show stopped_at_captcha. The real
 * government fee (NT$600 / NT$1,000) is only payable after National
 * Immigration Agency approval, in a separate later session on the official
 * site, so the FE must not build any "pay now" UI for this result.
 */
export interface TwSubmissionResult {
  country: "TW";
  status: "stopped_at_captcha" | "submitted" | "failed";
  /** The official portal URL captured at the terminal state. */
  portalUrl?: string;
  /** 20-digit temporary save number or 12-digit submission number, if captured. */
  caseNumber?: string;
  pagesFilled?: string[];
  capturedAt?: string;
  /** Legacy handoff fields remain readable for historical rows only. */
  handoffId?: string;
  handoffExpiresAt?: string;
  officialTermsConsent?: {
    version: "tw_official_terms_v1";
    entryPromptAccepted: true;
    termsModalAccepted: true;
    recordedAt: string;
    source: "viza_final_confirmation";
  };
  submittedAt?: string;
  /** Applicant-handoff rows (2026-11): the applicant clicked the official submit themselves. */
  submittedBy?: "applicant_on_official_portal";
  officialReceipt?: {
    /**
     * `official_portal_after_applicant_submit`: read by the official-handoff
     * watcher after the applicant's own submit (current). The other value is
     * kept readable for historical VIZA-submitted rows only.
     */
    source: "official_portal_after_applicant_submit" | "official_success_page_with_application_number";
    capturedAt: string;
    portalUrl: string;
    caseNumber: string;
    reference?: string;
    officialState?: string;
    confirmationText?: string;
  };
  /** Historical rows only: VIZA no longer solves the final CAPTCHA or submits. */
  captchaAutoFilled?: boolean;
  captchaSolve?: {
    solve: {
      solveId: string;
      durationMs: number;
      text: "[redacted]";
      userAgent?: string;
    };
    telemetry: Array<{
      solveId: string;
      durationMs: number;
      attempt: number;
      outcome: "solved" | "wrong_answer_retry" | "failed";
    }>;
  };
  /** Present on "failed". */
  error?: string;
  url?: string;
}

export interface VnSubmissionResult {
  country: "VN";
  status:
    | "official_landing_reached"
    | "note_modal_required"
    | "captcha_required"
    | "upload_required"
    | "official_form_reached"
    | "layout_changed"
    | "official_portal_error"
    | "needs_manual_verification"
    | "stopped_at_pay"
    | "submitted_pending_email";
  mode?: "dry_run" | "live_assisted";
  provider?: "vietnam_evisa_dry_run" | "vietnam_evisa_live";
  portalUrl?: string;
  checkpoint?: string;
  registrationCode?: string;
  submittedAtIso?: string;
  noticeText?: "Your e-visa PDF will be emailed within ~3 working days.";
  manualAction?: {
    type:
      | "note_modal_required"
      | "captcha_required"
      | "upload_required"
      | "payment_required"
      | "official_fee_payment_review_required"
      | "final_submit_required"
      | "layout_changed"
      | "official_portal_error"
      | "needs_manual_verification";
    status: "open" | "completed";
    instructions: string;
    screenshotUrl?: string;
  };
  paymentStatus?: "not_required" | "manual_required" | "blocked" | "paid";
}

export interface SgArrivalCardSubmissionResult {
  country: "SG";
  visaType: "SG_ARRIVAL_CARD";
  status:
    | "scheduled"
    | "submitted"
    | "validation_failed"
    | "official_portal_handoff_required"
    | "official_portal_error";
  mode: "live_assisted";
  provider: "sg_arrival_card_live";
  applicationId: string;
  submitted: boolean;
  confirmationNumber?: string | null;
  referenceNumber?: string | null;
  portalUrl: string;
  portalResponseSummary: string;
  /** submission-artifacts bucket path for the ICA confirmation PDF. */
  confirmationPdfStoragePath?: string | null;
  resultEvidence?: {
    authoritativeRead?: {
      source: "official_registration_result_read";
      postSubmitRead: true;
      referenceNumber: string;
      stableReference: true;
    } | null;
    qrRender?: {
      renderer: "official_client_reference_qr";
      renderedForReference: string;
      rendered: true;
      referenceValueValidated: true;
    } | null;
  };
  errorDetails?: {
    code: string;
    message: string;
    missingFields?: string[];
  };
  artifacts?: {
    screenshots?: string[];
    pdfs?: string[];
    logs?: string[];
    traces?: string[];
  };
  payloadSummary?: {
    purposeOfTravel?: string | null;
    arrivalDate?: string | null;
    modeOfTravel?: string | null;
    transportNumber?: string | null;
    accommodationAddressProvided: boolean;
  };
}

export interface DigitalArrivalCardSubmissionResult {
  country: "MY" | "TH" | "PH" | "VN" | "KR";
  visaType: "MY_MDAC_ARRIVAL_CARD" | "TH_TDAC_ARRIVAL_CARD" | "PH_ETRAVEL_ARRIVAL_CARD" | "PH_ETRAVEL_DEPARTURE_CARD" | "VN_PREARRIVAL_DECLARATION" | "KR_E_ARRIVAL_CARD";
  status: "submitted" | "scheduled" | "blocked" | "validation_failed" | "official_portal_error";
  mode: "live_assisted";
  provider: "malaysia_mdac_live" | "thailand_tdac_live" | "philippines_etravel_live" | "vietnam_prearrival_live" | "korea_e_arrival_card_live";
  applicationId: string;
  submitted: boolean;
  /** Official Korea e-Arrival Card issue number, when returned. */
  issueNumber?: string | null;
  /** Timestamp captured from the official confirmation page. */
  submittedAt?: string | null;
  /** Official validity is 72 hours from a successful submission. */
  validUntil?: string | null;
  /** Queue/window metadata shared by arrival-card products. */
  scheduledFor?: string | null;
  arrivalDate?: string | null;
  departureDate?: string | null;
  confirmationNumber?: string | null;
  referenceNumber?: string | null;
  portalUrl: string;
  portalResponseSummary: string;
  confirmationPdfStoragePath?: string | null;
  errorDetails?: {
    code: string;
    message: string;
    missingFields?: string[];
  };
  artifacts?: {
    screenshots?: string[];
    qrCodes?: string[];
    pdfs?: string[];
    logs?: string[];
    traces?: string[];
  };
  payloadSummary?: {
    arrivalDate?: string | null;
    departureDate?: string | null;
    modeOfTravel?: string | null;
    transportNumber?: string | null;
    accommodationAddressProvided: boolean;
  };
}

/** Japan Visit Japan Web. Success requires an official QR artifact. */
export interface JpVisitJapanWebSubmissionResult {
  country: "JP";
  visaType: "JP_VISIT_JAPAN_WEB";
  status: "qr_ready" | "blocked" | "validation_failed" | "official_portal_error";
  mode: "live_assisted" | "dry_run";
  provider: "jp_visit_japan_web_live";
  applicationId: string;
  submitted: boolean;
  qrReady: boolean;
  referenceNumber?: string | null;
  submittedAt?: string | null;
  portalUrl: string;
  portalResponseSummary: string;
  errorDetails?: {
    code: string;
    message: string;
    missingFields?: string[];
  };
  artifacts?: {
    screenshots: string[];
    qrCodes: string[];
    logs: string[];
    traces: string[];
  };
}

/** Kenya eTA. Approval is only authoritative with an official PDF artifact. */
export interface KeEtaSubmissionResult {
  country: "KE";
  visaType: "KE_ETA";
  status: "submitted" | "approved" | "rejected" | "blocked" | "validation_failed" | "official_portal_error";
  mode: "live_assisted" | "dry_run";
  provider: "ke_eta_live";
  applicationId: string;
  submitted: boolean;
  officialReference?: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  portalUrl: string;
  portalResponseSummary: string;
  paymentReceipt?: string | null;
  approvalPdfStoragePath?: string | null;
  errorDetails?: {
    code: string;
    message: string;
    missingFields?: string[];
  };
  artifacts?: {
    screenshots: string[];
    pdfs: string[];
    logs: string[];
    traces: string[];
  };
}

export interface AuSubmissionResult {
  country: "AU";
  status: "stopped_at_review";
  /** Transaction Reference Number assigned by ImmiAccount to the draft. */
  trn: string;
  /** ImmiAccount applications dashboard URL (resume + submit entry point). */
  portalUrl: string;
  /** ImmiAccount username surfaced back to the applicant for reference. */
  portalUsername: string;
  /** submission-artifacts bucket path; FE mints a signed URL on demand. */
  reviewScreenshotStoragePath?: string;
}

export interface JpSubmissionResult {
  country: "JP";
  /**
   * JP_TOURIST has no online submission portal — the schema is paper-form
   * only, delivered to a designated travel agency (JVAC China). When the
   * applicant finishes the wizard, VIZA renders the MOFA "Application for
   * Visa" Form A as a PDF and surfaces a download CTA. The terminal state
   * is "form_ready_for_agency": the applicant downloads, prints, hands to
   * the agency.
   */
  status: "form_ready_for_agency";
  applicationId: string;
  /**
   * URL the FE hits to stream the filled MOFA Form A PDF. Caller-facing —
   * resolved relative to the website origin.
   */
  formAPdfUrl: string;
}

export interface KrSubmissionResult {
  country: "KR";
  status: "form_ready_for_kvac" | "official_eform_required" | "official_eform_ready";
  applicationId: string;
  annex17PdfUrl?: string | null;
  officialEformPdfStoragePath?: string | null;
  officialEformApplicationNumber?: string | null;
  officialEformPortalUrl?: string | null;
  officialEformStatus?:
    | "not_started"
    | "queued"
    | "processing"
    | "manual_action_required"
    | "ready"
    | "failed";
  manualAction?: {
    type:
      | "official_eform_generation_required"
      | "official_eform_portal_review_required"
      | "official_eform_unsupported_for_post"
      | "official_eform_download_required"
      | "official_portal_error";
    status: "open" | "completed";
    instructions: string;
  };
  recommendedCenter?: {
    code: string;
    nameEn: string;
    nameZh: string;
    bookingUrl: string;
    addressZh: string;
  };
  appointmentStatus?: string | null;
}

export interface GenericSubmissionResult {
  country: "GENERIC";
  targetCountry: string;
  visaType: string;
  status: "submitted_mock" | "unsupported" | "action_required";
  mode: "dry_run" | "live_assisted";
  applicationId: string;
  confirmationNumber?: string;
  portalUrl?: string;
  actionType?: string;
  actionInstructions?: string;
  implementationStatus:
    | "implemented"
    | "sandbox_only"
    | "dry_run_only"
    | "partial"
    | "not_started"
    | "blocked";
  message: string;
}

export type SubmissionResultStatus =
  | "waiting"
  | "scheduled"
  | "processing"
  | "needs_user_action"
  | "completed"
  | "stalled"
  | "submitted"
  | "qr_ready"
  | "approved"
  | "rejected"
  | "needs_attention"
  | "submitted_mock"
  | "unsupported"
  | "action_required"
  | "stopped_at_sign"
  | "stopped_at_pay"
  | "stopped_at_review"
  | "final_review_required"
  | "blocked"
  | "form_ready_for_agency"
  | "form_ready_for_kvac"
  | "failed";
