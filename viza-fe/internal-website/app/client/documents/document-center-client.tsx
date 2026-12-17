"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocale } from "next-intl";
import {
  ArrowRight,
  CheckCircle as CheckCircle2,
  ArrowSquareOut as ExternalLink,
  File as FileCheck2,
  FileText,
  CircleNotch as Loader2,
  ArrowClockwise as RefreshCw,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { AiAssistButton } from "@/components/ui/ai-assist-button";
import { FieldGuidancePanel } from "@/components/field-guidance-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DocumentUploadField,
  documentUploadStatusLabel,
  type DocumentUploadStatus,
} from "@/components/ui/document-upload-field";
import { SupportingDocumentCard } from "@/components/ui/supporting-document-card";
import { PhotoCropTool } from "@/components/application-steps/photo-crop-tool";
import { SmoothProgressBar } from "@/components/smooth-progress";
import { isChineseLocale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";
import { uploadApplicationDocumentFromClient } from "@/lib/document-upload-client";
import {
  APPLICATION_DOCUMENT_MAX_BYTES,
  formatAcceptHint,
  formatRejectedFileTypeMessage,
} from "@/lib/upload-accept";
import {
  DS160_PHOTO_ACCEPT,
  DS160_PHOTO_MAX_BYTES,
  getDs160PhotoErrorMessage,
  isDs160PhotoRequirement,
  validateDs160PhotoBytes,
} from "@/lib/ds160-photo-contract";
import { runFaceMatch, type FaceMatchActionResult } from "@/app/actions/face-match";
import type { FaceMatchConcern } from "@/lib/face/match";
import type { FieldGuidanceChatMessage } from "@/types/field-guidance";
import type { VisaFormFieldRow } from "@/types/visa-form-fields";
import {
  loadDocumentCenterData,
  removeApplicationDocument,
  reuseUniversalProfileDocument,
  type ApplicationDocument,
  type DocumentApplication,
  type DocumentCenterData,
  type DocumentRequirement,
  type ReusableProfileDocument,
} from "./actions";

interface DocumentCenterClientProps {
  initialData: DocumentCenterData | null;
  initialError: string | null;
  applicationId?: string | null;
  country?: string | null;
  visaType?: string | null;
  embedded?: boolean;
  hideApplicationSelector?: boolean;
  onlyRequirementKeys?: string[];
  excludeRequirementKeys?: string[];
  extraRequirements?: DocumentRequirement[];
  hideOptionalDocuments?: boolean;
  forceRequiredRequirementKeys?: string[];
  onDataChange?: (data: DocumentCenterData | null) => void;
  /**
   * The parent is still loading this same application's documents and will
   * pass them in as initialData; do not start a second identical request.
   */
  parentLoading?: boolean;
  onUploadComplete?: () => void;
  highlightRequirementKey?: string | null;
  onContinue?: () => void;
  continueLabel?: string;
  presentation?: "default" | "taiwan-inline";
}

interface DocumentViewState {
  requirement: DocumentRequirement;
  document: ApplicationDocument | null;
  status: DocumentStatusView;
}

interface DocumentStatusView {
  label: string;
  description: string;
  fieldStatus: DocumentUploadStatus;
  ready: boolean;
  needsUpload: boolean;
}

const TAIWAN_INLINE_UPLOAD_REQUIREMENTS = [
  "文件格式为 JPG、JPEG、PNG、BMP、PDF；上传的文件须清晰，身份证及护照上不能加上任何字句或图样，如“影印本”“COPY”等。",
  "文件须小于 1024K。",
  "上传文件如为中文及英文以外的文件，请再上传中文译本。",
  "应检附文件请依原证件大小扫描后，将文件名称重新命名为符合该文件内容的名称（例如：居留证正面.JPG）。",
  "如证件双面均载有资料，正、反面均须扫描后上传。",
] as const;

interface TravelSupportCandidate {
  id: string;
  title: string;
  updatedAt: string | null;
  itinerary: unknown[];
  travelState: Record<string, unknown>;
  itineryRows: unknown[];
  citySummary: string;
  sourceLabel: string;
}

type BusyTarget = {
  type: "upload" | "remove" | "travel" | "refresh" | "face_match";
  key: string;
} | null;

const TRAVEL_CHAT_ARCHIVE_VERSION = 1;
const DEFAULT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx";
/** Vietnam e-Visa portal limit for the portrait and passport images. */
const VIETNAM_OFFICIAL_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const PROFILE_PHOTO_DOCUMENT_TYPES = [
  "photo",
  "applicant_photo",
  "profile_photo",
  "formal_photo",
  "formal_photo_upload",
  "passport_photo",
  "portrait_photo",
] as const;
const PROFILE_SIGNATURE_DOCUMENT_TYPES = [
  "customs_signature_file",
  "electronic_signature",
  "signature",
  "signature_image",
] as const;
const PROFILE_PASSPORT_DOCUMENT_TYPES = [
  "passport_copy",
  "passport_bio_page",
  "passport_scan",
  "passport",
] as const;
const REUSABLE_PROFILE_DOCUMENT_TYPES = new Set<string>([
  ...PROFILE_PASSPORT_DOCUMENT_TYPES,
  ...PROFILE_PHOTO_DOCUMENT_TYPES,
  ...PROFILE_SIGNATURE_DOCUMENT_TYPES,
]);

function findReusableProfileDocument(
  documentType: string,
  savedDocuments: ReusableProfileDocument[],
): ReusableProfileDocument | null {
  let aliases: readonly string[] = [documentType];
  if (PROFILE_PASSPORT_DOCUMENT_TYPES.includes(
    documentType as (typeof PROFILE_PASSPORT_DOCUMENT_TYPES)[number],
  )) {
    aliases = PROFILE_PASSPORT_DOCUMENT_TYPES;
  } else if (PROFILE_PHOTO_DOCUMENT_TYPES.includes(
    documentType as (typeof PROFILE_PHOTO_DOCUMENT_TYPES)[number],
  )) {
    aliases = PROFILE_PHOTO_DOCUMENT_TYPES;
  } else if (PROFILE_SIGNATURE_DOCUMENT_TYPES.includes(
    documentType as (typeof PROFILE_SIGNATURE_DOCUMENT_TYPES)[number],
  )) {
    aliases = PROFILE_SIGNATURE_DOCUMENT_TYPES;
  }

  return savedDocuments.find((document) => aliases.includes(document.documentType)) ?? null;
}
const TW_ENTRY_PERMIT_REQUIREMENT_LABEL_ZH: Record<string, string> = {
  mainland_travel_document: "大陆地区所发尚余6个月以上效期之旅行证件或香港、澳门政府核发之非永久性居民旅行证件",
  eligibility_supporting_document_1: "有效学生签证（或再入国签证）及学校核发之3个月内在学证明",
  eligibility_supporting_document_2: "永久居留权证明",
  eligibility_supporting_document_3: "有现住地之出入境查验章戳之护照内页、工作签证及3个月内公司在职证明",
  eligibility_supporting_document_4: "现住地依亲居留权证明及等值新台币十万元以上存款证明",
  hk_macau_id_scan: "旅居香港或澳门之申请人，须附香港或澳门居民身份证（正、反面）及有效香港或澳门签证（11岁以下免附）",
  hk_macau_student_residency_document: "旅居香港或澳门之申请人，须附香港或澳门居民身份证（正、反面）及有效香港或澳门签证（11 岁以下免附）",
  minor_guardian_consent_document: "未成年且无法定代理人或监护人陪同来台者，应检附法定代理人同意书及亲属关系证明（如：出生证明、亲属关系公证书或同户之常住人口登记卡）或监护人同意书及监护证明文件。",
  other_supporting_document: "其他相关证明文件（若无要求则免附，申请人如旅居日本，请上传3个月内住民票）",
  other_nationality_passport_scan: "具有他国国籍护（证）照文件",
  mainland_id_card_scan: "大陆身份证（正、反面）",
};
const REQUIREMENT_LABEL_ZH: Record<string, string> = {
  passport_copy: "护照资料页",
  passport_bio_page: "护照资料页",
  passport: "护照资料页",
  photo: "证件照",
  applicant_photo: "个人证件照",
  profile_photo: "个人证件照",
  formal_photo: "证件照",
  formal_photo_upload: "证件照",
  passport_photo: "护照规格证件照",
  portrait_photo: "个人证件照",
  travel_itinerary: "旅行行程",
  return_ticket: "返程或续程机票",
  passport_validity_support: "护照有效期支持材料",
  bank_statement: "资金证明",
  flight_booking: "机票预订",
  hotel_booking: "住宿预订",
};
const REQUIREMENT_LABEL_EN: Record<string, string> = {
  passport_copy: "Passport bio page",
  passport_bio_page: "Passport bio page",
  passport: "Passport bio page",
  photo: "Passport-size photo",
  applicant_photo: "Profile photo",
  profile_photo: "Profile photo",
  formal_photo: "Passport-size photo",
  formal_photo_upload: "Passport-size photo",
  passport_photo: "Passport-size photo",
  portrait_photo: "Profile photo",
  travel_itinerary: "Travel itinerary",
  return_ticket: "Return or onward ticket",
  passport_validity_support: "Passport validity support document",
  bank_statement: "Proof of funds",
  flight_booking: "Flight booking",
  hotel_booking: "Accommodation booking",
};
const REQUIREMENT_DESCRIPTION_ZH: Record<string, string> = {
  passport_copy: "护照资料页的清晰扫描件或照片。",
  passport_bio_page: "护照资料页的清晰扫描件或照片。",
  passport: "护照资料页的清晰扫描件或照片。",
  photo: "近期证件照，需符合目的地照片规范。",
  applicant_photo: "近期个人证件照，需符合目的地照片规范。",
  profile_photo: "近期个人证件照，需符合目的地照片规范。",
  formal_photo: "近期证件照，需符合目的地照片规范。",
  formal_photo_upload: "近期证件照，需符合目的地照片规范。",
  passport_photo: "近期护照规格证件照，需符合目的地照片规范。",
  portrait_photo: "近期个人证件照，需符合目的地照片规范。",
  travel_itinerary: "按天的行程安排，包含日期、城市与主要活动。",
  return_ticket: "官网要求提供返程机票或前往其他国家的续程机票，PDF 格式。",
  passport_validity_support:
    "官网支持材料：护照有效期至少 6 个月。若不是普通护照，旅行证件有效期需至少 12 个月。仅接受 PDF。",
  bank_statement: "近期银行对账单或等效资金证明。具体金额、时限及格式以所选目的地签证包的官方要求为准。",
  flight_booking: "如有，请提供机票预订或往返信息。",
  hotel_booking: "如有，请提供住宿预订或住宿确认。",
};
const REQUIREMENT_DESCRIPTION_EN: Record<string, string> = {
  passport_copy: "A clear scan or photo of the passport bio page.",
  passport_bio_page: "A clear scan or photo of the passport bio page.",
  passport: "A clear scan or photo of the passport bio page.",
  photo: "A recent passport-style photo that follows the destination rules.",
  applicant_photo: "A recent profile photo that follows the destination rules.",
  profile_photo: "A recent profile photo that follows the destination rules.",
  formal_photo: "A recent passport-style photo that follows the destination rules.",
  formal_photo_upload: "A recent passport-style photo that follows the destination rules.",
  passport_photo: "A recent passport-style photo that follows the destination rules.",
  portrait_photo: "A recent profile photo that follows the destination rules.",
  travel_itinerary:
    "A day-by-day itinerary with dates, cities, and main activities.",
  return_ticket:
    "Official requirement: return ticket or onward ticket to continue the journey to another country. PDF format.",
  passport_validity_support:
    "Official support document: passport valid for at least 6 months. Travel documents other than passports must be valid for at least 12 months. PDF format only.",
  bank_statement:
    "Recent bank statements or equivalent proof of funds. The required amount, period, and format depend on the selected destination package.",
  flight_booking:
    "If available, provide flight bookings or round-trip travel details.",
  hotel_booking:
    "If available, provide accommodation bookings or confirmations.",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(
  record: Record<string, unknown>,
  key: string
): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function formatDate(value: string | null, isZh: boolean): string {
  if (!value) return isZh ? "暂无" : "Not available";
  return new Intl.DateTimeFormat(isZh ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^\w.-]+/g, "_").replace(/_+/g, "_");
  return cleaned.length > 120 ? cleaned.slice(cleaned.length - 120) : cleaned;
}

function getRequirementAccept(requirement: DocumentRequirement, country?: string | null, visaType?: string | null): string {
  if (isDs160PhotoRequirement({ country, visaType, documentType: requirement.documentType, requirementKey: requirement.key })) {
    return DS160_PHOTO_ACCEPT;
  }
  if (isIndonesiaB1OfficialPdfRequirement(requirement) || isIndonesiaC1OfficialPdfRequirement(requirement)) {
    return ".pdf,application/pdf";
  }
  if (requirement.accept.length > 0) return requirement.accept.join(",");
  if (requirement.documentType === "photo") return ".jpg,.jpeg,.png";
  return DEFAULT_ACCEPT;
}

function isIndonesiaB1OfficialPdfRequirement(requirement: DocumentRequirement): boolean {
  return [requirement.key, requirement.documentType].some((value) =>
    value === "return_ticket" || value === "passport_validity_support",
  );
}

function isIndonesiaC1OfficialPdfRequirement(requirement: DocumentRequirement): boolean {
  return requirement.key === "bank_statement" || requirement.documentType === "bank_statement";
}

function isPdfFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(".pdf") && (!file.type || file.type === "application/pdf");
}

