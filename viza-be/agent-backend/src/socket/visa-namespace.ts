import { Namespace, Socket } from 'socket.io';
import { buildVisaQuickReplies } from '../services/visa-quick-replies.js';
import { Logger } from '../utils/logger.js';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  visaAgentRunDiagnostics,
  visaChatMessages,
  visaChatSessions,
} from '../db/schema.js';
import { verifyVisaChatTicket } from './visa-chat-ticket.js';
import {
  streamChat,
  buildApplicationContext,
  buildSystemPrompt,
  normalizeResponseLocale,
  resolveReplyLocale,
  type ApplicationBlockPayload,
  type ResponseLocale,
} from '../agent/index.js';
import {
  retrieveVisaKnowledge,
  formatKnowledgeContext,
  type VisaKnowledgeIntent,
} from '../services/visa-knowledge.service.js';
import {
  COUNTRY_DISPLAY_NAMES,
  VISA_DESTINATION_REGISTRY,
  VISA_SERVICE_COUNTRIES,
  countrySupportsVisaType,
  detectKnowledgeCountries,
  detectKnowledgeCountriesInOrder,
  getDefaultVisitorVisaType,
  isVisaServiceSupportedCountry,
  isSchengenKnowledgeCountry,
  normalizeKnowledgeCountry,
  type SupportedKnowledgeCountry,
} from '../config/visa-destination-registry.js';
import {
  buildVisaConversationStatePrompt,
  loadVisaConversationState,
  normalizePassportCountryIso3,
  normalizeVisaConversationState,
  persistVisaConversationStateIfChanged,
  stripPassportCountryMentions,
  summarizeVisaConversationState,
  updateVisaConversationState,
  type VisaConversationState,
  type VisaConversationStateSnapshot,
} from '../services/visa-conversation-state.service.js';
import {
  buildVisaEntryRulePrompt,
  resolveVisaEntryRule,
  type VisaEntryRule,
} from '../services/visa-entry-rule.service.js';
import type { VisaProductRecommendation } from '../config/visa-product-registry.js';
import {
  ChatCapacityError,
  ChatConcurrencyGate,
  readChatCapacityLimits,
} from './chat-concurrency.js';
import { persistApplicationBlocksWithFallback } from './application-block-persistence.js';
import {
  buildChatTurnBootstrapQuery,
  loadChatTurnBootstrap,
  persistUserMessageAndLoadChatTurnBootstrap,
  type ChatTurnBootstrap,
  type ChatTurnBootstrapRow,
} from './chat-turn-bootstrap.js';
import {
  persistChatTurnCompletion,
  type ChatTurnCompletionDiagnostic,
} from './chat-turn-completion.js';
import { persistVisibleVisaChatMessage } from './visible-chat-message.js';

const logger = new Logger({ serviceName: 'VisaNamespace' });
const CHAT_HISTORY_LIMIT = 50;

let chatConcurrencyGate: ChatConcurrencyGate | null = null;

function getChatConcurrencyGate(): ChatConcurrencyGate {
  if (!chatConcurrencyGate) {
    const limits = readChatCapacityLimits();
    chatConcurrencyGate = new ChatConcurrencyGate(
      limits.maxActive,
      limits.maxQueued,
      limits.queueTimeoutMs,
    );
  }
  return chatConcurrencyGate;
}

async function saveVisibleVisaChatMessage(
  sessionId: string,
  role: 'user' | 'assistant',
  content: string
): Promise<void> {
  await persistVisibleVisaChatMessage(
    sessionId,
    role,
    content,
    (query) => db.execute(query)
  );
}

function includesAny(value: string, terms: string[]): boolean {
  return terms.some((term) => value.includes(term));
}

function uniqueCountries(countries: SupportedKnowledgeCountry[]): SupportedKnowledgeCountry[] {
  return Array.from(new Set(countries));
}

export function detectUnsupportedServiceCountries(message: string): SupportedKnowledgeCountry[] {
  return uniqueCountries(detectKnowledgeCountries(message.toLowerCase())).filter(
    (country) => !isVisaServiceSupportedCountry(country)
  );
}

export function resolveKnowledgeCountry(
  message: string,
  applicationCountry?: string | null,
  recentUserContext?: string
): SupportedKnowledgeCountry | null {
  const normalized = message.toLowerCase();
  const matchedCountries = detectKnowledgeCountries(normalized);
  const unsupportedCountries = uniqueCountries(matchedCountries).filter(
    (country) => !isVisaServiceSupportedCountry(country)
  );
  const serviceCountries = uniqueCountries(
    matchedCountries.filter(isVisaServiceSupportedCountry)
  );
  const mentionsSchengen = includesAny(normalized, ['申根', 'schengen']);

  if (
    unsupportedCountries.length === 1 &&
    serviceCountries.length === 1 &&
    serviceCountries[0] === 'us' &&
    includesAny(normalized, ['美国签证', '美签', 'us visa', 'u.s. visa', 'valid us'])
  ) {
    return null;
  }

  if (serviceCountries.length === 1) {
    return serviceCountries[0];
  }

  if (serviceCountries.length > 1) {
    return null;
  }

  if (recentUserContext) {
    const contextCountries = uniqueCountries(
      detectKnowledgeCountries(recentUserContext.toLowerCase()).filter(
        isVisaServiceSupportedCountry
      )
    );

    if (contextCountries.length === 1) {
      return contextCountries[0];
    }

    if (contextCountries.length > 1) {
      return null;
    }
  }

  const contextCountry = normalizeKnowledgeCountry(applicationCountry);
  if (!isVisaServiceSupportedCountry(contextCountry)) {
    return null;
  }
  if (mentionsSchengen && !isSchengenKnowledgeCountry(contextCountry)) {
    return null;
  }

  return contextCountry;
}

export function buildRecentUserContext(
  history: Array<{ role: 'user' | 'assistant'; content: string }>
): string {
  return history
    .filter((msg) => msg.role === 'user')
    .slice(-6)
    .map((msg) => msg.content)
    .join('\n');
}

