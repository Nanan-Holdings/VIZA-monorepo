import { describe, expect, it } from 'vitest';
import { buildVisaQuickReplies } from './visa-quick-replies.js';

describe('buildVisaQuickReplies', () => {
  it('offers answers for the first missing slot', () => {
    expect(buildVisaQuickReplies({ missingSlots: ['nationality', 'stayLengthDays'] }, 'zh')).toContain('中国护照');
    expect(buildVisaQuickReplies({ missingSlots: ['stayLengthDays'] }, 'en')).toContain('Two weeks');
  });

  it('offers follow-up questions once the trip is known', () => {
    expect(buildVisaQuickReplies({ missingSlots: [] }, 'zh')).toContain('需要准备哪些材料？');
  });
});