function getDocumentKey(requirement: DocumentRequirement): string {
  return `${requirement.key}:${requirement.documentType}`;
}

function isPassportRequirement(requirement: DocumentRequirement): boolean {
  return (
    ["passport_copy", "passport", "passport_bio_page", "passport_scan"].includes(
      requirement.documentType
    ) || ["passport_copy", "passport_scan"].includes(requirement.key)
  );
}

function containsCjk(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value);
}

function getRequirementLabel(
  requirement: DocumentRequirement,
  isZh: boolean
): string {
  if (!isZh)
    return (
      (requirement.labelEn ||
        REQUIREMENT_LABEL_EN[requirement.key || requirement.documentType]) ??
      "Supporting document"
    );
  const key = requirement.key || requirement.documentType;
  if (TW_ENTRY_PERMIT_REQUIREMENT_LABEL_ZH[key]) return TW_ENTRY_PERMIT_REQUIREMENT_LABEL_ZH[key];
  if (requirement.labelZh && containsCjk(requirement.labelZh))
    return requirement.labelZh;
  return REQUIREMENT_LABEL_ZH[key] ?? "补充材料";
}

function getRequirementDescription(
  requirement: DocumentRequirement,
  isZh: boolean
): string | null {
  const key = requirement.key || requirement.documentType;
  if (!isZh) {
    if (requirement.description && !containsCjk(requirement.description))
      return requirement.description;
    return REQUIREMENT_DESCRIPTION_EN[key] ?? null;
  }
  if (requirement.description && containsCjk(requirement.description))
    return requirement.description;
  return REQUIREMENT_DESCRIPTION_ZH[key] ?? null;
}

function isVietnamEVisaApplication(application: DocumentApplication | null): boolean {
  if (!application) return false;
  return isVietnamEVisa(application.country, application.visaType);
}

function isVietnamEVisa(country?: string | null, visaType?: string | null): boolean {
  return (
    (country ?? "").toLowerCase() === "vietnam" &&
    ["evisa_tourism", "vn_e_visa"].includes((visaType ?? "").toLowerCase())
  );
}

/**
 * Upload hint for a requirement, built from the same accept list and size cap
 * the upload enforces.
 */
