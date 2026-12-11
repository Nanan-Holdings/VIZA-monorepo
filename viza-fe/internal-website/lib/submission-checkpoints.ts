/**
 * Run checkpoints for every automated submission, so the applicant's progress
 * bar follows real worker checkpoints the same way for every country.
 *
 * The worker writes how far it has got to `submission_queue.current_stage`
 * (for example `ceac_page:passport`, `fv_stage:step2`, `uk_page:<slug>`,
 * `ph_step:form_step_3`, `sgac_step:sgac_review`). Pool runs keep it in
 * `runner_job.metadata.progress_stage`, which the status route exposes as
 * `<flow_key>:<stage>`. DS-160, France and UK keep their own tables; the
 * other flows are defined here.
 */
import { ds160ProgressForStage, type Ds160Checkpoint, type Ds160ProgressInfo, type Ds160ProgressPhase } from "@/lib/ds160-progress";
import { franceProgressForStage } from "@/lib/france-progress";
import { ukProgressForStage } from "@/lib/uk-progress";
import {
  isDs160VisaType,
  isFranceVisasVisaType,
  isIndonesiaEVisaApplication,
  isJapanVisitJapanWebApplication,
  isKenyaEtaApplication,
  isKoreaEArrivalCardApplication,
  isMalaysiaMdacApplication,
  isPhilippinesEtravelApplication,
  isSgArrivalCardApplication,
  isTaiwanEntryPermitApplication,
  isThailandTdacApplication,
  isUkStandardVisitorApplication,
  isVietnamEVisaApplication,
  isVietnamPrearrivalApplication,
} from "@/lib/submission-queue";

export type RunCheckpoint = Ds160Checkpoint;
export type RunProgressInfo = Ds160ProgressInfo;
export type RunProgressPhase = Ds160ProgressPhase;

interface RunFlow {
  id: string;
  /** Stage prefixes this flow's worker writes, e.g. `ph_step` and pool `ph_etravel`. */
  prefixes: readonly string[];
  /** Typical end-to-end run length, shown to the applicant. */
  typicalMinutes: readonly [number, number];
  checkpoints: readonly RunCheckpoint[];
  /** Stages that mean the same as a checkpoint key. */
  aliases?: Readonly<Record<string, string>>;
  /** Numbered pages, e.g. `form_step_7`, mapped onto a progress range. */
  pages?: { pattern: RegExp; from: number; to: number; total: number; labelEn: string; labelZh: string };
}

const cp = (
  key: string,
  progress: number,
  labelEn: string,
  labelZh: string,
  phase: RunProgressPhase = "filling",
): RunCheckpoint => ({ key, progress, labelEn, labelZh, phase });

/** Every flow starts the same way before its official site opens. */
const PREPARING: readonly RunCheckpoint[] = [
  cp("queued", 2, "Waiting for a cloud runner", "正在等待云端任务启动", "preparing"),
  // A started run spends this step checking answers and, mostly, starting the
  // remote browser, which can take a few minutes before the site opens.
  cp("mapping_answers", 4, "Starting the cloud browser", "正在启动云端浏览器并核对答案", "preparing"),
];

const OPENING = (progress: number, key: string, siteEn: string, siteZh: string) =>
  cp(key, progress, `Opening the ${siteEn}`, `正在打开${siteZh}`, "preparing");

