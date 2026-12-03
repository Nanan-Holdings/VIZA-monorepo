import { describe, expect, it } from 'vitest';
import { updateVisaConversationState } from './visa-conversation-state.service.js';
import {
  buildVisaEntryRulePrompt,
  resolveReviewedVisaEntryRule,
} from './visa-entry-rule.service.js';

// Regression: a Hong Kong SAR passport holder asking about Poland was told
// they need a Schengen visa because the passport was not recognised, so the
// reviewed `poland:HKG` exemption never applied.
describe('Hong Kong SAR passport detection', () => {
  it.each([
    '香港护照去波兰需要什么签证',
    '港护照去波兰需要什么签证',
    '特区护照去波兰需要签证吗',
    '我持香港特区护照，想去波兰旅游',
    '香港特别行政区护照去波兰',
    '我是香港护照，去波兰要签证吗',
    'HK passport to Poland visa?',
    'Do I need a visa for Poland with an HKSAR passport?',
    'I hold a Hong Kong passport, going to Poland',
    'hk sar passport to poland',
  ])('reads "%s" as an HKG ordinary passport to Poland', (message) => {
    const state = updateVisaConversationState(null, [], message);

    expect(state.passportCountryIso3).toBe('HKG');
    expect(state.passportType).toBe('ordinary');
    expect(state.mainDestination).toBe('poland');
  });

  it('does not read a Macao SAR passport as Hong Kong', () => {
    const state = updateVisaConversationState(null, [], '澳门特区护照去波兰');
    expect(state.passportCountryIso3).not.toBe('HKG');
  });

  it('keeps a PRC passport as CHN', () => {
    const state = updateVisaConversationState(null, [], '中国护照去波兰');
    expect(state.passportCountryIso3).toBe('CHN');
  });

  it('applies the reviewed Poland exemption to the reported question', () => {
    const state = updateVisaConversationState(
      null,
      [],
      '香港护照去波兰需要什么签证'
    );
    const rule = resolveReviewedVisaEntryRule({
      destinationCountry: state.mainDestination,
      passportCountryIso3: state.passportCountryIso3,
      passportType: state.passportType,
      tripPurpose: state.tripPurpose,
      stayLengthDays: state.stayLengthDays,
    });

    expect(rule?.ruleKey).toContain('poland:HKG');
    const prompt = buildVisaEntryRulePrompt(rule, 'zh');
    expect(prompt).toContain('香港特别行政区护照');
    expect(prompt).toContain('Do not recommend a Schengen C visa');
  });
});