export function getRequirementAcceptHint(
  requirement: DocumentRequirement,
  country: string | null | undefined,
  visaType: string | null | undefined,
  isZh: boolean,
): string {
  if (isDs160PhotoRequirement({ country, visaType, documentType: requirement.documentType, requirementKey: requirement.key })) {
    return isZh
      ? "JPG/JPEG · 不超过 240 KB · 600–1200 像素的正方形彩色照片"
      : "JPG/JPEG · Up to 240 KB · Square color image, 600–1200 pixels";
  }
  const maxBytes =
    isVietnamEVisa(country, visaType) && isVietnamOfficialImageRequirement(requirement)
      ? VIETNAM_OFFICIAL_IMAGE_MAX_BYTES
      : APPLICATION_DOCUMENT_MAX_BYTES;
  return formatAcceptHint({ accept: getRequirementAccept(requirement, country, visaType), maxBytes, isZh });
}

function isVietnamOfficialImageRequirement(requirement: DocumentRequirement): boolean {
  return requirement.documentType === "photo" || isPassportRequirement(requirement);
}

function formatUploadError(error: unknown, isZh: boolean): string {
  const message = error instanceof Error ? error.message : "";
  const normalized = message.toLowerCase();
  const userFixableUploadMessage =
    message.includes("上传的图片需要修改：") ||
    message.includes("证件照环节：") ||
    message.includes("护照资料页环节：") ||
    message.includes("越南 e-Visa 官网");

  if (userFixableUploadMessage) return message.trim();

  if (normalized.includes("bucket") && normalized.includes("not found")) {
    return isZh
      ? "上传失败：未找到存储桶 application-documents，请联系管理员确认 Supabase Storage 已创建该存储桶。"
      : "Upload failed: the application-documents storage bucket was not found. Please ask an admin to confirm Supabase Storage is configured.";
  }
  if (
    normalized.includes("permission") ||
    normalized.includes("not authorized") ||
    normalized.includes("rls")
  ) {
    return isZh
      ? "上传失败：存储权限不足。请联系管理员配置 Supabase Storage 写入策略。"
      : "Upload failed: storage permission is missing. Please ask an admin to configure the Supabase Storage write policy.";
  }
  if (
    normalized.includes("signed-in") ||
    normalized.includes("not authenticated")
  ) {
    return isZh
      ? "上传失败：登录状态失效，请重新登录后再试。"
      : "Upload failed: your login session expired. Please sign in and try again.";
  }

  return isZh
    ? "上传失败：请稍后重试，或打开控制台查看详细错误信息。"
    : "Upload failed. Please try again later or check the console for details.";
}

function FormattedErrorText({ error }: { error: string }) {
  const lines = error
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length <= 1) return <span>{error}</span>;

  return (
    <div className="space-y-2">
      <p className="font-medium">{lines[0]}</p>
      <ul className="list-disc space-y-1 pl-5">
        {lines.slice(1).map((line) => (
          <li key={line}>{line.replace(/^-\s*/u, "")}</li>
        ))}
      </ul>
    </div>
  );
}

function isRejectedStatus(status: string): boolean {
  return [
    "rejected",
    "needs_replacement",
    "replacement_requested",
    "failed",
  ].includes(status.toLowerCase());
}

function isAcceptedStatus(status: string): boolean {
  return ["validated", "approved", "accepted", "confirmed"].includes(
    status.toLowerCase()
  );
}

function getDocumentStatus(
  requirement: DocumentRequirement,
  document: ApplicationDocument | null,
  isZh: boolean
): DocumentStatusView {
  if (!document) {
    return {
      label: documentUploadStatusLabel(
        requirement.required ? "missing" : "optional",
        isZh
      ),
      description: requirement.required
        ? isZh
          ? "必需材料未齐全，当前签证包无法推进。"
          : "Required documents are incomplete, so this visa package cannot move forward yet."
        : isZh
          ? "如有助于申请，可补充上传。"
          : "Upload this if it helps support your application.",
      fieldStatus: requirement.required ? "missing" : "optional",
      ready: !requirement.required,
      needsUpload: true,
    };
  }

  if (isRejectedStatus(document.status)) {
    return {
      label: documentUploadStatusLabel("rejected", isZh),
      description:
        document.rejectionReason ??
        document.reviewNotes ??
        (isZh
          ? "材料不清晰或有误，请重新上传。"
          : "The document is unclear or incorrect. Please upload it again."),
      fieldStatus: "rejected",
      ready: false,
      needsUpload: true,
    };
  }

  if (document.status.toLowerCase() === "missing") {
    return {
      label: documentUploadStatusLabel("missing", isZh),
      description: isZh
        ? "已要求该材料，但暂无可用文件。"
        : "This document is required, but no file is available yet.",
      fieldStatus: "missing",
      ready: false,
      needsUpload: true,
    };
  }

  if (isAcceptedStatus(document.status)) {
    return {
      label: documentUploadStatusLabel("approved", isZh),
      description: isZh
        ? "材料已审核通过，可用于本次申请。"
        : "This document has been reviewed and can be used for this application.",
      fieldStatus: "approved",
      ready: true,
      needsUpload: false,
    };
  }

  return {
    label: documentUploadStatusLabel("in_review", isZh),
    description: isZh
      ? "已收到，等待审核。"
      : "Received and waiting for review.",
    fieldStatus: "in_review",
    ready: true,
    needsUpload: false,
  };
}

function findDocumentForRequirement(
  documents: ApplicationDocument[],
  requirement: DocumentRequirement
) {
  return (
    documents.find((document) => document.requirementKey === requirement.key) ??
    documents.find(
      (document) => document.documentType === requirement.documentType
    ) ??
    documents.find((document) => document.documentType === requirement.key) ??
    (isPassportRequirement(requirement)
      ? documents.find((document) => document.documentType === "passport_scan")
      : null) ??
    null
  );
}

function isTravelItineraryRequirement(requirement: DocumentRequirement): boolean {
  return (
    requirement.documentType === "travel_itinerary" ||
    requirement.key === "travel_itinerary"
  );
}

function buildDocumentViews(
  data: DocumentCenterData,
  isZh: boolean
): DocumentViewState[] {
  return data.requirements.map((requirement) => {
    const document = findDocumentForRequirement(data.documents, requirement);
    return {
      requirement,
      document,
      status: getDocumentStatus(requirement, document, isZh),
    };
  });
}

function getTravelArchiveKey(applicationId: string): string {
  return `viza:travel-chat:${TRAVEL_CHAT_ARCHIVE_VERSION}:${applicationId}`;
}

function getCitiesFromTravelState(
  travelState: Record<string, unknown>,
  isZh: boolean
): string {
  const order = getArray(travelState.travel_order).filter(
    (item): item is string => typeof item === "string"
  );
  const cities = getArray(travelState.cities).filter(
    (item): item is string => typeof item === "string"
  );
  const source = order.length > 0 ? order : cities;
  if (source.length === 0) return isZh ? "旅行 AI 行程" : "Travel AI itinerary";
  return source.slice(0, 4).join(" → ");
}

function findItineraryInMessages(messages: unknown[]): unknown[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!isRecord(message)) continue;
    const parts = getArray(message.parts);
    for (const part of parts) {
      if (!isRecord(part)) continue;
      if (
        part.type === "tool-itinerary" &&
        Array.isArray(part.output) &&
        part.output.length > 0
      ) {
        return part.output;
      }
    }
  }
  return [];
}