const FLOWS: readonly RunFlow[] = [
  {
    id: "ph_etravel",
    prefixes: ["ph_step", "ph_etravel", "phetravel"],
    typicalMinutes: [8, 15],
    checkpoints: [
      ...PREPARING,
      OPENING(8, "running_phetravel_portal", "eTravel site", " eTravel 官网"),
      cp("landing", 12, "eTravel site opened", "已打开 eTravel 官网", "preparing"),
      cp("after_auth", 22, "Signed in to eTravel", "已登录 eTravel 账户", "preparing"),
      cp("submitted_declaration_view", 26, "Checking existing declarations", "正在核对已有申报", "preparing"),
      cp("declaration_opened", 30, "Declaration form opened", "已打开申报表"),
      cp("form_step", 32, "Filling the declaration", "填写申报表"),
      cp("signature_applied", 80, "Signing the declaration", "签名"),
      cp("family_none_selected", 82, "Travel companions", "同行人员"),
      cp("family_none_confirmed", 84, "Travel companions confirmed", "已确认同行人员"),
      cp("review", 86, "Reviewing the declaration", "核对申报"),
      cp("before_final_submit", 90, "Submitting the declaration", "正在提交申报", "confirming"),
      cp("confirmation", 94, "Getting the confirmation", "正在获取确认结果", "confirming"),
      cp("official_result", 97, "Saving your QR code", "正在保存二维码", "confirming"),
    ],
    aliases: {
      submitted_declaration_other_trip: "submitted_declaration_view",
      official_result_dashboard: "official_result",
    },
    pages: { pattern: /^form_step_(\d+)$/, from: 32, to: 78, total: 24, labelEn: "Declaration page", labelZh: "申报表第" },
  },
  {
    id: "sgac",
    prefixes: ["sgac_step", "sgac"],
    typicalMinutes: [2, 5],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "running_ica_portal", "ICA site", " ICA 官网"),
      cp("sgac_traveller", 30, "Traveller details", "旅客信息"),
      cp("sgac_visit", 55, "Trip details", "行程信息"),
      cp("sgac_review", 80, "Reviewing and submitting", "核对并提交", "confirming"),
    ],
    aliases: { sgac_ltp_review: "sgac_review" },
  },
  {
    id: "mdac",
    prefixes: ["mdac_step", "mdac"],
    typicalMinutes: [2, 5],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "running_mdac_portal", "MDAC site", " MDAC 官网"),
      cp("landing", 18, "MDAC site opened", "已打开 MDAC 官网", "preparing"),
      cp("after_entry", 35, "Traveller details", "旅客信息"),
      cp("after_fill", 60, "Trip details", "行程信息"),
      cp("after_slider", 75, "Passing the site check", "通过官网验证"),
      cp("after_submit", 92, "Getting the confirmation", "正在获取确认结果", "confirming"),
    ],
  },
  {
    id: "tdac",
    prefixes: ["tdac_step", "tdac"],
    typicalMinutes: [3, 6],
    checkpoints: [
      ...PREPARING,
      OPENING(8, "running_tdac_portal", "TDAC site", " TDAC 官网"),
      cp("landing", 14, "TDAC site opened", "已打开 TDAC 官网", "preparing"),
      cp("turnstile_before_solve", 18, "Passing the site check", "正在通过官网安全验证", "preparing"),
      cp("turnstile_after_solve", 24, "Site check passed", "已通过官网安全验证", "preparing"),
      cp("after_entry", 32, "Arrival details", "入境信息"),
      cp("personal_before_continue", 40, "Personal details", "个人信息"),
      cp("after_personal", 46, "Personal details saved", "已保存个人信息"),
      cp("trip_before_accommodation", 54, "Trip details", "行程信息"),
      cp("after_trip", 62, "Accommodation", "住宿信息"),
      cp("after_health_preview", 74, "Health declaration", "健康申报"),
      cp("before_final_submit", 86, "Submitting the card", "正在提交入境卡", "confirming"),
      cp("after_submit_success", 95, "Getting the confirmation", "正在获取确认结果", "confirming"),
    ],
  },
  {
    id: "vn_prearrival",
    prefixes: ["vnpa_step", "vn_prearrival"],
    typicalMinutes: [3, 6],
    checkpoints: [
      ...PREPARING,
      OPENING(8, "running_vn_prearrival_portal", "Vietnam declaration site", "越南入境申报官网"),
      cp("loaded", 15, "Official site opened", "已打开官网", "preparing"),
      cp("email_verification", 25, "Verifying the email", "正在验证邮箱", "preparing"),
      cp("captcha_gate", 35, "Passing the site check", "正在通过官网验证码", "preparing"),
      cp("after_fill_attempt", 60, "Filling the declaration", "填写申报"),
      cp("review", 78, "Reviewing the declaration", "核对申报", "confirming"),
      cp("after_submit", 92, "Getting the QR code", "正在获取二维码", "confirming"),
    ],
  },
  {
    id: "vn_evisa",
    prefixes: ["vn_evisa"],
    typicalMinutes: [5, 10],
    checkpoints: [
      ...PREPARING,
      cp("starting", 6, "Starting the run", "正在启动", "preparing"),
      cp("browser_launching", 8, "Opening the browser", "正在打开浏览器", "preparing"),
      cp("browser_ready", 10, "Browser ready", "浏览器已就绪", "preparing"),
      cp("opening_landing", 14, "Opening the e-Visa site", "正在打开越南电子签官网", "preparing"),
      cp("official_checkpoint", 18, "Passing the site check", "正在通过官网检查", "preparing"),
      cp("acknowledging_note", 22, "Accepting the site notes", "正在确认官网须知", "preparing"),
      cp("application_form_visible", 28, "Application form opened", "已打开申请表"),
      cp("filling_fields", 40, "Filling the application", "填写申请表"),
      cp("advancing_to_review", 70, "Reviewing the application", "核对申请"),
      cp("captcha_solving", 80, "Solving the site check", "正在处理官网验证码", "confirming"),
      cp("captcha_submitted", 88, "Submitting the application", "正在提交申请", "confirming"),
    ],
  },
  {
    id: "indonesia",
    prefixes: ["id_evisa"],
    typicalMinutes: [5, 10],
    checkpoints: [
      ...PREPARING,
      cp("preparing_managed_alias", 6, "Preparing the application email", "正在准备申请专用邮箱", "preparing"),
      cp("official_portal_running", 10, "Opening the e-Visa site", "正在打开印尼电子签官网", "preparing"),
      cp("step_1_processing_passport_image", 16, "Preparing the passport image", "正在处理护照图片"),
      cp("step_1_uploading_passport", 22, "Uploading the passport", "上传护照"),
      cp("step_1_uploading_photo", 28, "Uploading the photo", "上传照片"),
      cp("step_1_photo_ready", 32, "Photo uploaded", "照片已上传"),
      cp("step_1_clicking_next", 36, "Saving step 1", "保存第一步"),
      cp("step_1_waiting_for_next", 40, "Waiting for the site", "等待官网响应"),
      cp("step_2_started", 46, "Travel details", "行程信息"),
      cp("step_2_filled_text_fields", 54, "Travel details filled", "已填写行程信息"),
      cp("step_2_uploaded_return_ticket", 60, "Uploading the return ticket", "上传返程机票"),
      cp("step_2_uploaded_bank_statement", 66, "Uploading the bank statement", "上传银行流水"),
      cp("step_2_uploaded_support_passport", 70, "Uploading supporting documents", "上传支持文件"),
      cp("step_2_clicking_next", 74, "Saving step 2", "保存第二步"),
      cp("step_3_started", 80, "Reviewing the application", "核对申请", "confirming"),
      cp("step_3_ready_for_applicant", 90, "Application ready", "申请已准备好", "confirming"),
    ],
    aliases: {
      step_1_retrying_official_save: "step_1_clicking_next",
      step_1_retrying_official_submit: "step_1_clicking_next",
    },
  },
  {
    id: "kr_arrival_card",
    prefixes: ["kr_arrival_card"],
    typicalMinutes: [2, 5],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "official_portal_submission", "K-ETA arrival card site", "韩国入境卡官网"),
      cp("form_landing", 20, "Official site opened", "已打开官网", "preparing"),
      cp("email_verification", 35, "Verifying the email", "正在验证邮箱", "preparing"),
      cp("after_fill", 70, "Filling the arrival card", "填写入境卡"),
      cp("after_submit", 92, "Getting the confirmation", "正在获取确认结果", "confirming"),
    ],
  },
  {
    id: "tw_entry_permit",
    prefixes: ["tw_entry_permit"],
    typicalMinutes: [3, 6],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "official_portal_submission", "Taiwan entry permit site", "台湾入台证官网"),
      cp("entry", 15, "Official site opened", "已打开官网", "preparing"),
      cp("email_verify", 25, "Verifying the email", "正在验证邮箱", "preparing"),
      cp("terms", 35, "Accepting the terms", "确认条款"),
      cp("delivery", 45, "Delivery details", "领取方式"),
      cp("form", 60, "Filling the application", "填写申请表"),
      cp("uploading_documents", 72, "Uploading the supporting files", "上传申请文件"),
      cp("validating", 80, "Checking the official page", "校验官网页面", "confirming"),
      cp("captcha_boundary", 88, "Submitting the application", "正在提交申请", "confirming"),
    ],
    aliases: { logging_in: "entry", otp_required: "email_verify", filling_fields: "form" },
  },
  {
    id: "ke_eta",
    prefixes: ["ke_eta"],
    typicalMinutes: [3, 8],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "official_portal_submission", "Kenya eTA site", "肯尼亚 eTA 官网"),
      cp("landing", 20, "Filling the application", "填写申请表"),
    ],
  },
  {
    id: "jp_vjw",
    prefixes: ["jp_vjw"],
    typicalMinutes: [3, 8],
    checkpoints: [
      ...PREPARING,
      OPENING(10, "official_portal_submission", "Visit Japan Web site", " Visit Japan Web 官网"),
    ],
  },
];

