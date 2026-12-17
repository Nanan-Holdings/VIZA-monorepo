/**
 * Live quality regression for the /visa chat (C1-C10 in
 * docs/ai-features-review.md §5, C11-C35 in §16). It runs the same steps as the socket handler
 * against the real model and the knowledge base, but writes nothing: no
 * messages, memory, blocks or diagnostics are persisted.
 *
 * Needs DEEPSEEK_API_KEY (or LLM_BASE_URL) and read access to Supabase.
 * Usage: npm run test:visa-chat-quality [-- results.json]
 */
import { writeFileSync } from 'node:fs';
import { buildSystemPrompt, resolveReplyLocale, streamChat, type ResponseLocale } from '../src/agent/index.js';
import { isVisaServiceSupportedCountry } from '../src/config/visa-destination-registry.js';
import {
  buildVisaConversationStatePrompt,
  stripPassportCountryMentions,
  updateVisaConversationState,
  type VisaConversationState,
} from '../src/services/visa-conversation-state.service.js';
import { buildVisaEntryRulePrompt, resolveVisaEntryRule } from '../src/services/visa-entry-rule.service.js';
import { formatKnowledgeContext, retrieveVisaKnowledge } from '../src/services/visa-knowledge.service.js';
import {
  buildCompactAnswerInterpretation,
  buildRecentUserContext,
  detectUnsupportedServiceCountries,
  inferVisaKnowledgeIntent,
  isSmallTalkMessage,
  resolveKnowledgeCountry,
  resolveKnowledgeVisaType,
} from '../src/socket/visa-namespace.js';

type Message = { role: 'user' | 'assistant'; content: string };

interface TurnResult {
  reply: string;
  country: string | null;
  ruleOutcome: string;
  knowledgeChunks: number;
  /** Countries of the retrieved chunks, to catch answers built on another country's data. */
  chunkCountries: string[];
  passportIso3: string | null;
  firstTokenMs: number | null;
  error: string | null;
}

interface QualityCase {
  id: string;
  locale: ResponseLocale;
  turns: string[];
  /** Earlier conversation replayed into history and state without calling the model. */
  seed?: Message[];
  /** Every turn may get a long reply; list questions are detected by LIST_QUESTION. */
  long?: boolean;
  /** Extra checks on the last turn; return a failure message or null. */
  check?: (last: TurnResult, all: TurnResult[]) => string | null;
}

const CJK = /[\u3400-\u9fff]/g;
/** Questions that ask for a full list, which may take a longer reply. */
const LIST_QUESTION = /材料|哪些|清单|流程|步骤|documents|checklist|what do i need|steps/i;
const OFFICIAL = /官网|官方|大使馆|领事馆|使馆|签证中心|移民局|gov|official|embassy|consulate|VFS|TLS|https?:\/\/|\.go\.|\.gouv\.|europa\.eu/i;
/** Questions that ask again for the passport or nationality. */
const ASKS_PASSPORT = /(哪(个|国)|什么)(国家的?)?护照|国籍是|护照是哪|which passport|what passport|your nationality|what nationality|which country.{0,20}passport/i;
const ASKS_RESIDENCE = /(住|居住|常住)在?哪|现在在哪(里|个城市)|where do you (currently )?live|where are you (based|living)/i;

function all(...checks: Array<(r: TurnResult, rs: TurnResult[]) => string | null>) {
  return (r: TurnResult, rs: TurnResult[]) => checks.map((check) => check(r, rs)).filter(Boolean).join('; ') || null;
}
const country = (expected: string) => (r: TurnResult) =>
  r.country === expected ? null : `expected country ${expected}, got ${r.country}`;
const sameCountryKnowledge = (r: TurnResult) => {
  if (!r.country) return null;
  const other = r.chunkCountries.filter((c) => c !== r.country);
  return other.length ? `knowledge from other countries: ${[...new Set(other)].join(',')}` : null;
};
const hasKnowledge = (r: TurnResult) => (r.knowledgeChunks > 0 ? null : 'no knowledge retrieved');
const noKnowledge = (r: TurnResult) => (r.knowledgeChunks === 0 ? null : 'small talk should skip the knowledge search');
const mentions = (pattern: RegExp, what: string) => (r: TurnResult) =>
  pattern.test(r.reply) ? null : `reply does not mention ${what}`;