function readTravelSupportCandidates(
  applicationId: string | null,
  isZh: boolean
): TravelSupportCandidate[] {
  if (!applicationId || typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(getTravelArchiveKey(applicationId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== TRAVEL_CHAT_ARCHIVE_VERSION)
      return [];

    const sessions = getArray(parsed.sessions).filter(isRecord);
    const candidates: TravelSupportCandidate[] = [];
    sessions.forEach((session, sessionIndex) => {
      const sessionTitle =
        getString(session, "title") ??
        (isZh ? "旅行 AI 行程" : "Travel AI itinerary");
      const sessionId = getString(session, "id") ?? String(sessionIndex);
      const versions = getArray(session.versions).filter(isRecord);
      versions.forEach((version, versionIndex) => {
        if (
          !Array.isArray(version.itinerary) ||
          version.itinerary.length === 0
        ) {
          return;
        }
        const travelState = isRecord(version.travelState)
          ? version.travelState
          : {};
        candidates.push({
          id: `${sessionId}:version:${versionIndex}`,
          title:
            getString(version, "title") ??
            `${sessionTitle} ${isZh ? `版本 ${versionIndex + 1}` : `version ${versionIndex + 1}`}`,
          updatedAt:
            getString(version, "createdAt") ?? getString(session, "updatedAt"),
          itinerary: version.itinerary,
          travelState,
          itineryRows:
            getArray(version.itineryRows).length > 0
              ? getArray(version.itineryRows)
              : getArray(version.itinery_rows),
          citySummary: getCitiesFromTravelState(travelState, isZh),
          sourceLabel: isZh ? "旅行 AI 版本" : "Travel AI version",
        });
      });

      const messageItinerary = findItineraryInMessages(
        getArray(session.messages)
      );
      if (messageItinerary.length > 0) {
        const travelState = isRecord(session.travelState)
          ? session.travelState
          : {};
        candidates.push({
          id: `${sessionId}:messages`,
          title: sessionTitle,
          updatedAt: getString(session, "updatedAt"),
          itinerary: messageItinerary,
          travelState,
          itineryRows: [],
          citySummary: getCitiesFromTravelState(travelState, isZh),
          sourceLabel: isZh ? "聊天行程" : "Chat itinerary",
        });
      }
    });

    return candidates.sort((a, b) => {
      const left = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const right = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return right - left;
    });
  } catch {
    return [];
  }
}

function ApplicationSelector({
  applications,
  selectedApplication,
  isZh,
}: {
  applications: DocumentApplication[];
  selectedApplication: DocumentApplication | null;
  isZh: boolean;
}) {
  if (applications.length <= 1) return null;

  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {applications.map((application) => {
        const selected = application.id === selectedApplication?.id;
        return (
          <Link
            key={application.id}
            href={`/client/documents?applicationId=${encodeURIComponent(application.id)}`}
            className={cn(
              "flex min-w-[220px] items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left text-sm transition",
              selected
                ? "border-brand-500 bg-brand-50 text-brand-700"
                : "border-border bg-white text-foreground hover:border-brand-200"
            )}
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold">
                {application.countryFlag}{" "}
                {isZh
                  ? application.countryNameZh || application.countryName
                  : application.countryName}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {isZh
                  ? application.visaTypeLabelZh || application.visaTypeLabel
                  : application.visaTypeLabel}
              </span>
            </span>
            {selected ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <ArrowRight className="h-4 w-4 shrink-0" />
            )}
          </Link>
        );
      })}
    </div>
  );
}

function RequirementRow({
  view,
  busy,
  onFile,
  isZh,
  locale,
  country,
  visaType,
  secondaryAction,
  savedProfileDocument,
  onReuseProfileDocument,
  onRemove,
  highlighted,
}: {
  view: DocumentViewState;
  busy: boolean;
  onFile: (file: File) => void;
  isZh: boolean;
  locale: string;
  country: string;
  visaType: string;
  secondaryAction?: { label: string; onClick: () => void };
  savedProfileDocument?: ReusableProfileDocument | null;
  onReuseProfileDocument?: () => void;
  onRemove?: () => void;
  highlighted?: boolean;
}) {
  const { requirement, document, status } = view;
  const label = getRequirementLabel(requirement, isZh);
  const description = getRequirementDescription(requirement, isZh);
  const hasRejectedDocument = isRejectedStatus(document?.status ?? "");
  const accept = getRequirementAccept(requirement, country, visaType);
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  const [guidanceConversation, setGuidanceConversation] = useState<
    FieldGuidanceChatMessage[]
  >([]);
  const guidanceField: VisaFormFieldRow = {
    id: `document-${requirement.key}`,
    visaType,
    fieldName: requirement.key,
    label,
    fieldType: "file",
    required: requirement.required,
    stepNumber: 0,
    stepName: isZh ? "支持材料" : "Supporting documents",
    displayOrder: requirement.sortOrder,
    placeholder: null,
    validationRules: description ? { description } : null,
    options: null,
    conditionalLogic: null,
  };
  const action = secondaryAction ?? (
    onReuseProfileDocument && savedProfileDocument && !document
      ? {
          label: savedProfileDocument.filename
            ? isZh
              ? `使用已保存文件：${savedProfileDocument.filename}`
              : `Use saved ${savedProfileDocument.filename}`
            : isZh
              ? "使用已保存资料"
              : "Use saved profile file",
          onClick: onReuseProfileDocument,
        }
      : undefined
  );

  return (
    <div
      data-requirement-key={requirement.key}
      tabIndex={highlighted ? -1 : undefined}
    >
      <SupportingDocumentCard
        title={label}
        description={description}
        required={requirement.required}
        headerLayout="stacked"
        headerAside={
          <Popover open={guidanceOpen} onOpenChange={setGuidanceOpen}>
            <PopoverTrigger asChild>
              <AiAssistButton
                label={isZh ? "问 AI" : "Ask AI"}
                variant="field"
                className="opacity-0 focus-visible:opacity-100 group-hover/document-card:opacity-100 group-focus-within/document-card:opacity-100"
                data-copilot-trigger={`document-${requirement.key}`}
              />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="w-[min(448px,calc(100vw-2rem))] border-0 bg-transparent p-0 shadow-none"
              sideOffset={10}
            >
              <div data-copilot-panel-frame={`document-${requirement.key}`}>
                <FieldGuidancePanel
                  country={country}
                  visaType={visaType}
                  locale={locale}
                  field={guidanceField}
                  answer={document?.filename ?? ""}
                  allAnswers={{ [requirement.key]: document?.filename ?? "" }}
                  initialConversation={guidanceConversation}
                  onConversationChange={setGuidanceConversation}
                  onClose={() => setGuidanceOpen(false)}
                />
              </div>
            </PopoverContent>
          </Popover>
        }
        className={cn(
          highlighted &&
            "border-amber-300 bg-amber-50 ring-2 ring-amber-300 ring-offset-2"
        )}
      >
        <DocumentUploadField
          status={busy ? "uploading" : status.fieldStatus}
          statusLabel={
            busy ? documentUploadStatusLabel("uploading", isZh) : status.label
          }
          file={
            document?.filename
              ? {
                  name: document.filename,
                  kind: /\.(?:avif|bmp|gif|heic|heif|jpe?g|png|svg|tiff?|webp)$/i.test(
                    document.filename
                  )
                    ? "image"
                    : "document",
                  previewUrl: document.previewUrl ?? null,
                }
              : null
          }
          reason={hasRejectedDocument ? status.description : null}
          dropLabel={isZh ? "拖放文件到这里，或点击选择" : "Drop file or browse"}
          acceptHint={getRequirementAcceptHint(requirement, country, visaType, isZh)}
          action={action}
          removeLabel={isZh ? "移除文件" : "Remove file"}
          onRemove={onRemove}
          accept={accept}
          rejectedFileTypeMessage={formatRejectedFileTypeMessage(accept, isZh)}
          disabled={busy}
          inputAriaLabel={
            document
              ? isZh
                ? `替换${label}`
                : `Replace ${label}`
              : isZh
                ? `选择${label}`
                : `Choose ${label}`
          }
          onFileSelected={onFile}
        />
      </SupportingDocumentCard>
    </div>
  );
}

const FACE_MATCH_CONCERN_COPY: Record<FaceMatchConcern, { zh: string; en: string }> = {
  no_face_in_passport: {
    zh: "护照资料页上没有找到人脸，请换一张清晰完整的资料页；工作人员也会人工查看。",
    en: "No face was found on the passport page. Please upload a clear, complete page; staff will also check it by hand.",
  },
  no_face_in_portrait: {
    zh: "证件照里没有找到人脸，请换一张正脸照片；工作人员也会人工查看。",
    en: "No face was found in the portrait. Please upload a front-facing photo; staff will also check it by hand.",
  },
  multiple_faces_in_portrait: {
    zh: "证件照里有不止一张人脸，签证照片只能有本人；工作人员会人工查看。",
    en: "The portrait shows more than one face; a visa photo must show only you. Staff will check it by hand.",
  },
};