/** Used for a run whose flow has no table yet: only the shared start. */
const GENERIC_FLOW: RunFlow = {
  id: "generic",
  prefixes: [],
  typicalMinutes: [3, 10],
  checkpoints: [
    ...PREPARING,
    cp("official_portal_submission", 10, "Filling the official form", "正在填写官网表单"),
  ],
};

function flowFor(country: string | null | undefined, visaType: string | null | undefined): RunFlow | null {
  const byId = (id: string) => FLOWS.find((flow) => flow.id === id) ?? null;
  if (isPhilippinesEtravelApplication(country, visaType)) return byId("ph_etravel");
  if (isSgArrivalCardApplication(country, visaType)) return byId("sgac");
  if (isMalaysiaMdacApplication(country, visaType)) return byId("mdac");
  if (isThailandTdacApplication(country, visaType)) return byId("tdac");
  if (isVietnamPrearrivalApplication(country, visaType)) return byId("vn_prearrival");
  if (isVietnamEVisaApplication(country, visaType)) return byId("vn_evisa");
  if (isIndonesiaEVisaApplication(country, visaType)) return byId("indonesia");
  if (isKoreaEArrivalCardApplication(country, visaType)) return byId("kr_arrival_card");
  if (isTaiwanEntryPermitApplication(country, visaType)) return byId("tw_entry_permit");
  if (isKenyaEtaApplication(country, visaType)) return byId("ke_eta");
  if (isJapanVisitJapanWebApplication(country, visaType)) return byId("jp_vjw");
  return null;
}

