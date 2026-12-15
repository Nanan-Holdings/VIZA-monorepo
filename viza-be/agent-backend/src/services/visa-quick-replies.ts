import type { VisaConversationState } from './visa-conversation-state.service.js';

type Locale = 'en' | 'zh';

const SLOT_REPLIES: Record<string, Record<Locale, string[]>> = {
  destination: {
    zh: ['去日本', '去美国', '去申根国家'],
    en: ['Japan', 'The United States', 'A Schengen country'],
  },
  nationality: {
    zh: ['中国护照', '新加坡护照', '香港特区护照'],
    en: ['Chinese passport', 'Singapore passport', 'Hong Kong SAR passport'],
  },
  tripPurpose: {
    zh: ['旅游', '商务', '探亲访友'],
    en: ['Tourism', 'Business', 'Visiting family'],
  },
  stayLengthDays: {
    zh: ['一周左右', '两周', '一个月'],
    en: ['About a week', 'Two weeks', 'One month'],
  },
};

const FOLLOW_UPS: Record<Locale, string[]> = {
  zh: ['需要准备哪些材料？', '大概要多久？', '费用多少？'],
  en: ['What documents do I need?', 'How long does it take?', 'How much does it cost?'],
};

/**
 * Short answers the user can tap after a reply. They fill the first slot the
 * conversation still lacks, or offer common follow-up questions once the trip
 * is known. Purely deterministic: no model call.
 */
export function buildVisaQuickReplies(
  state: Pick<VisaConversationState, 'missingSlots'>,
  locale: Locale
): string[] {
  const order = ['destination', 'nationality', 'tripPurpose', 'stayLengthDays'];
  const nextSlot = order.find((slot) => state.missingSlots.includes(slot));
  if (nextSlot) return SLOT_REPLIES[nextSlot][locale];
  return FOLLOW_UPS[locale];
}