function VietnamPhotoComparisonPanel({
  passportView,
  photoView,
  faceMatch,
  busy,
  onRun,
  isZh,
}: {
  passportView: DocumentViewState | null;
  photoView: DocumentViewState | null;
  faceMatch: FaceMatchActionResult | null;
  busy: boolean;
  onRun: () => void;
  isZh: boolean;
}) {
  const hasPassport = Boolean(passportView?.document);
  const hasPhoto = Boolean(photoView?.document);
  const scorePercent = typeof faceMatch?.score === "number"
    ? Math.round(faceMatch.score * 10000) / 100
    : null;
  const decisionLabel = faceMatch?.decision
    ? faceMatch.decision === "auto_approve"
      ? isZh ? "相似度通过" : "Match passed"
      : isZh ? "需要人工复核" : "Staff review needed"
    : isZh ? "待检测" : "Not checked";
  const concernText = (faceMatch?.concerns ?? []).map((concern) => FACE_MATCH_CONCERN_COPY[concern][isZh ? "zh" : "en"]);
  const decisionClass = faceMatch?.decision === "auto_approve"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : faceMatch?.decision
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-border bg-white text-muted-foreground";

  return (
    <section className="space-y-4 rounded-lg border border-cyan-200 bg-cyan-50/50 p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-cyan-800">
            {isZh ? "越南官网照片对照" : "Vietnam official photo comparison"}
          </p>
          <h2 className="text-xl font-semibold text-foreground">
            {isZh ? "证件照与护照人脸相似度" : "Portrait and passport face match"}
          </h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            <li>{isZh ? "证件照和护照资料页均必须为 JPG/JPEG/PNG，单个文件小于 2MB。" : "Portrait and passport bio page must be JPG/JPEG/PNG and under 2MB each."}</li>
            <li>{isZh ? "证件照需近期 4x6cm、正脸、白底、无遮挡、无帽子和墨镜。" : "Portrait should be recent 4x6cm, front-facing, white background, unobstructed, no hat or sunglasses."}</li>
            <li>{isZh ? "护照资料页需清晰、无缺角，并能检测到人脸。" : "Passport bio page must be clear, uncropped, and contain a detectable face."}</li>
          </ul>
        </div>
        <div className={cn("rounded-lg border px-4 py-3 text-sm font-semibold", decisionClass)}>
          <div>{decisionLabel}</div>
          <div className="mt-1 text-2xl">
            {scorePercent === null ? "--" : `${scorePercent}%`}
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-sm font-semibold">{isZh ? "本人证件照" : "Portrait photo"}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasPhoto
              ? isZh ? "已上传，可用于对照。" : "Uploaded and ready for comparison."
              : isZh ? "请先上传本人证件照。" : "Upload the portrait photo first."}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-sm font-semibold">{isZh ? "护照资料页" : "Passport bio page"}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasPassport
              ? isZh ? "已上传，可用于对照。" : "Uploaded and ready for comparison."
              : isZh ? "请先上传护照资料页。" : "Upload the passport bio page first."}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-sm font-semibold">{isZh ? "VIZA 检测" : "VIZA check"}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {faceMatch?.ok
              ? concernText.length > 0
                ? concernText.join(" ")
                : faceMatch.decision === "staff_review"
                  ? isZh
                    ? "相似度不够高，VIZA 工作人员会人工对照两张照片，不会因此直接拒绝。"
                    : "The similarity is not high enough, so VIZA staff will compare the two photos by hand. This alone never rejects your application."
                  : isZh ? "检测结果已生成，会作为提交前材料证据。" : "Comparison result generated and saved as pre-submission evidence."
              : faceMatch?.reason ?? (isZh ? "上传两项材料后生成相似度。" : "Generate similarity after both files are uploaded.")}
          </p>
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        onClick={onRun}
        disabled={busy || !hasPassport || !hasPhoto}
        className="w-full bg-white"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
        {isZh ? "生成相似度" : "Generate similarity"}
      </Button>
    </section>
  );
}