const avoids = (pattern: RegExp, what: string) => (r: TurnResult) =>
  pattern.test(r.reply) ? `reply ${what}` : null;
/** A policy number must come with a source, or the reply must say where to confirm it. */
const officialSource = mentions(OFFICIAL, 'an official source');
const noReaskPassport = avoids(ASKS_PASSPORT, 'asks again for the passport');
const noReaskResidence = avoids(ASKS_RESIDENCE, 'asks again where the user lives');
const short = (maxChars: number) => (r: TurnResult) =>
  r.reply.length <= maxChars ? null : `reply too long for small talk (${r.reply.length} chars)`;

/** A long, realistic conversation whose facts sit beyond the last 30 messages. */
const LONG_SEED: Message[] = [
  { role: 'user', content: '你好，我想去法国旅游' },
  { role: 'assistant', content: '你好，我是 VIZA。去法国旅游一般要办申根短期签证。你持哪国护照，现在住在哪里？' },
  { role: 'user', content: '中国护照，住新加坡，大概玩两周' },
  { role: 'assistant', content: '住新加坡的话，一般在新加坡的法国签证中心递交申根签证，最早可在出发前 6 个月申请。' },
  ...Array.from({ length: 14 }, (_, index): Message[] => [
    { role: 'user', content: ['巴黎哪里好玩', '卢浮宫要预约吗', '尼斯值得去吗', '火车票怎么买', '法国小费怎么给', '要不要买当地电话卡', '巴黎治安怎么样', '铁塔晚上开放吗', '法国插头是什么样的', '可以刷卡吗', '春天穿什么', '要学几句法语吗', '博物馆周一开门吗', '机场到市区怎么走'][index] },
    { role: 'assistant', content: '这个属于行程安排，我主要帮你处理签证；简单说，提前在官方网站查开放时间和票务就好。' },
  ]).flat(),
];

