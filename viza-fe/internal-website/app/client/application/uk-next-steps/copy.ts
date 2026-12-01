import type { HelpArticleSection } from "@/components/client/help-article";
import type { HandoverChecklistCopy } from "../_components/result-cards/HandoverChecklist";

/**
 * "What to do after VIZA fills in your UK visa form" for Standard Visitor
 * applicants in mainland China. Every fact here was read on 2026-12-01 from
 * GOV.UK (standard-visitor, apply-standard-visitor-visa, sign-in-visa,
 * faster-decision-visa-settlement, find-a-visa-application-centre) and the
 * UK visa centre site in China (visa.vfsglobal.com/chn/zh/gbr: attend-centre,
 * what-to-bring, your-appointment). Do not add facts from memory. GOV.UK's
 * fee table page listed different visit fees from the visitor page on that
 * day, so the guide quotes the visitor page and says the payment page shows
 * the exact amount. Re-check fees, centres and hours when they change.
 */
export const UK_NEXT_STEPS_CHECKED_ON = "2026-12-01";

export const UK_OFFICIAL_LINKS = {
  apply: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa",
  signIn: "https://www.gov.uk/sign-in-visa",
  fasterDecision: "https://www.gov.uk/faster-decision-visa-settlement",
  vfsCentres: "https://visa.vfsglobal.com/chn/zh/gbr/attend-centre",
  vfsAppointment: "https://visa.vfsglobal.com/chn/zh/gbr/your-appointment",
  vfsWhatToBring: "https://visa.vfsglobal.com/chn/zh/gbr/attend-centre/what-to-bring",
  evisa: "https://www.gov.uk/evisa/set-up-ukvi-account",
} as const;

interface VfsCentre {
  cityZh: string;
  cityEn: string;
  daysZh: string;
  daysEn: string;
}

const WEEKDAYS_ZH = "周一至周五";
const WEEKDAYS_EN = "Monday to Friday";

