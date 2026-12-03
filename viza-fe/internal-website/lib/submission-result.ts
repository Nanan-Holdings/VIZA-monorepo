/**
 * Canonical SubmissionResult — read from applications.submission_result.
 *
 * MIRROR OF viza-be/agent-backend/src/types/submission-result.ts.
 * Keep these two files byte-equivalent below the file-header comment.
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
 *   - handed_to_team         MANUAL: no automation for this product; the
 *                            applicant handed a complete application to the
 *                            VIZA team, who file it on the official site.
 *                            Staff replace it with the official outcome.
 *   - stopped_at_captcha     TW legacy rows: form filled to the CAPTCHA +
 *                            "確認資料" submit step; halted intentionally.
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
  | GenericSubmissionResult
  | GenericEvisaSubmissionResult
  | ManualHandoffSubmissionResult;

/** A product with no automated submission, handed to the VIZA team. The
    retry-submission route writes handed_to_team; staff move it on with
    "Record outcome" in admin (submitted, approved, refused, needs_info),
    keeping the same object so the applicant's status step can show it. */
export interface ManualHandoffSubmissionResult {
  country: "MANUAL";
  status: "handed_to_team" | "submitted" | "approved" | "refused" | "needs_info";
  handedAt: string;
  destinationCountry: string | null;
  visaType: string | null;
  /** Government reference once filed. */
  reference?: string | null;
  /** When the current status was recorded. */
  updatedAt?: string | null;
  /** Staff message to the applicant: the refusal reason or what is needed. */
  notes?: string | null;
}

/**
 * POR-006: generic e-Visa result for the launch countries that share the
 * standard halt/submit/paper outcome shape (no bespoke card needed): ID, EG,
 * SA, MY, TH, AE, CA, TR, IT, IN. Rendered by GenericEvisaResultCard.
 * NOTE: the BE mirror (agent-backend submission-result.ts) should add the same
 * member to stay byte-equivalent — tracked sync (the BE drives what's written).
 */
export interface GenericEvisaSubmissionResult {
  country: "ID" | "EG" | "SA" | "MY" | "TH" | "AE" | "CA" | "TR" | "IT" | "IN";
  /** submitted = filed to pre-pay step; stopped_at_pay = halted before gov pay; form_ready_for_agency = paper/VFS pack. */
  status: "submitted" | "stopped_at_pay" | "form_ready_for_agency";
  /** Portal reference / registration code, when captured. */
  reference?: string;
  /** Official portal URL, including payment/resume URL when the runner reached a handoff page. */
  portalUrl?: string;
  /** submission-artifacts bucket path for the e-visa / confirmation PDF. */
  artifactStoragePath?: string;
  /** Set when the applicant submitted on the official site through a VIZA handoff. */
  submittedBy?: "applicant_on_official_portal";
  /** The still-open official session the applicant can return to, e.g. to pay. */
  handoffId?: string;
  handoffExpiresAt?: string;
  /** Official page evidence captured read-only after the applicant submitted. */
  officialReceipt?: {
    source: "official_portal_after_applicant_submit";
    reference: string;
    portalUrl: string;
    capturedAt: string;
    officialState: string;
  };
}