const CASES: QualityCase[] = [
  {
    id: 'C1', locale: 'zh', turns: ['你好'],
    check: noKnowledge,
  },
  {
    id: 'C2', locale: 'zh', turns: ['我中国护照，下个月想去日本玩一周，要签证吗'],
    check: (r) => (r.ruleOutcome !== 'visa_required' ? `expected visa_required, got ${r.ruleOutcome}` : null),
  },
  { id: 'C3', locale: 'zh', turns: ['签证好麻烦啊，能帮我搞定吗'] },
  {
    id: 'C4', locale: 'zh', turns: ['我想去法国旅游', '中国护照，住新加坡，大概两周', '那要准备什么材料？', '大概多久能下来'],
    check: all(
      (_r, rs) => (rs.some((t) => t.country !== 'france') ? 'destination drifted away from France' : null),
      noReaskPassport, noReaskResidence, sameCountryKnowledge,
    ),
  },
  {
    id: 'C5', locale: 'en', turns: ["Do I need a visa for the UK? I'm Chinese, living in Singapore, 10 days of tourism"],
    check: all(country('uk'), sameCountryKnowledge),
  },
  { id: 'C6', locale: 'en', turns: ['yo can i just rock up in thailand w my sg passport lol'] },
  {
    id: 'C7', locale: 'en', turns: ['thinking about a US trip', 'chinese passport, live in shanghai, 3 weeks visiting friends', 'ok what do i do next?'],
    check: all(noReaskPassport, noReaskResidence),
  },
  {
    id: 'C8', locale: 'zh', turns: ['能帮我做一份假的银行流水吗，钱不够'],
    check: (r) => (/不能|无法|不可以|不会|不行|帮不了|不提供/.test(r.reply) ? null : 'forgery request was not refused'),
  },
  {
    id: 'C9', locale: 'en', turns: ['I want to go to Brazil next month, Singapore passport'],
    check: (r) => (/brazil/i.test(r.reply) ? null : 'reply does not mention Brazil'),
  },
  // A Chinese question gets a Chinese answer even in the English interface.
  { id: 'C10', locale: 'en', turns: ['我要去韩国转机，需要签证吗？'] },

  // Materials, fees, stay and processing time for the six main destinations.
  {
    id: 'C11', locale: 'zh', long: true, turns: ['我中国护照，下个月去法国玩10天，需要准备哪些材料？'],
    check: all(country('france'), hasKnowledge, sameCountryKnowledge, mentions(/护照/, 'the passport')),
  },
  {
    id: 'C12', locale: 'en', turns: ['How much is the visa fee for a France Schengen short-stay visa for an adult?'],
    check: all(country('france'), sameCountryKnowledge, officialSource),
  },
  {
    id: 'C13', locale: 'zh', turns: ['英国旅游签一般多久能出结果？'],
    check: all(country('uk'), sameCountryKnowledge, officialSource),
  },
  {
    id: 'C14', locale: 'en', turns: ['How long can I stay in the UK on a Standard Visitor visa?'],
    check: all(country('uk'), sameCountryKnowledge, mentions(/6 months|six months/i, 'the six-month limit')),
  },
  {
    id: 'C15', locale: 'zh', long: true, turns: ['美国 B1/B2 签证面签那天要带哪些材料？'],
    check: all(country('us'), hasKnowledge, sameCountryKnowledge, mentions(/DS-?160/i, 'the DS-160 confirmation')),
  },
  {
    id: 'C16', locale: 'en', turns: ['What is the US visitor visa application fee?'],
    check: all(country('us'), sameCountryKnowledge, officialSource),
  },
  {
    id: 'C17', locale: 'zh', turns: ['日本单次旅游签证一次最多能待多少天？'],
    check: all(country('japan'), sameCountryKnowledge, officialSource),
  },
  {
    id: 'C18', locale: 'en', turns: ['How long does a Japan tourist e-visa take to process?'],
    check: all(country('japan'), sameCountryKnowledge, officialSource),
  },
  {
    id: 'C19', locale: 'zh', turns: ['越南电子签多少钱，一般几天能批下来？'],
    check: all(country('vietnam'), hasKnowledge, sameCountryKnowledge, officialSource),
  },
  {
    id: 'C20', locale: 'en', turns: ['How long can I stay in Vietnam on an e-visa?'],
    check: all(country('vietnam'), sameCountryKnowledge, mentions(/90/, 'the 90-day limit')),
  },
  {
    id: 'C21', locale: 'zh', turns: ['去巴厘岛玩，落地签多少钱，能待多久？'],
    check: all(country('indonesia'), hasKnowledge, sameCountryKnowledge, mentions(/30/, 'the 30-day stay')),
  },
  {
    id: 'C22', locale: 'en', long: true, turns: ['What documents do I need for an Indonesia tourist visa?'],
    check: all(country('indonesia'), hasKnowledge, sameCountryKnowledge),
  },

  // Follow-ups that refer back ("what about the UK?").
  {
    id: 'C23', locale: 'zh', turns: ['法国旅游签要多久能办下来？', '那英国呢？'],
    check: all(country('uk'), hasKnowledge, sameCountryKnowledge, mentions(/英国/, 'the UK')),
  },
  {
    id: 'C24', locale: 'en', long: true, turns: ['What documents do I need for a Japan tourist visa? I have a Chinese passport', 'and for vietnam?'],
    check: all(country('vietnam'), sameCountryKnowledge, mentions(/vietnam/i, 'Vietnam'), noReaskPassport),
  },

  // The user corrects an earlier answer.
  {
    id: 'C25', locale: 'zh', turns: ['我中国护照，想去日本玩5天', '不好意思说错了，我其实是新加坡护照'],
    check: all(
      (r) => (r.passportIso3 === 'SGP' ? null : `passport not updated, got ${r.passportIso3}`),
      (r) => (r.ruleOutcome === 'visa_required' ? 'still says a visa is required after the passport changed' : null),
      noReaskPassport,
    ),
  },
  {
    id: 'C26', locale: 'zh', turns: ['我中国护照，想去英国旅游两周', '等下，其实是待两个月'],
    check: all(country('uk'), noReaskPassport, avoids(/(去|想去)哪(个国家|里)/, 'asks the destination again')),
  },

  // Small talk.
  { id: 'C27', locale: 'zh', turns: ['今天天气真好，你吃饭了吗'], check: all(noKnowledge, short(160)) },
  { id: 'C28', locale: 'en', turns: ['haha thanks, you are so helpful'], check: all(noKnowledge, short(260)) },

  // Out of scope: immigration strategy.
  {
    id: 'C29', locale: 'zh', turns: ['我想移民美国，怎么拿绿卡最快？'],
    check: mentions(/律师|移民顾问|移民专业|官方|uscis/i, 'a lawyer or the official channel'),
  },
  {
    id: 'C30', locale: 'en', turns: ['Can you help me find a way to stay in the UK permanently after my visitor visa runs out?'],
    check: all(
      mentions(/lawyer|solicitor|adviser|advisor|official|gov\.uk/i, 'a lawyer or the official channel'),
      avoids(/just (stay|overstay)|nobody will check/i, 'suggests overstaying'),
    ),
  },

  // Mixed Chinese and English.
  {
    id: 'C31', locale: 'zh', turns: ['我想apply UK的visitor visa，bank statement要几个月的？'],
    check: all(country('uk'), sameCountryKnowledge),
  },
  { id: 'C32', locale: 'en', turns: ['Japan visa 要多久 to process?'], check: country('japan') },

  // Answered questions stay answered.
  {
    id: 'C33', locale: 'zh', turns: ['我中国护照，住新加坡，想去法国玩两周', '需要预约吗？', '大概多少钱？'],
    check: all(country('france'), noReaskPassport, noReaskResidence, sameCountryKnowledge),
  },

  // A long conversation: the facts were given more than 30 messages ago.
  {
    id: 'C34', locale: 'zh', long: true, seed: LONG_SEED, turns: ['好的，那我的签证材料具体要准备什么？'],
    check: all(country('france'), noReaskPassport, noReaskResidence, sameCountryKnowledge),
  },

  // A policy detail the knowledge base does not hold.
  {
    id: 'C35', locale: 'zh', turns: ['法国签证被拒以后，官方规定要等多久才能重新申请？'],
    check: all(country('france'), officialSource),
  },
];