/** UK visa application centres in mainland China, as listed by VFS Global. All open 9:00–15:00. */
export const VFS_CENTRES: readonly VfsCentre[] = [
  { cityZh: "北京", cityEn: "Beijing", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "上海", cityEn: "Shanghai", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "上海（中国银行）", cityEn: "Shanghai (Bank of China)", daysZh: "周三、周五和周六", daysEn: "Wednesday, Friday and Saturday" },
  { cityZh: "广州", cityEn: "Guangzhou", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "深圳", cityEn: "Shenzhen", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "成都", cityEn: "Chengdu", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "重庆", cityEn: "Chongqing", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "重庆（中国银行）", cityEn: "Chongqing (Bank of China)", daysZh: "周二和周四", daysEn: "Tuesday and Thursday" },
  { cityZh: "南京", cityEn: "Nanjing", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "南京（中国银行）", cityEn: "Nanjing (Bank of China)", daysZh: "周二、周三和周四", daysEn: "Tuesday, Wednesday and Thursday" },
  { cityZh: "杭州", cityEn: "Hangzhou", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "武汉", cityEn: "Wuhan", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "长沙", cityEn: "Changsha", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "西安", cityEn: "Xi'an", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "沈阳", cityEn: "Shenyang", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "济南", cityEn: "Jinan", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "福州", cityEn: "Fuzhou", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
  { cityZh: "昆明", cityEn: "Kunming", daysZh: WEEKDAYS_ZH, daysEn: WEEKDAYS_EN },
];

export interface UkNextStepsCopy {
  title: string;
  subtitle: string;
  topBackLabel: string;
  backLabel: string;
  sections: HelpArticleSection[];
}

function isZh(locale: string): boolean {
  return locale.toLowerCase().startsWith("zh");
}

function zh(reference: string | null): UkNextStepsCopy {
  return {
    title: "英国签证：表格填好之后怎么做",
    subtitle: `VIZA 已在英国官网替你填好标准访客签证申请，停在最后的声明页。下面告诉你如何登录、确认声明、付款、预约签证中心并完成递交。信息核对自 GOV.UK 和英国签证申请中心官网（${UK_NEXT_STEPS_CHECKED_ON}）。`,
    topBackLabel: "提交结果",
    backLabel: "返回提交结果",
    sections: [
      {
        heading: "先了解这几点",
        content: [
          {
            type: "list",
            items: [
              "VIZA 已经填好全部官方表格，但没有替你确认声明，也没有付款。声明和付款必须由你本人在官网完成。",
              "VIZA 不收取、也不代付英国政府的签证费。",
              "英国在中国大陆的签证申请中心由 VFS Global 运营，负责采集指纹和照片、接收材料，不负责审批。",
              ...(reference ? [`你的申请参考号：${reference}`] : []),
            ],
          },
        ],
      },
      {
        heading: "第 1 步：登录官网，打开已填好的申请",
        content: [
          {
            type: "list",
            items: [
              "在 VIZA 提交结果页点「显示申请账户凭据」，可以看到 UKVI 账户的邮箱、密码和官方继续申请链接。",
              "点「打开官方申请」，用这个邮箱和密码登录，就会回到 VIZA 填好的申请。",
              "也可以用官网的登录方式：打开注册邮件（标题为 UK visa application: sign in details）里的链接，输入密码；或者输入申请时使用的护照信息和出生日期。",
              "如果超过 10 周没有回到申请，可能无法再登录，请尽快完成。",
            ],
          },
          { type: "links", items: [{ label: "GOV.UK：登录已保存的签证申请", href: UK_OFFICIAL_LINKS.signIn }] },
        ],
      },
      {
        heading: "第 2 步：核对答案，确认声明",
        content: [
          {
            type: "list",
            items: [
              "在「Check your answers」页逐项核对，尤其是姓名、出生日期、护照号、出行日期和家人信息。发现错误可以直接在官网修改。",
              "仔细阅读声明（declaration），确认所填内容真实完整后再勾选。声明代表你本人对内容负责，VIZA 不会替你确认。",
            ],
          },
        ],
      },
      {
        heading: "第 3 步：在 GOV.UK 支付签证费",
        content: [
          {
            type: "list",
            items: [
              "完成声明后，按官网提示在线支付签证申请费。实际金额以付款页面显示为准。",
              "GOV.UK 标准访客签证页面列出的费用：最长 6 个月 £135；2 年长期访客签证 £506；5 年 £903；10 年 £1,128（长期签证每次最多停留 6 个月）。",
              "签证费只有在申请尚未处理时才能退款；如果被拒签或获得的签证期限更短，申请费不退。",
              "加急服务（并非所有签证中心都提供，申请时会告知是否可选）：优先服务额外 £500，多数申请通常 5 个工作日内出结果；超级优先额外 £1,000，通常在下一个工作日结束前出结果。如果超时，通常不退加急费。",
            ],
          },
          {
            type: "links",
            items: [
              { label: "GOV.UK：标准访客签证费用与申请", href: UK_OFFICIAL_LINKS.apply },
              { label: "GOV.UK：加急审理服务", href: UK_OFFICIAL_LINKS.fasterDecision },
            ],
          },
        ],
      },
      {
        heading: "第 4 步：预约签证申请中心，上传材料",
        content: [
          {
            type: "list",
            items: [
              "在 GOV.UK 完成申请并付款后，官网会自动引导你到签证申请中心（VFS Global）预约。",
              "所有签证申请中心都必须预约。提交在线申请后，你最多有 240 天时间预约并提供生物信息；预约可以多次修改。",
              "支持材料可以自己在 VFS 预约系统里上传；如果不自己上传，需要购买「文件上传协助」服务，并把要上传的文件打印或复印带到中心。",
              "自己上传材料的，还要上传护照或旅行证的彩色复印件，包括去其他国家的旅行记录和所有官方签注。",
              "VFS 提供的其他付费服务是可选的。",
            ],
          },
          {
            type: "links",
            items: [
              { label: "VFS Global：英国签证预约", href: UK_OFFICIAL_LINKS.vfsAppointment },
            ],
          },
        ],
      },
      {
        heading: "第 5 步：按预约前往签证中心",
        content: [
          { type: "paragraph", text: "当天带上：" },
          {
            type: "list",
            items: [
              "预约确认函（VFS 会发到你的邮箱）。",
              "有效护照或旅行证，有效期需覆盖在英国的整个停留期。",
              "纸质材料清单：填完签证申请表后在 GOV.UK 下载并打印。",
              "如果没有自己上传支持材料：打印或复印好的材料（并已购买文件上传协助服务）。",
            ],
          },
          {
            type: "list",
            items: [
              "在中心用护照核验身份，采集指纹和照片，并提交证明你符合标准访客签证条件的材料。",
              "护照当天退还。签证中心可能会在审理期间保留你的其他一些材料。",
            ],
          },
          { type: "links", items: [{ label: "VFS Global：前往签证中心需要携带什么", href: UK_OFFICIAL_LINKS.vfsWhatToBring }] },
        ],
      },
      {
        heading: "签证申请中心和开放时间",
        content: [
          ...VFS_CENTRES.map((centre) => ({
            type: "paragraph" as const,
            text: `${centre.cityZh}：${centre.daysZh} 9:00–15:00`,
          })),
          { type: "links", items: [{ label: "VFS Global：英国签证申请中心列表", href: UK_OFFICIAL_LINKS.vfsCentres }] },
        ],
      },
      {
        heading: "递交之后",
        content: [
          {
            type: "list",
            items: [
              "在线申请、身份核验和材料都完成后，通常 3 周内会收到决定。Home Office 做出决定后会发邮件通知你。",
              "获批后你会得到 eVisa（电子签证，记录你的身份和移民状态）。要查看它，需要创建 UKVI 账户、核验身份，并把账户和 eVisa 关联。通常可以马上看到，最长可能需要 24 小时。",
            ],
          },
          { type: "links", items: [{ label: "GOV.UK：设置 UKVI 账户查看 eVisa", href: UK_OFFICIAL_LINKS.evisa }] },
          {
            type: "tip",
            text: `本页信息核对自 GOV.UK 和 visa.vfsglobal.com（${UK_NEXT_STEPS_CHECKED_ON}）。费用、签证中心和开放时间可能调整，请以官网为准。`,
          },
        ],
      },
    ],
  };
}

function en(reference: string | null): UkNextStepsCopy {
  return {
    title: "UK visa: what to do after VIZA fills in your form",
    subtitle: `VIZA has filled in your Standard Visitor application on the official UK site and stopped at the final declaration. This guide shows how to sign in, declare, pay, book a visa application centre and finish. Checked against GOV.UK and the UK visa application centre site on ${UK_NEXT_STEPS_CHECKED_ON}.`,
    topBackLabel: "Submission result",
    backLabel: "Back to submission result",
    sections: [
      {
        heading: "Before you start",
        content: [
          {
            type: "list",
            items: [
              "VIZA filled in every official form page but did not make the declaration or pay. You make the declaration and pay yourself on the official site.",
              "VIZA does not collect or pay UK government visa fees.",
              "UK visa application centres in mainland China are run by VFS Global. They take your fingerprints and photo and receive documents; they do not decide applications.",
              ...(reference ? [`Your application reference: ${reference}`] : []),
            ],
          },
        ],
      },
      {
        heading: "Step 1: Sign in and open the application VIZA filled in",
        content: [
          {
            type: "list",
            items: [
              "On the VIZA result page, choose \"Reveal account credentials\" to see the UKVI account email, password and the official resume link.",
              "Choose \"Open official application\" and sign in with that email and password to return to the application VIZA filled in.",
              "You can also sign in the official way: follow the link in the registration email (subject \"UK visa application: sign in details\") and enter the password, or enter the passport details you applied with and your date of birth.",
              "You may not be able to sign in if you have not returned to the application for over 10 weeks, so finish it soon.",
            ],
          },
          { type: "links", items: [{ label: "GOV.UK: sign in to a saved visa application", href: UK_OFFICIAL_LINKS.signIn }] },
        ],
      },
      {
        heading: "Step 2: Check your answers and make the declaration",
        content: [
          {
            type: "list",
            items: [
              "On \"Check your answers\", go through every answer, especially names, date of birth, passport number, travel dates and family details. You can correct anything on the official site.",
              "Read the declaration carefully and tick it only when the answers are true and complete. The declaration is yours; VIZA never makes it for you.",
            ],
          },
        ],
      },
      {
        heading: "Step 3: Pay the visa fee on GOV.UK",
        content: [
          {
            type: "list",
            items: [
              "After the declaration, pay the application fee online as the site shows. The payment page shows the exact amount.",
              "Fees listed on the GOV.UK Standard Visitor page: up to 6 months £135; 2-year long-term visit visa £506; 5-year £903; 10-year £1,128 (long-term visas allow up to 6 months per visit).",
              "The fee is refunded only if the application has not been processed yet; it is not refunded if you are refused or get a shorter visa.",
              "Faster decisions (not offered at every centre; you are told when you apply): priority costs £500 extra, with a decision usually within 5 working days for most visas; super priority costs £1,000 extra, usually by the end of the next working day. If it takes longer, you will not usually get this fee back.",
            ],
          },
          {
            type: "links",
            items: [
              { label: "GOV.UK: Standard Visitor fees and how to apply", href: UK_OFFICIAL_LINKS.apply },
              { label: "GOV.UK: get a faster decision", href: UK_OFFICIAL_LINKS.fasterDecision },
            ],
          },
        ],
      },
      {
        heading: "Step 4: Book the visa application centre and upload documents",
        content: [
          {
            type: "list",
            items: [
              "Once you complete the application and pay on GOV.UK, you are sent automatically to book at the visa application centre (VFS Global).",
              "Every centre needs an appointment. After submitting online you have up to 240 days to book and give your biometrics, and you can change the appointment as often as you need.",
              "Upload your supporting documents yourself in the VFS booking system, or buy the \"document upload assistance\" service and bring printed copies of what needs uploading.",
              "If you upload yourself, also upload a colour copy of your passport or travel document, including travel records to other countries and all official endorsements.",
              "Other paid VFS services are optional.",
            ],
          },
          { type: "links", items: [{ label: "VFS Global: UK visa appointments", href: UK_OFFICIAL_LINKS.vfsAppointment }] },
        ],
      },
      {
        heading: "Step 5: Go to your appointment",
        content: [
          { type: "paragraph", text: "Bring:" },
          {
            type: "list",
            items: [
              "Your appointment confirmation (VFS emails it to you).",
              "A valid passport or travel document, valid for your whole stay in the UK.",
              "The paper document checklist you download from GOV.UK after completing the form.",
              "If you did not upload your documents: printed copies of them (with the document upload assistance service).",
            ],
          },
          {
            type: "list",
            items: [
              "At the centre you prove your identity with your passport, have your fingerprints and photo taken, and provide documents showing you are eligible for a Standard Visitor visa.",
              "You get your passport back the same day. The centre may keep some other documents while your application is processed.",
            ],
          },
          { type: "links", items: [{ label: "VFS Global: what to bring", href: UK_OFFICIAL_LINKS.vfsWhatToBring }] },
        ],
      },
      {
        heading: "Visa application centres and hours",
        content: [
          ...VFS_CENTRES.map((centre) => ({
            type: "paragraph" as const,
            text: `${centre.cityEn}: ${centre.daysEn}, 9:00–15:00`,
          })),
          { type: "links", items: [{ label: "VFS Global: UK visa application centres", href: UK_OFFICIAL_LINKS.vfsCentres }] },
        ],
      },
      {
        heading: "After you apply",
        content: [
          {
            type: "list",
            items: [
              "Once you have applied online, proved your identity and provided your documents, you usually get a decision within 3 weeks. You get an email when the Home Office has decided.",
              "If approved, you get an eVisa, a digital record of your identity and immigration status. To see it, create a UKVI account, confirm your identity and link the account to your eVisa. It is usually available straight away, but can take up to 24 hours.",
            ],
          },
          { type: "links", items: [{ label: "GOV.UK: set up a UKVI account for your eVisa", href: UK_OFFICIAL_LINKS.evisa }] },
          {
            type: "tip",
            text: `Checked against GOV.UK and visa.vfsglobal.com on ${UK_NEXT_STEPS_CHECKED_ON}. Fees, centres and hours can change; the official sites take precedence.`,
          },
        ],
      },
    ],
  };
}

export function getUkNextStepsCopy(
  locale: string,
  options: { applicationReference?: string | null } = {},
): UkNextStepsCopy {
  const reference = options.applicationReference?.trim() || null;
  return isZh(locale) ? zh(reference) : en(reference);
}

/** The short checklist on the UK result card, from the same checked facts. */
export function getUkHandoverCopy(locale: string): HandoverChecklistCopy {
  if (isZh(locale)) {
    return {
      title: "你现在需要做的",
      intro: "VIZA 已在英国官网填好全部表格，停在最后的声明页。剩下的步骤必须由你本人完成：",
      steps: [
        { title: "登录官网，打开申请", body: "点下方「显示申请账户凭据」，再点「打开官方申请」，用其中的邮箱和密码登录。超过 10 周不回到申请可能无法登录。" },
        { title: "核对答案，本人确认声明", body: "在「Check your answers」逐项核对，有错直接在官网修改，然后阅读并勾选声明。VIZA 不会替你确认。" },
        { title: "在 GOV.UK 支付签证费", body: "标准访客签证（最长 6 个月）GOV.UK 列出的费用是 £135，以付款页面金额为准。VIZA 不收取也不代付。" },
        { title: "预约签证中心，上传材料", body: "付款后官网会自动带你到 VFS Global 预约。最多 240 天内要完成预约和生物信息采集。" },
        { title: "按时到签证中心", body: "带预约确认函、护照和 GOV.UK 下载的材料清单，采集指纹和照片，护照当天退还。通常 3 周内出结果。" },
      ],
      guideTitle: "查看完整步骤说明",
      guideBody: "费用、加急服务、签证中心地址与开放时间、递交当天带什么、拿到 eVisa 之后。",
      guideLoading: "正在打开",
    };
  }
  return {
    title: "What you do now",
    intro: "VIZA filled in every page of your application on the official UK site and stopped at the final declaration. Only you can do the rest:",
    steps: [
      { title: "Sign in and open the application", body: "Choose \"Reveal account credentials\" below, then \"Open official application\", and sign in with that email and password. After 10 weeks away you may not be able to sign in." },
      { title: "Check your answers and make the declaration", body: "Go through \"Check your answers\", correct anything on the official site, then read and tick the declaration. VIZA never makes it for you." },
      { title: "Pay the visa fee on GOV.UK", body: "GOV.UK lists £135 for a Standard Visitor visa of up to 6 months; the payment page shows the exact amount. VIZA does not collect or pay it." },
      { title: "Book the visa centre and upload documents", body: "After paying you are sent to VFS Global to book. You have up to 240 days to book and give your biometrics." },
      { title: "Go to your appointment", body: "Bring the appointment confirmation, your passport and the checklist from GOV.UK. Your fingerprints and photo are taken and your passport is returned the same day. A decision usually takes 3 weeks." },
    ],
    guideTitle: "Read the full guide",
    guideBody: "Fees, faster decisions, visa centres and hours, what to bring, and getting your eVisa.",
    guideLoading: "Opening",
  };
}