function stripPrefix(flow: RunFlow, stage: string): string {
  const separator = stage.indexOf(":");
  if (separator < 0) return stage;
  const prefix = stage.slice(0, separator);
  if (flow.prefixes.includes(prefix)) return stage.slice(separator + 1);
  // Vietnam writes `official_checkpoint:<state>`; keep the part before `:`.
  return prefix;
}

function lookupFlow(flow: RunFlow, stage: string): RunProgressInfo | null {
  const raw = stripPrefix(flow, stage.trim().toLowerCase());
  const key = flow.aliases?.[raw] ?? raw;
  const total = flow.checkpoints.length;
  const info = (index: number, override?: Partial<RunCheckpoint>): RunProgressInfo => {
    const checkpoint = { ...flow.checkpoints[index], ...override };
    const next = flow.checkpoints[index + 1];
    const [, maxMinutes] = flow.typicalMinutes;
    return {
      ...checkpoint,
      step: index + 1,
      totalSteps: total,
      ceiling: Math.max(checkpoint.progress, (next ? next.progress : 100) - 1),
      minutesLeft: Math.max(1, Math.ceil(((100 - checkpoint.progress) / 100) * maxMinutes)),
    };
  };

  const page = flow.pages ? flow.pages.pattern.exec(raw) : null;
  if (flow.pages && page) {
    const index = flow.checkpoints.findIndex((checkpoint) => checkpoint.key === "form_step");
    if (index < 0) return null;
    const number = Math.max(1, Math.min(flow.pages.total, Number(page[1])));
    const { from, to } = flow.pages;
    const progress = Math.round(from + ((to - from) * (number - 1)) / Math.max(1, flow.pages.total - 1));
    const result = info(index, {
      progress,
      labelEn: `${flow.pages.labelEn} ${number}`,
      labelZh: `${flow.pages.labelZh} ${number} 页`,
    });
    return { ...result, ceiling: Math.max(progress, Math.min(result.ceiling, progress + 3)) };
  }

  const index = flow.checkpoints.findIndex((checkpoint) => checkpoint.key === key);
  return index < 0 ? null : info(index);
}