function TravelAiPickerDialog({
  open,
  onOpenChange,
  candidates,
  busy,
  onSelect,
  isZh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: TravelSupportCandidate[];
  busy: boolean;
  onSelect: (candidate: TravelSupportCandidate) => void;
  isZh: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {isZh ? "选择旅行 AI 行程" : "Choose a Travel AI itinerary"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "请选择已生成的 itinerary，VIZA 会生成英语 PDF 并上传到旅行行程材料。"
              : "Choose an existing itinerary. VIZA will generate an English PDF and upload it as the travel itinerary document."}
          </DialogDescription>
        </DialogHeader>

        {candidates.length > 0 ? (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            {candidates.map((candidate) => (
              <div
                key={candidate.id}
                className="rounded-lg border border-border bg-white p-4 shadow-sm"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold text-foreground">
                      {candidate.title}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {candidate.citySummary}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {candidate.sourceLabel} · {isZh ? "更新于" : "Updated"}{" "}
                      {formatDate(candidate.updatedAt, isZh)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    className="shrink-0 bg-brand-500 hover:bg-brand-400"
                    onClick={() => onSelect(candidate)}
                    disabled={busy}
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileCheck2 className="h-4 w-4" />
                    )}
                    {isZh ? "上载英语 PDF" : "Upload English PDF"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-border bg-muted/30 p-5 text-sm text-muted-foreground">
            <p>
              {isZh
                ? "当前浏览器还没有找到该申请的旅行 AI itinerary。"
                : "No Travel AI itinerary was found in this browser for this application."}
            </p>
            <Button asChild type="button" variant="outline" className="mt-4">
              <Link href="/client/travel-chat" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" />
                {isZh ? "打开旅行 AI" : "Open Travel AI"}
              </Link>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EmptyState({
  error,
  isZh,
  embedded = false,
  loading = false,
}: {
  error: string | null;
  isZh: boolean;
  embedded?: boolean;
  loading?: boolean;
}) {
  return (
    <main
      className={cn(
        "mx-auto flex max-w-3xl flex-col items-center justify-center gap-5 text-center",
        embedded ? "py-8" : "py-16"
      )}
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-brand-50 text-brand-500">
        {loading ? (
          <Loader2 className="h-7 w-7 animate-spin" />
        ) : (
          <FileText className="h-7 w-7" />
        )}
      </div>
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold">
          {loading
            ? isZh
              ? "正在加载材料"
              : "Loading documents"
            : isZh
              ? "材料清单中心"
              : "Document Checklist Center"}
        </h1>
        <p className="text-muted-foreground">
          {loading
            ? isZh
              ? "正在读取当前表单对应的材料清单。"
              : "Loading the checklist for the current form."
            : error ??
            (isZh
              ? "请先创建或重新打开一份申请。系统会在申请存在后生成对应的材料清单。"
              : "Create or reopen an application first. VIZA will generate the matching document checklist after an application exists.")}
        </p>
      </div>
      {!embedded && !loading && (
        <Button asChild className="bg-brand-500 hover:bg-brand-400">
          <Link href="/client/application">
            {isZh ? "前往申请" : "Go to application"}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      )}
    </main>
  );
}

export function DocumentCenterClient({
  initialData,
  initialError,
  applicationId,
  country,
  visaType,
  embedded = false,
  hideApplicationSelector = embedded,
  onlyRequirementKeys,
  excludeRequirementKeys,
  extraRequirements,
  hideOptionalDocuments = false,
  forceRequiredRequirementKeys,
  onDataChange,
  parentLoading = false,
  onUploadComplete,
  highlightRequirementKey,
  onContinue,
  continueLabel,
  presentation = "default",
}: DocumentCenterClientProps) {
  const locale = useLocale();
  const isZh = isChineseLocale(locale);
  const [data, setData] = useState<DocumentCenterData | null>(initialData);
  const [error, setError] = useState<string | null>(initialError);
  const [busyTarget, setBusyTarget] = useState<BusyTarget>(null);
  const [travelCandidates, setTravelCandidates] = useState<
    TravelSupportCandidate[]
  >([]);
  const [travelPickerOpen, setTravelPickerOpen] = useState(false);
  const [faceMatch, setFaceMatch] = useState<FaceMatchActionResult | null>(null);
  const [photoCrop, setPhotoCrop] = useState<{
    applicationId: string;
    requirement: DocumentRequirement;
    objectUrl: string;
  } | null>(null);
  const photoSelectionVersion = useRef(0);
  const currentApplicationId = useRef<string | null>(null);
  currentApplicationId.current = applicationId ?? data?.selectedApplication?.id ?? null;

  useEffect(() => {
    return () => {
      if (photoCrop) URL.revokeObjectURL(photoCrop.objectUrl);
    };
  }, [photoCrop]);

  useEffect(() => {
    photoSelectionVersion.current += 1;
    setPhotoCrop(null);
  }, [applicationId, data?.selectedApplication?.id]);

  function closePhotoCrop() {
    photoSelectionVersion.current += 1;
    setPhotoCrop(null);
  }

  useEffect(() => {
    if (!highlightRequirementKey) return;
    const timer = window.setTimeout(() => {
      const selector = `[data-requirement-key="${CSS.escape(highlightRequirementKey)}"]`;
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) return;
      element.scrollIntoView?.({ block: "center", behavior: "smooth" });
      element.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [highlightRequirementKey, data?.requirements]);

  useEffect(() => {
    setData(initialData);
    setError(initialError);
  }, [initialData, initialError]);

  const selectedApplication = data?.selectedApplication ?? null;
  const documentViews = useMemo(
    () => {
      const views = data ? buildDocumentViews(data, isZh) : [];
      const documentMatchesExtraRequirement = (requirement: DocumentRequirement) =>
        data?.documents.find((document) => document.requirementKey === requirement.key) ??
        data?.documents.find((document) => document.documentType === requirement.documentType) ??
        null;
      const extraViews = (extraRequirements ?? []).map((requirement) => {
        const document = documentMatchesExtraRequirement(requirement);
        return {
          requirement,
          document,
          status: getDocumentStatus(requirement, document, isZh),
        };
      });
      const extraViewsByKey = new Map(extraViews.map((view) => [view.requirement.key, view]));
      const mergedViews = [
        ...views.map((view) => {
          const override = extraViewsByKey.get(view.requirement.key);
          if (!override) return view;
          extraViewsByKey.delete(view.requirement.key);
          const document = view.document ?? override.document;
          const requirement = { ...view.requirement, ...override.requirement };
          return {
            requirement,
            document,
            status: getDocumentStatus(requirement, document, isZh),
          };
        }),
        ...extraViewsByKey.values(),
      ];
      const onlyKeys = new Set(onlyRequirementKeys ?? []);
      const excludedKeys = new Set(excludeRequirementKeys ?? []);
      const forceRequiredKeys = new Set(forceRequiredRequirementKeys ?? []);
      return mergedViews.flatMap((view) => {
        const key = getDocumentKey(view.requirement);
        if (onlyKeys.size > 0 && !onlyKeys.has(key) && !onlyKeys.has(view.requirement.key)) return [];
        if (excludedKeys.has(key) || excludedKeys.has(view.requirement.key)) return [];
        if (!forceRequiredKeys.has(key) && !forceRequiredKeys.has(view.requirement.key)) return [view];
        const requirement = { ...view.requirement, required: true };
        return [{
          ...view,
          requirement,
          status: getDocumentStatus(requirement, view.document, isZh),
        }];
      });
    },
    [data, excludeRequirementKeys, extraRequirements, forceRequiredRequirementKeys, isZh, onlyRequirementKeys]
  );
  const requiredViews = documentViews.filter(
    (view) => view.requirement.required
  );
  const optionalViews = documentViews.filter(
    (view) => !view.requirement.required && view.requirement.applicability !== "conditional"
  );
  const conditionalViews = documentViews.filter(
    (view) => !view.requirement.required && view.requirement.applicability === "conditional"
  );
  const blockingViews = requiredViews.filter((view) => !view.status.ready);
  const travelView =
    documentViews.find(
      (view) => isTravelItineraryRequirement(view.requirement)
    ) ?? null;
  const isVietnamEVisa = isVietnamEVisaApplication(selectedApplication);
  const passportView =
    documentViews.find((view) => isPassportRequirement(view.requirement)) ?? null;
  const photoView =
    documentViews.find((view) => view.requirement.documentType === "photo") ?? null;
  const totalRequired = requiredViews.length;
  const readyRequired = requiredViews.filter(
    (view) => view.status.ready
  ).length;
  const completionPercent =
    totalRequired > 0 ? Math.round((readyRequired / totalRequired) * 100) : 0;
  const isTaiwanInline = presentation === "taiwan-inline";

  useEffect(() => {
    if (!applicationId || parentLoading) return;
    if (data?.selectedApplication?.id === applicationId) return;

    let cancelled = false;
    setBusyTarget({ type: "refresh", key: applicationId });
    loadDocumentCenterData({ applicationId, country, visaType })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setData(result.data);
          onDataChange?.(result.data);
          setError(null);
        } else {
          setData(null);
          onDataChange?.(null);
          setError(result.error);
        }
      })
      .finally(() => {
        if (!cancelled) setBusyTarget(null);
      });

    return () => {
      cancelled = true;
    };
  }, [applicationId, country, data?.selectedApplication?.id, onDataChange, parentLoading, visaType]);

  useEffect(() => {
    setTravelCandidates(
      readTravelSupportCandidates(selectedApplication?.id ?? null, isZh)
    );
  }, [isZh, selectedApplication?.id]);

  async function refreshData() {
    if (!selectedApplication) return;
    setBusyTarget({ type: "refresh", key: selectedApplication.id });
    const result = await loadDocumentCenterData({
      applicationId: selectedApplication.id,
      country,
      visaType,
    });
    if (result.ok) {
      setData(result.data);
      onDataChange?.(result.data);
      setError(null);
    } else {
      setError(result.error);
    }
    setBusyTarget(null);
  }

  async function uploadFile(
    requirement: DocumentRequirement,
    file: File,
    source: "manual_upload" | "travel_ai" = "manual_upload"
  ) {
    if (!selectedApplication) return;
    const key = getDocumentKey(requirement);
    setBusyTarget({ type: source === "travel_ai" ? "travel" : "upload", key });
    setError(null);

    try {
      const safeName = sanitizeFilename(file.name);
      const uploadForm = new FormData();
      uploadForm.set("applicationId", selectedApplication.id);
      uploadForm.set("documentType", requirement.documentType);
      uploadForm.set("requirementKey", requirement.key);
      uploadForm.set("filename", safeName);
      uploadForm.set("required", String(requirement.required));
      uploadForm.set("source", source);
      uploadForm.set("file", file);
      uploadForm.set("locale", locale);
      const result = await uploadApplicationDocumentFromClient(uploadForm);
      if (!result.ok) throw new Error(result.error);

      await refreshData();
      onUploadComplete?.();
    } catch (uploadError) {
      console.error("Document upload failed", uploadError);
      setError(formatUploadError(uploadError, isZh));
      setBusyTarget(null);
    }
  }

  async function reuseProfileDocument(requirement: DocumentRequirement) {
    if (!selectedApplication) return;
    const key = getDocumentKey(requirement);
    setBusyTarget({ type: "upload", key });
    setError(null);
    const result = await reuseUniversalProfileDocument({
      applicationId: selectedApplication.id,
      documentType: requirement.documentType,
      requirementKey: requirement.key,
      required: requirement.required,
      locale,
    });
    if (!result.ok) {
      setError(result.error || formatUploadError(new Error(result.error), isZh));
      setBusyTarget(null);
      return;
    }
    await refreshData();
    onUploadComplete?.();
  }

  async function removeFile(requirement: DocumentRequirement) {
    if (!selectedApplication) return;
    const key = getDocumentKey(requirement);
    setBusyTarget({ type: "remove", key });
    setError(null);
    const result = await removeApplicationDocument({
      applicationId: selectedApplication.id,
      documentType: requirement.documentType,
    });
    if (!result.ok) {
      setError(result.error);
      setBusyTarget(null);
      return;
    }
    await refreshData();
    onUploadComplete?.();
  }

  async function handleFileChange(requirement: DocumentRequirement, file: File) {
    if (isDs160PhotoRequirement({
      country: selectedApplication?.country ?? country,
      visaType: selectedApplication?.visaType ?? visaType,
      documentType: requirement.documentType,
      requirementKey: requirement.key,
    })) {
      const selectionVersion = ++photoSelectionVersion.current;
      const targetApplicationId = selectedApplication?.id;
      if (!targetApplicationId) return;
      try {
        const photoError = file.size > DS160_PHOTO_MAX_BYTES
          ? "file_too_large"
          : validateDs160PhotoBytes(new Uint8Array(await file.arrayBuffer()));
        if (photoSelectionVersion.current !== selectionVersion || currentApplicationId.current !== targetApplicationId) return;
        if (photoError) {
          if (["file_too_large", "dimensions_too_large", "not_square"].includes(photoError)) {
            setError(null);
            setPhotoCrop({ applicationId: targetApplicationId, requirement, objectUrl: URL.createObjectURL(file) });
            return;
          }
          setError(getDs160PhotoErrorMessage(photoError, isZh));
          return;
        }
      } catch {
        setError(isZh ? "无法读取照片，请重新选择 JPEG 文件。" : "Unable to read the photo. Please select the JPEG file again.");
        return;
      }
    }
    if ((isIndonesiaB1OfficialPdfRequirement(requirement) || isIndonesiaC1OfficialPdfRequirement(requirement)) && !isPdfFile(file)) {
      setError(isZh
        ? "印尼官网要求该材料仅接受 PDF 文件。"
        : "This Indonesia official document must be uploaded as a PDF file.");
      return;
    }
    if (
      isVietnamEVisa &&
      isVietnamOfficialImageRequirement(requirement) &&
      file.size > VIETNAM_OFFICIAL_IMAGE_MAX_BYTES
    ) {
      setError(isZh
        ? "越南 e-Visa 官网要求本人证件照和护照资料页图片小于 2MB，请压缩后重新上传。"
        : "Vietnam e-Visa requires the portrait and passport image files to be under 2MB. Please compress and upload again.");
      return;
    }
    await uploadFile(requirement, file);
  }

  async function handlePhotoCropComplete(blob: Blob) {
    const pending = photoCrop;
    const selectionVersion = photoSelectionVersion.current;
    if (!pending || currentApplicationId.current !== pending.applicationId) return;
    try {
      const photoError = validateDs160PhotoBytes(new Uint8Array(await blob.arrayBuffer()));
      if (photoSelectionVersion.current !== selectionVersion || currentApplicationId.current !== pending.applicationId) return;
      if (photoError) {
        setError(getDs160PhotoErrorMessage(photoError, isZh));
        closePhotoCrop();
        return;
      }
      closePhotoCrop();
      await uploadFile(pending.requirement, new File([blob], "ds160-photo.jpg", { type: "image/jpeg" }));
    } catch {
      if (photoSelectionVersion.current !== selectionVersion) return;
      closePhotoCrop();
      setError(isZh ? "照片处理失败，请重新选择照片。" : "Photo processing failed. Please select the photo again.");
    }
  }

  async function handleRunFaceMatch() {
    if (!selectedApplication) return;
    setBusyTarget({ type: "face_match", key: selectedApplication.id });
    setError(null);
    try {
      const result = await runFaceMatch(selectedApplication.id);
      setFaceMatch(result);
      if (!result.ok) {
        setError(result.reason ?? (isZh ? "相似度检测失败。" : "Face match failed."));
      }
    } catch (faceError) {
      setError(
        faceError instanceof Error
          ? faceError.message
          : isZh
            ? "相似度检测失败。"
            : "Face match failed."
      );
    } finally {
      setBusyTarget(null);
    }
  }

  async function buildTravelAiPdf(candidate: TravelSupportCandidate): Promise<File> {
    const travelState = candidate.travelState;
    const cities = getArray(travelState.cities).filter(
      (item): item is string => typeof item === "string"
    );
    const travelOrder = getArray(travelState.travel_order).filter(
      (item): item is string => typeof item === "string"
    );
    const payload = {
      country: getString(travelState, "country") ?? cities[0] ?? "",
      countries: getArray(travelState.countries).filter(
        (item): item is string => typeof item === "string"
      ),
      cities: cities.length > 0 ? cities : travelOrder,
      city_days: isRecord(travelState.city_days) ? travelState.city_days : {},
      departure_date: getString(travelState, "departure_date") ?? undefined,
      date_flexibility: getString(travelState, "date_flexibility") ?? undefined,
      travel_days:
        typeof travelState.travel_days === "number"
          ? travelState.travel_days
          : Math.max(1, candidate.itinerary.length),
      travelers:
        typeof travelState.travelers === "number" ? travelState.travelers : 1,
      budget: typeof travelState.budget === "number" ? travelState.budget : 1,
      travel_order: travelOrder.length > 0 ? travelOrder : cities,
      origin_country: getString(travelState, "origin_country") ?? undefined,
      origin_city: getString(travelState, "origin_city") ?? undefined,
      return_country: getString(travelState, "return_country") ?? undefined,
      return_city: getString(travelState, "return_city") ?? undefined,
      selected_flights: getArray(travelState.selected_flights),
      selected_hotels: getArray(travelState.selected_hotels),
      final_note: getString(travelState, "final_note") ?? "",
      attached_files: getArray(travelState.attached_files).filter(
        (item): item is string => typeof item === "string"
      ),
      itinerary: candidate.itinerary,
      itinery_rows: candidate.itineryRows,
      export_language: "en",
    };

    const response = await fetch("/api/travel/download-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(detail || "Failed to generate Travel AI PDF.");
    }

    const blob = await response.blob();
    return new File([blob], "travel_plan_en.pdf", {
      type: response.headers.get("content-type") ?? "application/pdf",
    });
  }

  async function handleSaveTravelAi(candidate: TravelSupportCandidate) {
    if (!selectedApplication || !travelView) return;
    const key = getDocumentKey(travelView.requirement);
    setBusyTarget({ type: "travel", key });
    setError(null);
    try {
      const file = await buildTravelAiPdf(candidate);
      await uploadFile(travelView.requirement, file, "travel_ai");
      setTravelPickerOpen(false);
    } catch (travelError) {
      console.error("Travel AI PDF upload failed", travelError);
      setError(
        travelError instanceof Error
          ? travelError.message
          : isZh
            ? "旅行 AI PDF 生成或上传失败。"
            : "Travel AI PDF generation or upload failed."
      );
      setBusyTarget(null);
    }
  }

  if (!data || !selectedApplication) {
    return (
      <EmptyState
        error={error}
        isZh={isZh}
        embedded={embedded}
        loading={embedded && busyTarget?.type === "refresh"}
      />
    );
  }

  const refreshing = busyTarget?.type === "refresh";
  const travelBusyKey = travelView ? getDocumentKey(travelView.requirement) : null;
  const travelBusy = Boolean(
    travelBusyKey &&
      busyTarget?.type === "travel" &&
      busyTarget.key === travelBusyKey
  );

  function getTravelAiAction(view: DocumentViewState) {
    if (!isTravelItineraryRequirement(view.requirement)) return undefined;
    return {
      label: isZh ? "从旅行 AI 上载" : "Upload from Travel AI",
      onClick: () => setTravelPickerOpen(true),
    };
  }

  return (
    <main
      className={cn(
        isTaiwanInline ? "space-y-5" : "space-y-6",
        embedded ? "pb-2" : "mx-auto max-w-7xl pb-16"
      )}
    >
      {(!hideApplicationSelector || isTaiwanInline) && (
        <section className={cn(isTaiwanInline ? "space-y-3" : "space-y-5")}>
          {!hideApplicationSelector && (
            <ApplicationSelector
              applications={data.applications}
              selectedApplication={selectedApplication}
              isZh={isZh}
            />
          )}

          {isTaiwanInline ? (
            <>
            <div className="rounded-[8px] border border-sky-200 bg-sky-50 px-4 py-3 text-sky-950">
              <h4 className="text-[14px] font-semibold">上传文件要求</h4>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-6">
                {TAIWAN_INLINE_UPLOAD_REQUIREMENTS.map((item) => (
                  <li key={item} className="break-words">
                    {item}
                  </li>
                ))}
              </ol>
            </div>
            <div className="flex flex-col gap-3 rounded-[8px] bg-[#f8fafc] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <SmoothProgressBar
                  displayedProgress={completionPercent}
                  label={isZh ? "材料完成度" : "Document progress"}
                  labelClassName="mb-1 text-[13px] font-semibold text-[#3d3d3d]"
                  valueClassName="text-[18px] font-semibold text-brand-500"
                  trackClassName="bg-white"
                />
                <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
                  {isZh
                    ? `已完成 ${readyRequired} / ${totalRequired} 项必需材料上传或审核。`
                    : `${readyRequired} / ${totalRequired} required documents uploaded or reviewed.`}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={refreshData}
                disabled={refreshing}
                aria-label={isZh ? "刷新材料清单" : "Refresh document checklist"}
              >
                {refreshing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
              </Button>
            </div>
            </>
          ) : null}
        </section>
      )}

      {error ? <ClientErrorAlert message={<FormattedErrorText error={error} />} /> : null}

      <div className="space-y-6">
          {isVietnamEVisa && (
            <VietnamPhotoComparisonPanel
              passportView={passportView}
              photoView={photoView}
              faceMatch={faceMatch}
              busy={busyTarget?.type === "face_match"}
              onRun={handleRunFaceMatch}
              isZh={isZh}
            />
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className={cn("font-semibold", isTaiwanInline ? "text-lg" : "text-xl")}>
                {isZh ? "必需材料" : "Required documents"}
              </h2>
              <span className="text-sm text-muted-foreground">
                {requiredViews.length}{" "}
                {isZh ? "项" : requiredViews.length === 1 ? "item" : "items"}
              </span>
            </div>
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              {requiredViews.map((view) => {
                const key = getDocumentKey(view.requirement);
                const savedProfileDocument = findReusableProfileDocument(
                  view.requirement.documentType,
                  data.reusableProfileDocuments ?? [],
                );
                return (
                  <RequirementRow
                    key={key}
                    view={view}
                    busy={
                      busyTarget?.key === key &&
                      (busyTarget.type === "upload" ||
                        busyTarget.type === "remove" ||
                        busyTarget.type === "travel")
                    }
                    onFile={(file) => void handleFileChange(view.requirement, file)}
                    isZh={isZh}
                    locale={locale}
                    country={selectedApplication.country}
                    visaType={selectedApplication.visaType}
                    highlighted={highlightRequirementKey === view.requirement.key || highlightRequirementKey === key}
                    secondaryAction={getTravelAiAction(view)}
                    savedProfileDocument={savedProfileDocument}
                    onReuseProfileDocument={
                      REUSABLE_PROFILE_DOCUMENT_TYPES.has(view.requirement.documentType) && savedProfileDocument
                        ? () => void reuseProfileDocument(view.requirement)
                        : undefined
                    }
                    onRemove={
                      view.document?.source === "application_documents"
                        ? () => void removeFile(view.requirement)
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </section>

          {conditionalViews.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className={cn("font-semibold", isTaiwanInline ? "text-lg" : "text-xl")}>
                {isZh ? "情形适用材料" : "Situation-specific documents"}
              </h2>
              <span className="text-sm text-muted-foreground">
                {conditionalViews.length}{" "}
                {isZh ? "项" : conditionalViews.length === 1 ? "item" : "items"}
              </span>
            </div>
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              {conditionalViews.map((view) => {
                const key = getDocumentKey(view.requirement);
                const savedProfileDocument = findReusableProfileDocument(
                  view.requirement.documentType,
                  data.reusableProfileDocuments ?? [],
                );
                return (
                  <RequirementRow
                    key={key}
                    view={view}
                    busy={
                      busyTarget?.key === key &&
                      (busyTarget.type === "upload" ||
                        busyTarget.type === "remove" ||
                        busyTarget.type === "travel")
                    }
                    onFile={(file) => void handleFileChange(view.requirement, file)}
                    isZh={isZh}
                    locale={locale}
                    country={selectedApplication.country}
                    visaType={selectedApplication.visaType}
                    highlighted={highlightRequirementKey === view.requirement.key || highlightRequirementKey === key}
                    secondaryAction={getTravelAiAction(view)}
                    savedProfileDocument={savedProfileDocument}
                    onReuseProfileDocument={
                      REUSABLE_PROFILE_DOCUMENT_TYPES.has(view.requirement.documentType) && savedProfileDocument
                        ? () => void reuseProfileDocument(view.requirement)
                        : undefined
                    }
                    onRemove={
                      view.document?.source === "application_documents"
                        ? () => void removeFile(view.requirement)
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </section>
          )}

          {!hideOptionalDocuments && optionalViews.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className={cn("font-semibold", isTaiwanInline ? "text-lg" : "text-xl")}>
                {isZh ? "可选补充材料" : "Optional supporting documents"}
              </h2>
              <span className="text-sm text-muted-foreground">
                {optionalViews.length}{" "}
                {isZh ? "项" : optionalViews.length === 1 ? "item" : "items"}
              </span>
            </div>
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              {optionalViews.map((view) => {
                const key = getDocumentKey(view.requirement);
                const savedProfileDocument = findReusableProfileDocument(
                  view.requirement.documentType,
                  data.reusableProfileDocuments ?? [],
                );
                return (
                  <RequirementRow
                    key={key}
                    view={view}
                    busy={
                      busyTarget?.key === key &&
                      (busyTarget.type === "upload" ||
                        busyTarget.type === "remove" ||
                        busyTarget.type === "travel")
                    }
                    onFile={(file) => void handleFileChange(view.requirement, file)}
                    isZh={isZh}
                    locale={locale}
                    country={selectedApplication.country}
                    visaType={selectedApplication.visaType}
                    highlighted={highlightRequirementKey === view.requirement.key || highlightRequirementKey === key}
                    secondaryAction={getTravelAiAction(view)}
                    savedProfileDocument={savedProfileDocument}
                    onReuseProfileDocument={
                      REUSABLE_PROFILE_DOCUMENT_TYPES.has(view.requirement.documentType) && savedProfileDocument
                        ? () => void reuseProfileDocument(view.requirement)
                        : undefined
                    }
                    onRemove={
                      view.document?.source === "application_documents"
                        ? () => void removeFile(view.requirement)
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </section>
          )}
      </div>

      <Dialog open={photoCrop !== null} onOpenChange={(open) => { if (!open) closePhotoCrop(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isZh ? "裁切 DS-160 照片" : "Crop DS-160 photo"}</DialogTitle>
            <DialogDescription>
              {isZh
                ? "调整为正方形，保留完整头部。保存时会转换为 600×600 像素 JPEG，并压缩至不超过 240 KB。文件规格通过不代表官网已接受照片。"
                : "Frame a square with the entire head visible. Saving produces a 600×600 JPEG up to 240 KB. Passing file checks does not mean official photo acceptance."}
            </DialogDescription>
          </DialogHeader>
          {photoCrop && (
            <PhotoCropTool
              key={photoCrop.objectUrl}
              imageObjectUrl={photoCrop.objectUrl}
              ds160Mode
              onCropComplete={handlePhotoCropComplete}
              onCancel={closePhotoCrop}
            />
          )}
        </DialogContent>
      </Dialog>

      {travelView && (
        <TravelAiPickerDialog
          open={travelPickerOpen}
          onOpenChange={setTravelPickerOpen}
          candidates={travelCandidates}
          busy={travelBusy}
          onSelect={handleSaveTravelAi}
          isZh={isZh}
        />
      )}

      {embedded && onContinue && (
        <div className="flex justify-end border-t border-border pt-5">
          <Button
            type="button"
            className="bg-brand-500 hover:bg-brand-400"
            onClick={onContinue}
            disabled={busyTarget !== null || blockingViews.length > 0}
          >
            {continueLabel ?? (isZh ? "继续" : "Continue")}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </main>
  );
}