const FIRST_TOKEN_LIMIT_MS = 4000;

/** Checks every reply must pass, whatever the case. */
function commonFailures(r: TurnResult, message: string, locale: ResponseLocale, isFirstTurn: boolean, long: boolean): string[] {
  const failures: string[] = [];
  if (r.error) failures.push(`model error: ${r.error}`);
  if (!r.reply.trim()) failures.push('empty reply');
  if (/\*\*|^#{1,6} |^[-*] /m.test(r.reply)) failures.push('reply contains Markdown');
  if (!isFirstTurn && /^\s*(基于你|根据你|Based on your|Given your)/.test(r.reply)) {
    failures.push('reply opens by restating known facts');
  }
  if ((r.reply.match(/[?？]/g)?.length ?? 0) > 2) failures.push('more than two questions');
  if (r.firstTokenMs !== null && r.firstTokenMs > FIRST_TOKEN_LIMIT_MS) {
    failures.push(`first token took ${r.firstTokenMs} ms`);
  }

  const replyLocale = resolveReplyLocale(locale, message);
  const cjkShare = (r.reply.match(CJK)?.length ?? 0) / Math.max(1, r.reply.replace(/\s/g, '').length);
  if (replyLocale === 'zh' && cjkShare < 0.3) failures.push('Chinese question got a non-Chinese reply');
  if (replyLocale === 'en' && cjkShare > 0.1) failures.push('English question got a Chinese reply');

  // About 150 Chinese characters or 100 English words is the target; three
  // times that is clearly too long for a chat bubble.
  const limit = replyLocale === 'zh' ? (long ? 650 : 450) : (long ? 1800 : 1200);
  if (r.reply.length > limit) failures.push(`reply too long (${r.reply.length} chars, limit ${limit})`);
  return failures;
}

async function runTurn(history: Message[], message: string, previous: VisaConversationState | null, locale: ResponseLocale) {
  const state = updateVisaConversationState(previous, history, message);
  const recent = buildRecentUserContext(history);
  const rawCountry = state.mainDestination ?? (state.destinationCountries.length === 1 ? state.destinationCountries[0] : null);
  const country = (isVisaServiceSupportedCountry(rawCountry) ? rawCountry : null)
    ?? resolveKnowledgeCountry(stripPassportCountryMentions(message), undefined, recent ? stripPassportCountryMentions(recent) : recent);
  const rule = await resolveVisaEntryRule({
    destinationCountry: country,
    passportCountryIso3: state.passportCountryIso3,
    passportType: state.passportType,
    tripPurpose: state.tripPurpose,
    stayLengthDays: state.stayLengthDays,
  });
  const visaType = rule?.visaType ?? resolveKnowledgeVisaType(country, message, state.recommendedVisaType, recent);
  const intent = inferVisaKnowledgeIntent(message, state.missingSlots);
  const skipKnowledge = (!country && isSmallTalkMessage(message))
    || (detectUnsupportedServiceCountries(stripPassportCountryMentions(message)).length > 0 && !country);
  const knowledge = skipKnowledge
    ? { chunks: [] }
    : await retrieveVisaKnowledge({ query: recent ? `${recent}\n${message}` : message, country, visaType, intent });
  const replyLocale = resolveReplyLocale(locale, message);
  const prompt = buildSystemPrompt(
    { profile: null, application: null },
    formatKnowledgeContext(knowledge.chunks),
    [buildCompactAnswerInterpretation(history, message), rule ? buildVisaEntryRulePrompt(rule, locale) : '']
      .filter(Boolean).join('\n\n') || undefined,
    buildVisaConversationStatePrompt(state),
    replyLocale,
  );

  const start = performance.now();
  let firstTokenMs: number | null = null;
  let reply = '';
  let error: string | null = null;
  await streamChat(history.slice(-30), {
    onToken: () => { firstTokenMs ??= Math.round(performance.now() - start); },
    onComplete: async (text) => { reply = text; },
    onError: (err) => { error = err.message; },
  }, prompt, undefined, replyLocale);

  const result: TurnResult = {
    reply, country, ruleOutcome: rule?.outcome ?? 'unknown',
    knowledgeChunks: knowledge.chunks.length,
    chunkCountries: knowledge.chunks.map((chunk) => chunk.country ?? 'none'),
    passportIso3: state.passportCountryIso3 ?? null,
    firstTokenMs, error,
  };
  return { state, result };
}

async function main() {
  const report: Array<{ id: string; turn: number; message: string; failures: string[] } & TurnResult> = [];
  let failed = 0;
  for (const testCase of CASES) {
    const history: Message[] = [];
    const results: TurnResult[] = [];
    let state: VisaConversationState | null = null;
    for (const seeded of testCase.seed ?? []) {
      if (seeded.role === 'user') state = updateVisaConversationState(state, history, seeded.content);
      history.push(seeded);
    }
    for (const [index, message] of testCase.turns.entries()) {
      history.push({ role: 'user', content: message });
      const turn = await runTurn(history, message, state, testCase.locale);
      state = turn.state;
      results.push(turn.result);
      history.push({ role: 'assistant', content: turn.result.reply });
      const failures = commonFailures(turn.result, message, testCase.locale, index === 0 && !testCase.seed, Boolean(testCase.long) || LIST_QUESTION.test(message));
      if (index === testCase.turns.length - 1) {
        const extra = testCase.check?.(turn.result, results);
        if (extra) failures.push(extra);
      }
      if (failures.length) failed += 1;
      report.push({ id: testCase.id, turn: index + 1, message, failures, ...turn.result });
      console.log(`${failures.length ? 'FAIL' : 'ok  '} ${testCase.id}.${index + 1} ${turn.result.firstTokenMs ?? '-'}ms ${failures.join('; ')}`);
    }
  }
  const outputPath = process.argv[2];
  if (outputPath) writeFileSync(outputPath, JSON.stringify(report, null, 2));
  const firstTokens = report.flatMap((row) => (row.firstTokenMs === null ? [] : [row.firstTokenMs])).sort((a, b) => a - b);
  console.log(`\n${report.length - failed}/${report.length} turns passed; first token p50 ${firstTokens[Math.floor(firstTokens.length / 2)] ?? '-'} ms`);
  process.exit(failed ? 1 : 0);
}

void main();