/**
 * The checkpoint a run has reached, or null when the stage is not one of the
 * flow's checkpoints (the caller then keeps showing the last one it knew).
 */
export function runProgressForStage(
  country: string | null | undefined,
  visaType: string | null | undefined,
  stage: string | null | undefined,
): RunProgressInfo | null {
  if (!stage?.trim()) return null;
  if (isDs160VisaType(visaType)) return ds160ProgressForStage(stage);
  if (isFranceVisasVisaType(visaType) || country?.toUpperCase() === "FR" || country?.toLowerCase() === "france") {
    return franceProgressForStage(stage);
  }
  if (isUkStandardVisitorApplication(country, visaType)) return ukProgressForStage(stage);
  return lookupFlow(flowFor(country, visaType) ?? GENERIC_FLOW, stage);
}

/**
 * The checkpoint shown before a run reports one: waiting for a runner while
 * queued, checking the answers once it has started.
 */
export function runStartCheckpoint(
  started = false,
  country?: string | null,
  visaType?: string | null,
): RunProgressInfo {
  const checkpoint = lookupFlow(GENERIC_FLOW, started ? "mapping_answers" : "queued") as RunProgressInfo;
  // Estimate from this flow's typical length, so the time left never
  // contradicts the "usually takes X–Y minutes" range shown beside it.
  const maxMinutes = Number(typicalRunRange(country, visaType).split("–")[1]) || GENERIC_FLOW.typicalMinutes[1];
  return {
    ...checkpoint,
    minutesLeft: Math.max(1, Math.ceil(((100 - checkpoint.progress) / 100) * maxMinutes)),
  };
}

/** "5–10" style range of a typical run, in minutes. */
export function typicalRunRange(country: string | null | undefined, visaType: string | null | undefined): string {
  if (isDs160VisaType(visaType)) return "5–10";
  if (isUkStandardVisitorApplication(country, visaType)) return "3–6";
  if (isFranceVisasVisaType(visaType) || country?.toUpperCase() === "FR") return "2–5";
  const [min, max] = (flowFor(country, visaType) ?? GENERIC_FLOW).typicalMinutes;
  return `${min}–${max}`;
}

export const RUN_PROGRESS_FLOW_IDS = FLOWS.map((flow) => flow.id);

/** For tests and the preview page: every checkpoint key of a flow. */
export function runFlowCheckpointKeys(flowId: string): string[] {
  const flow = FLOWS.find((candidate) => candidate.id === flowId);
  return flow ? flow.checkpoints.map((checkpoint) => `${flow.prefixes[0] ?? flow.id}:${checkpoint.key}`) : [];
}