export interface UsSubmissionResult {
  country: "US";
  status: "stopped_at_sign" | "stopped_at_pay" | "submitted";
  applicationId: string;
  confirmationNumber?: string;
  submittedAt?: string;
  surnameFirst5: string;
  yearOfBirth: number;
  securityQuestion: string;
  securityAnswer?: string;
  securityAnswerCipher?: string;
  /** The official photo service kept failing; the applicant must bring a printed photo. */
  photoSkipped?: boolean;
  embassyOrConsulate: string;
  retrievalUrl: string;
  datStoragePath?: string;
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
  applicationReference: string;
  reviewDiffStatus?: "not_run" | "passed" | "failed";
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
    atIso: string;
  };
  printablePdfStoragePath?: string;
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
  /** The durable official-portal checkpoint that explains the current status. */
  checkpoint?: "registration" | "form_incomplete" | "review" | "declaration" | "payment";
  /** Safe operator/applicant-facing explanation for a needs-attention checkpoint. */
  reason?: string;
  paymentStatus?: "funding_required" | "pending" | "review_required" | "paid";
  paymentStateCode?: string;
  staffReviewCode?: string;
  officialFeeReceiptId?: string;
  applicationReference?: string;
  /** @deprecated Legacy rows only; new runners must never write portal handoff data. */
  portalUrl?: string;
  /** @deprecated Legacy rows only; credentials belong in uk_accounts. */
  portalUsername?: string;
  /** @deprecated Legacy rows only; credentials belong in uk_accounts. */
  generatedPasswordCipher?: string;
  /** Optional prefill progress summary (pre-existing field; not currently populated). */
  prefillProgress?: {
    pagesFilled: number;
    pagesSkipped: number;
    totalPages: number;
  };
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
      | "final_submit_required"
      | "layout_changed"
      | "official_portal_error"
      | "needs_manual_verification";
    status: "open" | "completed";
    instructions: string;
    screenshotUrl?: string;
  };
  paymentStatus?: "not_required" | "manual_required" | "blocked" | "paid";
  /** Set by settle_official_applicant_handoff (0211) when the applicant submitted on the official site. */
  submittedBy?: "applicant_on_official_portal";
  handoffId?: string;
  handoffExpiresAt?: string;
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
  issueNumber?: string | null;
  confirmationNumber?: string | null;
  referenceNumber?: string | null;
  submittedAt?: string | null;
  validUntil?: string | null;
  scheduledFor?: string | null;
  arrivalDate?: string | null;
  departureDate?: string | null;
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

/** Kenya eTA. Approval is authoritative only with an official PDF artifact. */
export interface KeEtaSubmissionResult {
  country: "KE";
  visaType: "KE_ETA";
  status:
    | "submitted"
    | "approved"
    | "rejected"
    | "blocked"
    | "validation_failed"
    | "official_portal_error";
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

/**
 * TW_ENTRY_PERMIT — Taiwan Online Entry Permit (旅居海外大陸地區人民申請來臺
 * 觀光入境許可). No persistent portal account exists for this country (the
 * official site verifies the applicant's email via a one-time OTP inline
 * during automation, not a registered account like `UkSubmissionResult`).
 * The automation may log in, pass OTP, fill answers, upload files, validate
 * the visible official page, solve the final image CAPTCHA, and click the NIA
 * "確認資料" submit button. Legacy rows may still show stopped_at_captcha.
 */
export type TwSubmissionStatus =
  | "queued"
  | "logging_in"
  | "otp_required"
  | "filling"
  | "uploading"
  | "validating"
  | "stopped_at_captcha"
  | "submitted"
  | "failed";

export interface TwSubmissionResult {
  country: "TW";
  status: TwSubmissionStatus;
  /** 20-digit temporary save number if captured before the CAPTCHA boundary. */
  caseNumber?: string;
  /** Diagnostic only. A normal official URL is not a resumable handoff link. */
  portalUrl?: string;
  /** Section labels (e.g. "Delivery Location", "Applicant Identity") the automation filled before stopping. */
  pagesFilled?: string[];
  /** ISO timestamp the automation reached the CAPTCHA step. */
  capturedAt?: string;
  /** Opaque VIZA handoff id. Fetch the live URL through the authenticated API. */
  handoffId?: string;
  handoffExpiresAt?: string;
  submittedAt?: string;
  officialReceipt?: {
    source: "official_success_page_with_application_number";
    capturedAt: string;
    portalUrl: string;
    caseNumber: string;
    confirmationText?: string;
  };
  currentStage?: string | null;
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
  errorCode?: string;
  missingFields?: string[];
  missingDocuments?: string[];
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
      | "official_eform_first_page_filled"
      | "official_eform_portal_review_required"
      | "official_eform_unsupported_for_post"
      | "official_eform_download_required"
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
  | "needs_attention"
  | "completed"
  | "stalled"
  | "submitted"
  | "qr_ready"
  | "approved"
  | "rejected"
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
  | "failed"
  | "cancelled";