function splitCompactAnswer(message: string): string[] {
  return message
    .split(/[,，、;；\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function isCompactFollowUp(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (/[?？]/.test(trimmed)) return false;
  return /[,，、;；]/.test(trimmed) || /^[\d\s,，.．、;；天日days]+$/i.test(trimmed);
}

function extractNumberedQuestions(content: string): string[] {
  return content
    .split('\n')
    .map((line) => line.trim())
    .map((line) => {
      const match = line.match(/^(?:[-*]\s*)?(?:\d+[.)、]|[（(]?\d+[）)])\s*(.+)$/);
      return match?.[1]?.trim() ?? '';
    })
    .filter(Boolean);
}

function inferQuestionSlot(question: string): string | null {
  const normalized = question.toLowerCase();
  if (includesAny(normalized, ['国籍', '护照', 'nationality', 'passport'])) {
    return 'nationality/passport';
  }
  if (includesAny(normalized, ['居住', '住在', '所在', 'current residence', 'currently live', 'apply from'])) {
    return 'residence/apply-from';
  }
  if (includesAny(normalized, ['停留', '多少天', '几天', 'how long', 'days'])) {
    return 'stay length';
  }
  if (includesAny(normalized, ['其他申根', '除', 'other schengen'])) {
    return 'other Schengen countries';
  }
  if (includesAny(normalized, ['目的', 'purpose', 'tourism', 'business'])) {
    return 'trip purpose';
  }
  if (includesAny(normalized, ['目的地', 'destination'])) {
    return 'destination';
  }
  return null;
}

function findPriorMainDestination(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  lastAssistantContent: string
): SupportedKnowledgeCountry | null {
  const exclusionMatch = lastAssistantContent.match(/除(.{0,20}?)(?:外|之外|以外)/);
  if (exclusionMatch?.[1]) {
    const excludedCountries = detectKnowledgeCountriesInOrder(exclusionMatch[1]);
    if (excludedCountries.length === 1) {
      return excludedCountries[0];
    }
  }

  for (const msg of [...history].reverse()) {
    if (msg.role !== 'user') continue;
    const countries = detectKnowledgeCountriesInOrder(msg.content);
    if (countries.length === 1) {
      return countries[0];
    }
  }

  return null;
}

function parseStayDays(value: string): number | null {
  const match = value.trim().match(/^(\d+(?:[.．]\d+)?)\s*(?:天|日|days?)?$/i);
  if (!match) return null;
  return Number(match[1].replace('．', '.'));
}

export function buildCompactAnswerInterpretation(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  latestMessage: string
): string | null {
  if (!isCompactFollowUp(latestMessage)) return null;

  const priorHistory =
    history[history.length - 1]?.role === 'user' &&
    history[history.length - 1]?.content === latestMessage
      ? history.slice(0, -1)
      : history;
  const lastAssistant = [...priorHistory].reverse().find((msg) => msg.role === 'assistant');
  if (!lastAssistant) return null;

  const parts = splitCompactAnswer(latestMessage);
  const lines: string[] = [
    `The user's latest message "${latestMessage}" is a compact answer to your previous assistant question, not a new standalone visa request.`,
  ];

  const numberedQuestions = extractNumberedQuestions(lastAssistant.content);
  if (numberedQuestions.length >= 2 && parts.length >= 2) {
    lines.push('Map the compact answers to the previous numbered questions in order:');
    numberedQuestions.forEach((question, index) => {
      const slot = inferQuestionSlot(question) ?? `question ${index + 1}`;
      const value =
        index === numberedQuestions.length - 1
          ? parts.slice(index).join(', ')
          : parts[index];
      if (value) {
        lines.push(`- ${slot}: ${value}`);
      }
    });

    const priorMainDestination = findPriorMainDestination(
      priorHistory,
      lastAssistant.content
    );
    const otherSchengenQuestion = numberedQuestions.find(
      (question) => inferQuestionSlot(question) === 'other Schengen countries'
    );
    if (priorMainDestination && otherSchengenQuestion) {
      const otherSchengenValue = parts
        .slice(Math.max(0, numberedQuestions.indexOf(otherSchengenQuestion)))
        .join(', ');
      const otherCountries = detectKnowledgeCountriesInOrder(otherSchengenValue);
      const destinations = Array.from(
        new Set([priorMainDestination, ...otherCountries])
      );
      lines.push(
        `- Preserve the previously stated main destination ${COUNTRY_DISPLAY_NAMES[priorMainDestination]}; the other Schengen countries are ${otherCountries.map((country) => COUNTRY_DISPLAY_NAMES[country]).join(', ') || 'not specified'}.`
      );
      lines.push(
        `- Overall Schengen destination set: ${destinations.map((country) => COUNTRY_DISPLAY_NAMES[country]).join(', ')}. Ask for the day split across all of these if the main application country is still unclear.`
      );
    }
  }

  const numericParts = parts.map(parseStayDays);
  const allPartsAreNumbers =
    numericParts.length > 0 && numericParts.every((part) => part !== null);
  const lastAssistantCountries = detectKnowledgeCountriesInOrder(lastAssistant.content);
  const asksForDaySplit = includesAny(lastAssistant.content.toLowerCase(), [
    '停留',
    '各',
    '几天',
    '多少天',
    'how many days',
    'day split',
  ]);

  if (allPartsAreNumbers && asksForDaySplit && lastAssistantCountries.length > 0) {
    if (lastAssistantCountries.length === numericParts.length) {
      const dayPairs = lastAssistantCountries.map((country, index) => ({
        country,
        days: numericParts[index] ?? 0,
      }));
      lines.push('Interpret the numeric day split in the same country order as the previous assistant question:');
      dayPairs.forEach((pair) => {
        lines.push(`- ${COUNTRY_DISPLAY_NAMES[pair.country]}: ${pair.days} days`);
      });

      const maxDays = Math.max(...dayPairs.map((pair) => pair.days));
      const longest = dayPairs.filter((pair) => pair.days === maxDays);
      if (longest.length === 1 && longest[0]) {
        lines.push(
          `- The longest stay is ${COUNTRY_DISPLAY_NAMES[longest[0].country]}, so that is normally the Schengen application country unless the user clarifies a different main purpose.`
        );
      } else {
        lines.push(
          '- The stay lengths are tied; ask for first entry country or main purpose to choose the Schengen application country.'
        );
      }
    } else {
      lines.push(
        `The user provided ${numericParts.length} numeric value(s), but the previous day-split question mentioned ${lastAssistantCountries.length} country/countries: ${lastAssistantCountries.map((country) => COUNTRY_DISPLAY_NAMES[country]).join(', ')}. Treat this as an incomplete answer to the previous question and ask only for the missing mapping; do not restart the visa intake.`
      );
    }
  }

  return lines.length > 1 ? lines.join('\n') : null;
}

export function resolveKnowledgeVisaType(
  country: SupportedKnowledgeCountry | null,
  message: string,
  applicationVisaType?: string | null,
  recentUserContext?: string
): string | null {
  const normalized = `${message}\n${recentUserContext ?? ''}`.toLowerCase();
  const mentionsVisitorPurpose = includesAny(normalized, [
    '旅游',
    '旅行',
    '观光',
    '探亲',
    '访友',
    '商务',
    '会议',
    'visitor',
    'visit',
    'tourist',
    'tourism',
    'business',
    'holiday',
    'vacation',
    'short stay',
    'short-stay',
    '短期',
  ]);

  if (!country && includesAny(normalized, ['申根', 'schengen'])) {
    return 'EU_SCHENGEN_C_SHORT_STAY';
  }

  if (countrySupportsVisaType(country, applicationVisaType)) {
    return applicationVisaType ?? null;
  }

  if (
    includesAny(normalized, [
      '工作',
      '读书',
      '学习',
      '留学',
      '学生签证',
      '长期',
      '长期居留',
      '长期住',
      '定居',
      '移民',
      '永居',
      '转机',
      '过境',
      'work',
      'study',
      'student',
      'employment',
      'long-term',
      'long term',
      'long stay',
      'residence',
      'transit',
    ])
  ) {
    return null;
  }

  if (
    country &&
    (mentionsVisitorPurpose ||
      (country === 'us' && includesAny(normalized, ['b1', 'b-1', 'b2', 'b-2', 'ds-160', 'ds160'])) ||
      (country === 'vietnam' && includesAny(normalized, ['evisa', 'e-visa', '电子签', '电子签证'])) ||
      (isSchengenKnowledgeCountry(country) && includesAny(normalized, ['申根', 'schengen'])))
  ) {
    return getDefaultVisitorVisaType(country);
  }

  return getDefaultVisitorVisaType(country);
}

/**
 * Payload the client sends on the "visa_chat_message" event.
 */
interface VisaChatRequest {
  user_id: string;
  session_id: string;
  message: string;
  locale?: string;
  service_id?: string;
  history?: Array<{
    role: 'user' | 'assistant';
    content: string;
  }>;
}

function normalizeClientHistory(
  history: VisaChatRequest['history'],
  latestMessage: string
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const normalized = (history ?? [])
    .filter(
      (msg): msg is { role: 'user' | 'assistant'; content: string } =>
        (msg.role === 'user' || msg.role === 'assistant') &&
        typeof msg.content === 'string' &&
        msg.content.trim().length > 0
    )
    .map((msg) => ({
      role: msg.role,
      content: msg.content.trim(),
    }))
    .slice(-30);

  const latest = normalized[normalized.length - 1];
  if (latest?.role === 'user' && latest.content === latestMessage) {
    return normalized;
  }

  return [...normalized, { role: 'user', content: latestMessage }];
}

const SMALL_TALK_PATTERN =
  /^(?:hi|hello|hey|yo|good (?:morning|afternoon|evening)|thanks?|thank you|ok(?:ay)?|你好|您好|嗨|哈喽|在吗|在不在|早上好|下午好|晚上好|谢谢|多谢|好的|好|嗯|收到)[\s!！.。,，~～?？]*$/iu;

/**
 * A greeting or acknowledgement with no visa question in it. These turns need
 * no knowledge search, which keeps the first reply fast.
 */
export function isSmallTalkMessage(message: string): boolean {
  return SMALL_TALK_PATTERN.test(message.trim());
}

export function inferVisaKnowledgeIntent(
  message: string,
  missingSlots: string[] = []
): VisaKnowledgeIntent {
  const normalized = message.toLowerCase();
  if (
    includesAny(normalized, [
      '开始申请',
      '准备好了',
      '帮我申请',
      '帮我填',
      '填表',
      '申请表链接',
      '表格链接',
      '申请页面',
      '下一步',
      '继续申请',
      '前往申请',
      '直达表单',
      '表单链接',
      'start application',
      'ready to apply',
      'apply now',
      'continue application',
      'fill form',
      'form link',
      'form intake',
    ])
  ) {
    return 'form_intake';
  }
  if (
    includesAny(normalized, [
      '费用',
      '多少钱',
      '申请费',
      '处理时间',
      '一般多久',
      '多久能',
      '来得及',
      '有效期',
      '停留多久',
      '签证进度',
      '查询进度',
      '状态',
      '撤回',
      '退款',
      'fee',
      'cost',
      'processing time',
      'validity',
      'status',
      'withdraw',
      'refund',
    ])
  ) {
    return 'fees_timing';
  }
  if (
    includesAny(normalized, [
      '需要签证吗',
      '要签证吗',
      '能不能',
      '是否可以',
      '可以吗',
      '可以在',
      '可以申请',
      '可不可以',
      '会不会影响',
      '会不会很难',
      '难不难',
      '更容易',
      '容易过',
      '保证',
      '通过率',
      '申请地',
      '拒签',
      '假的',
      '造假',
      '伪造',
      '编一份',
      '影响签证',
      '出入境记录',
      '可以改',
      '可以线上',
      '远程工作',
      'eligible',
      'eligibility',
      'qualify',
      'can i apply',
      'do i need a visa',
    ])
  ) {
    return 'eligibility';
  }
  if (includesAny(normalized, ['官方', '来源', '链接', 'source', 'official'])) {
    return 'source_check';
  }
  if (
    includesAny(normalized, [
      '材料',
      '文件',
      '银行流水',
      '资金证明',
      '在职证明',
      '收入证明',
      '证明收入',
      '工作签证',
      '雇主',
      '邀请函',
      '面签',
      '免面签',
      '录指纹',
      '指纹',
      '生物信息',
      '照片',
      '护照有效期',
      '护照还有',
      '旅行保险',
      '保险',
      '翻译',
      '公证',
      '认证',
      '小孩',
      '儿童',
      '未成年人',
      '过境签',
      '过境',
      '转机',
      '申请表怎么填',
      '申请表',
      '旅行计划',
      '准备什么',
      '线上提交',
      '在线提交',
      'documents',
      'requirements',
      'bank statement',
      'proof of funds',
      'employment letter',
      'invitation letter',
      'interview',
      'biometrics',
      'fingerprint',
      'photo',
      'passport validity',
      'insurance',
      'translate',
      'notar',
      'minor',
      'child',
      'transit',
      '需要什么',
    ])
  ) {
    return 'requirements';
  }
  if (missingSlots.length === 0 && includesAny(normalized, ['申请', 'apply'])) {
    return 'form_intake';
  }
  return 'route_recommendation';
}

const APPLICATION_COUNTRY_PARAM_OVERRIDES: Partial<Record<SupportedKnowledgeCountry, string>> = {
  us: 'united_states',
  uk: 'united_kingdom',
};

const APPLICATION_VISA_TYPE_PARAM_OVERRIDES: Record<string, string> = {
  b1_b2: 'DS160',
  standard_visitor: 'UK_STANDARD_VISITOR',
  schengen_short_stay_tourism: 'EU_SCHENGEN_C_SHORT_STAY',
  tourist_b211a: 'B211A',
  hk_visit_visa: 'HK_VISIT_VISA',
  mo_visit_visa: 'MO_VISIT_VISA',
  unified_evisa: 'RU_E_VISA',
};

const ARRIVAL_CARD_FORM_ROUTES: Partial<Record<SupportedKnowledgeCountry, string>> = {
  malaysia: '/client/application?country=malaysia&visaType=MY_MDAC_ARRIVAL_CARD',
  philippines: '/client/application?country=philippines&visaType=PH_ETRAVEL_ARRIVAL_CARD',
  singapore: '/client/application?country=singapore&visaType=SG_ARRIVAL_CARD',
  thailand: '/client/application?country=thailand&visaType=TH_TDAC_ARRIVAL_CARD',
  south_korea: '/client/arrival-cards/south-korea',
};

const PRODUCT_DISPLAY_NAMES_ZH: Record<string, string> = {
  SG_ARRIVAL_CARD: '新加坡电子入境卡',
  SG_VISITOR_VISA: '新加坡入境签证',
  MY_MDAC_ARRIVAL_CARD: '马来西亚电子入境卡',
  MY_TOURIST_E_VISA: '马来西亚旅游电子签证',
  TH_TDAC_ARRIVAL_CARD: '泰国电子入境卡',
  TH_TOURIST_E_VISA: '泰国旅游电子签证',
  PH_ETRAVEL_ARRIVAL_CARD: '菲律宾电子入境申报',
  PH_TEMPORARY_VISITOR_VISA: '菲律宾临时访客签证',
  VN_PREARRIVAL_DECLARATION: '越南入境前申报',
  KR_E_ARRIVAL_CARD: '韩国电子入境卡',
  evisa_tourism: '旅游电子签证',
  schengen_short_stay_tourism: '申根短期旅游签证',
};

function localizedCountryName(
  country: SupportedKnowledgeCountry,
  locale: ResponseLocale
): string {
  if (locale === 'en') return COUNTRY_DISPLAY_NAMES[country];
  if (country === 'india') return '印度';
  return (
    VISA_DESTINATION_REGISTRY[country].aliases.find((alias) =>
      /[\u3400-\u9fff]/u.test(alias)
    ) ?? COUNTRY_DISPLAY_NAMES[country]
  );
}

function localizedProductName(visaType: string | null, locale: ResponseLocale): string {
  if (!visaType) return locale === 'zh' ? '旅行申请' : 'travel application';
  if (locale === 'en') return visaType;
  return PRODUCT_DISPLAY_NAMES_ZH[visaType] ?? '访客或旅游申请';
}

export function buildApplicationFormUrl(
  country: SupportedKnowledgeCountry,
  visaType: string | null
): string {
  const params = new URLSearchParams({
    country: APPLICATION_COUNTRY_PARAM_OVERRIDES[country] ?? country,
  });

  if (visaType) {
    params.set('visaType', APPLICATION_VISA_TYPE_PARAM_OVERRIDES[visaType] ?? visaType);
  }

  return `/client/application?${params.toString()}`;
}

function buildApplicationRedirectBlock(
  country: SupportedKnowledgeCountry | null,
  visaType: string | null,
  locale: ResponseLocale
): ApplicationBlockPayload | null {
  if (!country) return null;

  const displayCountry = localizedCountryName(country, locale);
  const productName = localizedProductName(visaType, locale);
  return {
    blockType: 'application_redirect',
    title:
      locale === 'zh'
        ? `填写${productName}`
        : `Open ${displayCountry} application form`,
    description:
      locale === 'zh'
        ? `前往 VIZA 的${displayCountry}专用表单继续填写。聊天顾问会保留当前行程信息，不会在聊天中重复收集详细表单字段。`
        : 'Continue on the dedicated form page. VIZA chat will keep guidance here and will not collect form fields in chat.',
    saveTarget: 'application_redirect',
    fields: [],
    redirectUrl: buildApplicationFormUrl(country, visaType),
    ctaLabel: locale === 'zh' ? '开始填写' : 'Open form',
    country,
    visaType,
  };
}

function getSchengenMainCountry(
  state: VisaConversationState
): SupportedKnowledgeCountry | null {
  if (isSchengenKnowledgeCountry(state.mainDestination)) {
    return state.mainDestination;
  }

  const schengenEntries = Object.entries(state.schengenDaySplit).filter(([country]) =>
    isSchengenKnowledgeCountry(country as SupportedKnowledgeCountry)
  ) as Array<[SupportedKnowledgeCountry, number]>;
  if (schengenEntries.length > 0) {
    const maxDays = Math.max(...schengenEntries.map(([, days]) => days));
    const longest = schengenEntries.filter(([, days]) => days === maxDays);
    if (longest.length === 1) return longest[0][0];
  }

  return (
    state.destinationCountries.find((country) => isSchengenKnowledgeCountry(country)) ??
    null
  );
}

export function buildApplicationRedirectBlocks(
  state: VisaConversationState,
  primaryCountry: SupportedKnowledgeCountry | null,
  primaryVisaType: string | null,
  locale: ResponseLocale = 'en'
): ApplicationBlockPayload[] {
  const countries: SupportedKnowledgeCountry[] = [];
  if (primaryCountry) countries.push(primaryCountry);

  const schengenMainCountry = getSchengenMainCountry(state);
  if (schengenMainCountry) countries.push(schengenMainCountry);

  for (const country of state.destinationCountries) {
    if (!isSchengenKnowledgeCountry(country)) countries.push(country);
  }

  const uniqueCountries = Array.from(new Set(countries));
  return uniqueCountries
    .filter(isVisaServiceSupportedCountry)
    .map((country) => {
      const visaType =
        country === primaryCountry
          ? primaryVisaType
          : getDefaultVisitorVisaType(country);
      return buildApplicationRedirectBlock(country, visaType, locale);
    })
    .filter((block): block is ApplicationBlockPayload => Boolean(block));
}

function buildUnsupportedServicePromptNote(
  unsupportedCountries: SupportedKnowledgeCountry[]
): string | null {
  const uniqueUnsupported = uniqueCountries(unsupportedCountries);
  if (uniqueUnsupported.length === 0) return null;

  return [
    `The user mentioned destination(s) that are recognized but not currently open for VIZA application service: ${uniqueUnsupported
      .map((country) => COUNTRY_DISPLAY_NAMES[country])
      .join(', ')}.`,
    'Do not answer with detailed RAG requirements or provide application form links for those unsupported destinations.',
    'Tell the user clearly that VIZA has not opened service for that country/region yet. If the message also includes supported destinations, help only with the supported destinations and separate the unsupported ones.',
  ].join('\n');
}

function buildProductRecommendationBlock(
  recommendation: VisaProductRecommendation,
  locale: ResponseLocale
): ApplicationBlockPayload {
  const productName =
    locale === 'zh' ? recommendation.displayNameZh : recommendation.displayNameEn;
  const isOfficial = recommendation.provider === 'official';
  return {
    blockType: 'application_redirect',
    title:
      locale === 'zh'
        ? `${isOfficial ? '前往官方页面办理' : '填写'}${productName}`
        : `${isOfficial ? 'Continue to' : 'Open'} ${productName}`,
    description:
      locale === 'zh'
        ? isOfficial
          ? 'VIZA 暂未提供该手续的内部表单，请在政府官方网站继续办理。'
          : '前往 VIZA 专用表单继续填写；聊天顾问不会在对话中收集详细申请字段。'
        : isOfficial
          ? 'VIZA does not currently provide an internal form for this step. Continue on the official government website.'
          : 'Continue in the dedicated VIZA form. The chat adviser will not collect detailed application fields here.',
    saveTarget: 'application_redirect',
    fields: [],
    redirectUrl: recommendation.url,
    ctaLabel:
      locale === 'zh'
        ? isOfficial
          ? '打开官方页面'
          : '开始填写'
        : isOfficial
          ? 'Open official website'
          : 'Open form',
    country: recommendation.country,
    visaType: recommendation.productCode,
    productCode: recommendation.productCode,
    productKind: recommendation.kind,
    provider: recommendation.provider,
    requirement: recommendation.requirement,
    supportLevel: recommendation.supportLevel,
  };
}

export function buildRuleProductRecommendationBlocks(
  rule: VisaEntryRule | null,
  locale: ResponseLocale = 'en'
): ApplicationBlockPayload[] {
  if (
    !rule ||
    rule.reviewStatus !== 'reviewed' ||
    rule.outcome === 'conditional' ||
    rule.outcome === 'unknown' ||
    rule.outcome === 'not_applicable'
  ) {
    return [];
  }

  return rule.productRecommendations
    .filter((recommendation) => recommendation.requirement === 'required')
    .filter(
      (recommendation) =>
        !(rule.outcome === 'visa_exempt' && recommendation.kind === 'visa')
    )
    .map((recommendation) => buildProductRecommendationBlock(recommendation, locale));
}

function asksAboutVizaServiceCoverage(message: string): boolean {
  return /(VIZA|网站|平台|你们).{0,12}(支持|能办|可以办|已开通|有哪些国家|哪些国家)|(支持|能办|已开通).{0,12}(国家|地区|产品)/iu.test(
    message
  );
}

export function buildVizaServiceCapabilityPrompt(
  message: string,
  country: SupportedKnowledgeCountry | null,
  locale: ResponseLocale
): string | null {
  const lines = [
    'VIZA platform capability knowledge (this is product availability, not an immigration-policy claim):',
  ];

  if (country && isVisaServiceSupportedCountry(country)) {
    const config = VISA_DESTINATION_REGISTRY[country];
    lines.push(
      `${localizedCountryName(country, locale)} is currently supported by VIZA. Available product workflows: ${config.supportedVisaTypes
        .map((visaType) => localizedProductName(visaType, locale))
        .join(', ')}.`
    );
    if (ARRIVAL_CARD_FORM_ROUTES[country]) {
      lines.push(
        'A dedicated VIZA arrival-declaration form is available. Its clickable application card is handled separately; do not write its route, URL, or internal product code in the assistant response.'
      );
    }
  }

  if (asksAboutVizaServiceCoverage(message)) {
    lines.push(
      `Currently open VIZA destinations/regions: ${Array.from(VISA_SERVICE_COUNTRIES)
        .map((supportedCountry) => localizedCountryName(supportedCountry, locale))
        .join(', ')}.`
    );
    lines.push(
      'Explain that product support and visa eligibility are different: availability comes from this catalogue, while eligibility must still use the deterministic passport/destination rule.'
    );
  }

  return lines.length > 1 ? lines.join('\n') : null;
}

function shouldOfferApplicationRedirect(
  intent: VisaKnowledgeIntent,
  rule: VisaEntryRule | null
): boolean {
  return Boolean(
    rule &&
      rule.reviewStatus === 'reviewed' &&
      !['conditional', 'unknown', 'not_applicable'].includes(rule.outcome) &&
      ['form_intake', 'route_recommendation', 'eligibility', 'requirements'].includes(intent)
  );
}

export function buildApplicationRedirectPromptNote(
  blocks: ApplicationBlockPayload[],
  state: VisaConversationState,
  locale: ResponseLocale
): string | null {
  if (blocks.length === 0) return null;

  const blockLines = blocks
    .map((block) => {
      const country = block.country as SupportedKnowledgeCountry;
      return locale === 'zh'
        ? `${localizedCountryName(country, locale)}：已提供“${block.title}”申请卡片。`
        : `${localizedCountryName(country, locale)}: the “${block.title}” application card is already available.`;
    })
    .join('\n');
  const nonSchengenDestinations = state.destinationCountries.filter(
    (country) => !isSchengenKnowledgeCountry(country)
  );
  const nonSchengenNote =
    nonSchengenDestinations.length > 0
      ? `The itinerary also includes non-Schengen destination(s): ${nonSchengenDestinations
          .map((country) => COUNTRY_DISPLAY_NAMES[country])
          .join(', ')}. Remind the user these require separate visa/application routes from the Schengen visa.`
      : null;

  return [
    locale === 'zh'
      ? '本轮已经向用户发送了中文申请入口卡片。'
      : 'Application form redirect button(s) have already been sent in this turn.',
    locale === 'zh'
      ? '正文只需说明“请使用下方申请卡片继续填写”。不得输出 VIZA 内部路径、URL、产品代码、表单链接字样或可复制的申请地址。'
      : 'Tell the user to use the application card below. Do not repeat any VIZA URL, route, internal product code, generic link label, or copyable application address in the assistant text.',
    blockLines,
    nonSchengenNote,
    'Provide a rough overview of requirements and timing from retrieved knowledge. Do not ask the user to fill an inline chat form.',
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}

/**
 * Prompt note for a turn that sent no application card. Without it the model
 * tends to point at "the card below" whenever a destination is supported.
 */
export function buildNoApplicationCardPromptNote(locale: ResponseLocale): string {
  return locale === 'zh'
    ? '本轮没有向用户发送任何申请卡片或按钮。不要说“下方/页面上的申请卡片”“点击按钮”或“继续在申请表页面填写”。如果用户想开始申请，只需用一句话说明还差哪项信息，补齐后就会出现申请入口。'
    : 'No application card or button was sent in this turn. Do not mention a card, button, or application form page shown below or here. If the user wants to apply, say in one sentence which detail is still needed before the application entry can appear.';
}

function emitApplicationBlock(
  socket: Socket,
  toolInput: ApplicationBlockPayload
): void {
  socket.emit('application_block', {
    type: 'application_block',
    payload: toolInput,
    timestamp: Date.now(),
  });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the chat session exists and belongs to this user. */
async function userOwnsChatSession(userId: string, sessionId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(sessionId)) return false;
  const rows = await db
    .select({ applicantId: visaChatSessions.applicantId })
    .from(visaChatSessions)
    .where(eq(visaChatSessions.id, sessionId))
    .limit(1);
  return rows[0]?.applicantId === userId;
}

function forbiddenChatError(locale: ResponseLocale) {
  return {
    type: 'error',
    message:
      locale === 'zh'
        ? '无法打开这段对话，请刷新页面后重试。'
        : 'This conversation could not be opened. Please refresh the page and try again.',
    code: 'FORBIDDEN',
    timestamp: Date.now(),
  };
}

/**
 * While the portal that sends chat tickets is not deployed everywhere, sockets
 * without a ticket are still let in and keep the old behaviour (the payload's
 * user_id). Set VISA_CHAT_REQUIRE_TICKET=true once every portal sends tickets.
 */
export function visaChatTicketRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VISA_CHAT_REQUIRE_TICKET?.trim().toLowerCase() === 'true';
}

/**
 * Register all event handlers for the /visa Socket.IO namespace.
 */
export function registerVisaNamespace(nsp: Namespace): void {
  // Every socket must present a portal-signed ticket; the user id it carries is
  // the only identity this namespace trusts (never the payload's user_id).
  nsp.use((socket, next) => {
    const auth: unknown = socket.handshake.auth;
    const ticket = auth && typeof auth === 'object' && 'ticket' in auth ? auth.ticket : undefined;
    if (ticket === undefined && !visaChatTicketRequired()) {
      logger.warn('Accepted /visa connection without a chat ticket (legacy portal)', undefined, { socketId: socket.id });
      socket.data.userId = null;
      next();
      return;
    }
    const userId = verifyVisaChatTicket(ticket, process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
    if (!userId) {
      logger.warn('Rejected /visa connection without a valid chat ticket', undefined, { socketId: socket.id });
      next(new Error('UNAUTHORIZED'));
      return;
    }
    socket.data.userId = userId;
    next();
  });

  nsp.on('connection', (socket: Socket) => {
    let chatRequestInFlight = false;
    // null: a legacy portal without a ticket (see visaChatTicketRequired).
    const ticketUserId: string | null = socket.data.userId;
    const ownedSessionIds = new Set<string>();

    logger.info('Client connected to /visa', {
      socketId: socket.id,
      transport: socket.conn.transport.name,
    });

    // ---- join_room (for proactive messages) --------------------------------
    // Only the socket's own user room: other rooms carry other users' messages.
    socket.on('join_room', (room: string) => {
      const allowed = ticketUserId ? room === `user:${ticketUserId}` : room.startsWith('user:');
      if (!allowed) {
        logger.warn('Refused join_room for another room', undefined, { socketId: socket.id });
        return;
      }
      socket.join(room);
      logger.debug(`Socket ${socket.id} joined its user room`);
    });

    // ---- visa_chat_message --------------------------------------------------
    socket.on('visa_chat_message', async (request: VisaChatRequest) => {
      const { session_id, message } = request;
      const responseLocale = normalizeResponseLocale(request.locale);
      const user_id = ticketUserId ?? request.user_id;

      if (
        typeof user_id !== 'string' ||
        request.user_id !== user_id ||
        typeof session_id !== 'string'
      ) {
        socket.emit('error', forbiddenChatError(responseLocale));
        return;
      }

      if (chatRequestInFlight) {
        socket.emit('error', {
          type: 'error',
          message:
            responseLocale === 'zh'
              ? '上一条消息仍在处理中，请稍候。'
              : 'Your previous message is still being processed. Please wait.',
          code: 'CHAT_IN_PROGRESS',
          timestamp: Date.now(),
        });
        return;
      }

      chatRequestInFlight = true;
      const requestController = new AbortController();
      const abortOnDisconnect = () => requestController.abort();
      socket.once('disconnect', abortOnDisconnect);
      let releaseCapacity: (() => void) | null = null;

      logger.info('Received visa_chat_message', {
        userId: user_id,
        sessionId: session_id,
        messageLength: message.length,
        locale: request.locale,
      });

      const startTime = Date.now();

      try {
        if (!ownedSessionIds.has(session_id)) {
          if (!(await userOwnsChatSession(user_id, session_id))) {
            logger.warn('Refused chat for a session the user does not own', undefined, { sessionId: session_id });
            socket.emit('error', forbiddenChatError(responseLocale));
            return;
          }
          ownedSessionIds.add(session_id);
        }

        releaseCapacity = await getChatConcurrencyGate().acquire(requestController.signal);

        // 1. Application context is independent from message persistence and
        // the request-scoped chat snapshot, so overlap all of those reads.
        const applicationContextPromise = buildApplicationContext(user_id);
        const clientHistory = normalizeClientHistory(request.history, message);
        let historySource: 'client' | 'database' | 'current_message' =
          clientHistory.length > 1 ? 'client' : 'current_message';
        let chatHistory: { role: 'user' | 'assistant'; content: string }[] =
          clientHistory.length > 0 ? clientHistory : [{ role: 'user', content: message }];
        let conversationStateSnapshot: VisaConversationStateSnapshot | undefined;

        const applyBootstrap = (bootstrap: ChatTurnBootstrap): void => {
          const history = bootstrap.messageRows;
          conversationStateSnapshot = bootstrap.conversationStateSnapshot ?? undefined;

          if (history.length === 0) return;

          // Only include user/assistant messages (skip 'block' role for OpenAI API)
          const databaseHistory = history
            .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg) => ({
              role: msg.role as 'user' | 'assistant',
              content: msg.content,
            }))
            .reverse();

          if (databaseHistory.length >= clientHistory.length) {
            chatHistory = databaseHistory;
            historySource = 'database';
          }
        };

        const executeBootstrapQuery = async (
          query: Parameters<typeof db.execute>[0],
        ): Promise<ChatTurnBootstrapRow[]> => {
          const result = await db.execute(query);
          return (result.rows ?? result) as unknown as ChatTurnBootstrapRow[];
        };

        const loadLegacyBootstrap = (): Promise<ChatTurnBootstrap> =>
          loadChatTurnBootstrap(CHAT_HISTORY_LIMIT, () =>
            executeBootstrapQuery(
              buildChatTurnBootstrapQuery(session_id, CHAT_HISTORY_LIMIT),
            ),
          );

        // 2. The normal path persists the user message and loads history plus
        // session memory in one statement. Keep the old sequence as a
        // non-fatal availability fallback.
        try {
          const bootstrap = await persistUserMessageAndLoadChatTurnBootstrap(
            session_id,
            message,
            CHAT_HISTORY_LIMIT,
            executeBootstrapQuery,
          );
          if (bootstrap) {
            applyBootstrap(bootstrap);
          } else {
            try {
              await saveVisibleVisaChatMessage(session_id, 'user', message);
            } catch (dbErr) {
              logger.warn(
                'Failed to save empty user message (DB may be unavailable)',
                dbErr as Error,
                { sessionId: session_id },
              );
            }
            applyBootstrap(await loadLegacyBootstrap());
          }
        } catch (dbErr) {
          logger.warn(
            'Failed combined user-message persistence and chat bootstrap; using legacy path',
            dbErr as Error,
            { sessionId: session_id },
          );
          try {
            await saveVisibleVisaChatMessage(session_id, 'user', message);
          } catch (saveErr) {
            logger.warn(
              'Failed to save user message (DB may be unavailable)',
              saveErr as Error,
              { sessionId: session_id },
            );
          }
          try {
            applyBootstrap(await loadLegacyBootstrap());
          } catch (historyErr) {
            logger.warn(
              'Failed to load chat history (using current message only)',
              historyErr as Error,
              { sessionId: session_id },
            );
          }
        }

        // 3. Build structured state, dynamic system prompt, and RAG context.
        const persistedStatePromise = loadVisaConversationState(
          session_id,
          conversationStateSnapshot,
        ).catch((stateErr: unknown) => {
          logger.warn('Failed to load visa conversation state', stateErr as Error, {
            sessionId: session_id,
          });
          return null;
        });
        const [appContext, persistedState] = await Promise.all([
          applicationContextPromise,
          persistedStatePromise,
        ]);
        let priorConversationState: VisaConversationState | null = persistedState?.state ?? null;
        let memoryRevision = persistedState?.revision ?? 0;
        const profilePassportCountry =
          appContext.profile?.nationality ??
          appContext.profile?.passport_issuing_country ??
          null;
        if (
          priorConversationState &&
          !priorConversationState.passportCountryIso3 &&
          profilePassportCountry
        ) {
          priorConversationState = normalizeVisaConversationState({
            ...priorConversationState,
            nationality:
              priorConversationState.nationality ??
              appContext.profile?.nationality ??
              profilePassportCountry,
            passportCountryIso3: normalizePassportCountryIso3(profilePassportCountry),
            passportType: priorConversationState.passportType,
            fieldSources: {
              ...priorConversationState.fieldSources,
              nationality: 'profile',
              passportCountryIso3: 'profile',
            },
          });
        }
        const conversationState = updateVisaConversationState(
          priorConversationState,
          chatHistory,
          message
        );
        try {
          const statePersistence = await persistVisaConversationStateIfChanged(
            session_id,
            conversationState,
            persistedState,
          );
          memoryRevision = statePersistence.revision;
          socket.emit('visa_memory_updated', {
            sessionId: session_id,
            revision: memoryRevision,
            state: conversationState,
            persisted: statePersistence.wrote,
          });
        } catch (stateErr) {
          if (
            stateErr instanceof Error &&
            stateErr.message === 'VISA_MEMORY_REVISION_CONFLICT'
          ) {
            try {
              const current = await loadVisaConversationState(session_id);
              const rebased = updateVisaConversationState(
                current.state,
                chatHistory,
                message
              );
              const retryPersistence = await persistVisaConversationStateIfChanged(
                session_id,
                rebased,
                current,
              );
              memoryRevision = retryPersistence.revision;
              Object.assign(conversationState, rebased);
              socket.emit('visa_memory_updated', {
                sessionId: session_id,
                revision: memoryRevision,
                state: rebased,
                persisted: retryPersistence.wrote,
              });
            } catch (retryError) {
              logger.warn('Failed to rebase visa conversation memory', retryError as Error, {
                sessionId: session_id,
              });
            }
          } else {
            logger.warn('Failed to save visa conversation state', stateErr as Error, {
              sessionId: session_id,
            });
          }
        }

        const recentUserContext = buildRecentUserContext(chatHistory);
        const rawStateCountry =
          conversationState.mainDestination ??
          (conversationState.destinationCountries.length === 1
            ? conversationState.destinationCountries[0]
            : null);
        const stateCountry = isVisaServiceSupportedCountry(rawStateCountry)
          ? rawStateCountry
          : null;
        const knowledgeCountry =
          stateCountry ??
          // "Singapore passport" names the passport, not where they are going.
          resolveKnowledgeCountry(
            stripPassportCountryMentions(message),
            appContext.application?.country,
            recentUserContext ? stripPassportCountryMentions(recentUserContext) : recentUserContext
          );
        const entryRule = await resolveVisaEntryRule({
          destinationCountry: knowledgeCountry,
          passportCountryIso3: conversationState.passportCountryIso3,
          passportType: conversationState.passportType,
          tripPurpose: conversationState.tripPurpose,
          stayLengthDays: conversationState.stayLengthDays,
        });
        const reviewedRuleProduct = entryRule?.productRecommendations.find(
          (recommendation) => recommendation.requirement === 'required'
        )?.productCode;
        const knowledgeVisaType = entryRule
          ? reviewedRuleProduct ?? entryRule.visaType
          : resolveKnowledgeVisaType(
              knowledgeCountry,
              message,
              conversationState.recommendedVisaType ?? appContext.application?.visa_type,
              recentUserContext
            );
        const knowledgeIntent = inferVisaKnowledgeIntent(
          message,
          conversationState.missingSlots
        );
        const compactAnswerInterpretation = buildCompactAnswerInterpretation(
          chatHistory,
          message
        );
        const unsupportedServiceCountries = uniqueCountries([
          ...detectUnsupportedServiceCountries(stripPassportCountryMentions(message)),
          ...(rawStateCountry && !isVisaServiceSupportedCountry(rawStateCountry)
            ? [rawStateCountry]
            : []),
        ]);
        const isSmallTalk = !knowledgeCountry && isSmallTalkMessage(message);
        const shouldSkipKnowledgeRetrieval =
          (unsupportedServiceCountries.length > 0 && !knowledgeCountry) || isSmallTalk;
        const knowledgeResult = shouldSkipKnowledgeRetrieval
          ? {
              chunks: [],
              usedEmbedding: false,
              fallbackReason: isSmallTalk ? "small_talk" : "unsupported_service_country",
            }
          : await retrieveVisaKnowledge({
              query: recentUserContext ? `${recentUserContext}\n${message}` : message,
              country: knowledgeCountry,
              visaType: knowledgeVisaType,
              intent: knowledgeIntent,
              signal: requestController.signal,
            });
        const knowledgeContext = formatKnowledgeContext(knowledgeResult.chunks);
        const entryRulePrompt =
          entryRule ||
          knowledgeIntent === 'eligibility' ||
          knowledgeIntent === 'route_recommendation' ||
          knowledgeIntent === 'form_intake'
            ? buildVisaEntryRulePrompt(entryRule, responseLocale)
            : '';
        const statePrompt = buildVisaConversationStatePrompt(conversationState);
        const stateSummary = summarizeVisaConversationState(conversationState);
        const applicationRedirects = shouldOfferApplicationRedirect(
          knowledgeIntent,
          entryRule
        )
          ? buildRuleProductRecommendationBlocks(entryRule, responseLocale)
          : [];
        applicationRedirects.forEach((applicationRedirect) => {
          emitApplicationBlock(socket, applicationRedirect);
        });
        const blockPersistence = await persistApplicationBlocksWithFallback(
          session_id,
          applicationRedirects,
          (rows) => db.insert(visaChatMessages).values(rows),
        );
        if (blockPersistence.mode === 'fallback') {
          logger.warn(
            'Failed to persist application redirect block batch; using legacy writes',
            undefined,
            {
              sessionId: session_id,
              blockCount: applicationRedirects.length,
              errorName: blockPersistence.batchErrorName,
            },
          );

          for (const failure of blockPersistence.failedBlocks) {
            const applicationRedirect = applicationRedirects[failure.index];
            logger.warn(
              'Failed to save application redirect block',
              undefined,
              {
                sessionId: session_id,
                blockType: applicationRedirect?.blockType,
                country: applicationRedirect?.country,
                errorName: failure.errorName,
              },
            );
          }
        }
        const applicationRedirectNote =
          applicationRedirects.length > 0
            ? buildApplicationRedirectPromptNote(
                applicationRedirects,
                conversationState,
                responseLocale
              )
            : buildNoApplicationCardPromptNote(responseLocale);
        const unsupportedServiceNote = buildUnsupportedServicePromptNote(
          unsupportedServiceCountries
        );
        const serviceCapabilityNote = buildVizaServiceCapabilityPrompt(
          message,
          knowledgeCountry,
          responseLocale
        );
        // Cards and quick replies follow the interface; the answer follows
        // the language the user wrote in.
        const replyLocale = resolveReplyLocale(responseLocale, message);
        const dynamicSystemPrompt = buildSystemPrompt(
          appContext,
          knowledgeContext,
          [
            compactAnswerInterpretation,
            entryRulePrompt,
            applicationRedirectNote,
            unsupportedServiceNote,
            serviceCapabilityNote,
          ]
            .filter((note): note is string => Boolean(note))
            .join('\n\n') || undefined,
          statePrompt,
          replyLocale
        );

        socket.emit('app_log', {
          type: 'rag_retrieval',
          category: 'rag',
          name: 'visa_knowledge',
          result: {
            chunkCount: knowledgeResult.chunks.length,
            country: knowledgeCountry,
            visaType: knowledgeVisaType,
            intent: knowledgeIntent,
            historySource,
            historyLength: chatHistory.length,
            responseLocale,
            replyLocale,
            resolvedStateSummary: stateSummary,
            stateConfidence: conversationState.confidence,
            usedEmbedding: knowledgeResult.usedEmbedding,
            fallbackReason: knowledgeResult.fallbackReason,
            entryRuleOutcome: entryRule?.outcome ?? 'unknown',
            entryRuleKey: entryRule?.ruleKey ?? null,
            compactAnswerInterpreted: Boolean(compactAnswerInterpretation),
            unsupportedServiceCountries: unsupportedServiceCountries.map(
              (country) => COUNTRY_DISPLAY_NAMES[country]
            ),
            applicationRedirects: applicationRedirects.map((block) => ({
              country: block.country,
              visaType: block.visaType,
              redirectUrl: block.redirectUrl,
            })),
            topSources: knowledgeResult.chunks.slice(0, 3).map((chunk) => ({
              title: chunk.title,
              country: chunk.country,
              visaType: chunk.visaType,
              documentType: chunk.documentType,
              similarity: chunk.similarity,
            })),
          },
          timestamp: Date.now(),
        });

        // 4. Stream the model response with the dynamic prompt
        let fullResponse = '';
        let firstTokenMs: number | null = null;

        await streamChat(
          chatHistory,
          {
            onToken: (text) => {
              firstTokenMs ??= Date.now() - startTime;
              socket.emit('token', {
                type: 'token',
                payload: text,
                timestamp: Date.now(),
              });
            },
            onComplete: async (response, toolsUsed) => {
              fullResponse = response;
              const diagnostic: ChatTurnCompletionDiagnostic = {
                sessionId: session_id,
                memoryRevision,
                destinationCountry: knowledgeCountry,
                passportCountryIso3: conversationState.passportCountryIso3,
                entryRuleOutcome: entryRule?.outcome ?? 'unknown',
                visaType: knowledgeVisaType,
                recommendedProducts: applicationRedirects.map((block) => ({
                  productCode: block.productCode,
                  provider: block.provider,
                  requirement: block.requirement,
                })),
                intent: knowledgeIntent,
                sourceKeys: knowledgeResult.chunks
                  .map((chunk) => chunk.sourceKey)
                  .filter((sourceKey): sourceKey is string => Boolean(sourceKey)),
                fallbackReason: knowledgeResult.fallbackReason,
                model: process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat',
                durationMs: Date.now() - startTime,
              };
              logger.info('Visa chat turn timing', {
                sessionId: session_id,
                model: diagnostic.model,
                firstTokenMs,
                durationMs: diagnostic.durationMs,
                knowledgeChunks: knowledgeResult.chunks.length,
                fallbackReason: knowledgeResult.fallbackReason,
              });

              // 5. Persist assistant text and its redacted diagnostic atomically.
              try {
                await persistChatTurnCompletion(
                  fullResponse,
                  diagnostic,
                  (query) => db.execute(query),
                );
              } catch (completionPersistenceError) {
                logger.warn(
                  'Combined chat completion persistence failed; using legacy writes',
                  undefined,
                  {
                    sessionId: session_id,
                    errorName:
                      completionPersistenceError instanceof Error
                        ? completionPersistenceError.name
                        : 'UnknownError',
                  }
                );

                if (fullResponse.trim()) {
                  try {
                    await saveVisibleVisaChatMessage(
                      session_id,
                      'assistant',
                      fullResponse,
                    );
                  } catch (dbErr) {
                    logger.warn(
                      'Failed to save assistant message',
                      undefined,
                      {
                        sessionId: session_id,
                        errorName:
                          dbErr instanceof Error ? dbErr.name : 'UnknownError',
                      },
                    );
                  }
                }

                try {
                  await db.insert(visaAgentRunDiagnostics).values(diagnostic);
                } catch (diagnosticError) {
                  logger.warn(
                    'Failed to persist redacted visa-agent diagnostic',
                    undefined,
                    {
                      sessionId: session_id,
                      errorName:
                        diagnosticError instanceof Error
                          ? diagnosticError.name
                          : 'UnknownError',
                    }
                  );
                }
              }

              // 6. Emit response_complete
              socket.emit('response_complete', {
                type: 'response_complete',
                sessionId: session_id,
                userId: user_id,
                fullResponse,
                toolsUsed,
                escalated: false,
                quickReplies: unsupportedServiceCountries.length > 0
                  ? []
                  : buildVisaQuickReplies(conversationState, responseLocale),
                duration: Date.now() - startTime,
                timestamp: Date.now(),
              });
            },
            onError: () => {
              socket.emit('error', {
                type: 'error',
                message:
                  replyLocale === 'zh'
                    ? '这次回答没有生成成功，请再发一次。'
                    : "The answer didn't come through. Please send your message again.",
                code: 'AGENT_ERROR',
                timestamp: Date.now(),
              });
            },
          },
          dynamicSystemPrompt,
          requestController.signal,
          replyLocale
        );
      } catch (err) {
        if (err instanceof ChatCapacityError) {
          if (err.code !== 'ABORTED') {
            socket.emit('error', {
              type: 'error',
              message:
                responseLocale === 'zh'
                  ? '当前咨询人数较多，请稍后再试。'
                  : 'The assistant is busy right now. Please try again shortly.',
              code: 'CHAT_BUSY',
              timestamp: Date.now(),
            });
          }
          logger.warn('Visa chat request rejected by concurrency gate', undefined, {
            userId: user_id,
            sessionId: session_id,
            reason: err.code,
            ...getChatConcurrencyGate().getStats(),
          });
          return;
        }

        logger.error('Error handling visa_chat_message', err as Error, {
          userId: user_id,
          sessionId: session_id,
        });

        socket.emit('error', {
          type: 'error',
          message:
            responseLocale === 'zh'
              ? '这次回答没有生成成功，请再发一次。'
              : "The answer didn't come through. Please send your message again.",
          code: 'AGENT_ERROR',
          timestamp: Date.now(),
        });
      } finally {
        releaseCapacity?.();
        chatRequestInFlight = false;
        socket.off('disconnect', abortOnDisconnect);
      }
    });

    // ---- component_complete (UI component callback) -------------------------
    socket.on('component_complete', (event: { componentId: string; result: unknown }) => {
      logger.debug('Component completed', { componentId: event.componentId });
    });

    // ---- disconnect ---------------------------------------------------------
    socket.on('disconnect', (reason: string) => {
      logger.info('Client disconnected from /visa', {
        socketId: socket.id,
        reason,
      });
    });
  });
}
