import { describe, expect, it } from 'vitest';
import { resolveReviewedVisaEntryRule } from '../services/visa-entry-rule.service.js';
import { createEmptyVisaConversationState } from '../services/visa-conversation-state.service.js';
import {
  buildApplicationRedirectPromptNote,
  buildNoApplicationCardPromptNote,
  buildRuleProductRecommendationBlocks,
  buildVizaServiceCapabilityPrompt,
  isSmallTalkMessage,
} from './visa-namespace.js';

function reviewedRule(destinationCountry: string, passportCountryIso3: string) {
  return resolveReviewedVisaEntryRule({
    destinationCountry,
    passportCountryIso3,
    passportType: 'ordinary',
    tripPurpose: 'tourism',
    stayLengthDays: 10,
  });
}

describe('reviewed visa product recommendation blocks', () => {
  it('recommends only the independent arrival declaration for exempt China-to-Singapore travel', () => {
    const blocks = buildRuleProductRecommendationBlocks(
      reviewedRule('singapore', 'CHN'),
      'zh'
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      productCode: 'SG_ARRIVAL_CARD',
      productKind: 'arrival_declaration',
      provider: 'viza',
      redirectUrl: '/client/application?country=singapore&visaType=SG_ARRIVAL_CARD',
      ctaLabel: '开始填写',
    });
    expect(blocks[0].title).toContain('新加坡电子入境卡');
    expect(blocks[0].title).not.toContain('SG');
  });

  it('keeps VIZA routes and product codes out of assistant prose when a card is emitted', () => {
    const blocks = buildRuleProductRecommendationBlocks(
      reviewedRule('singapore', 'CHN'),
      'zh'
    );
    const state = createEmptyVisaConversationState();
    state.destinationCountries = ['singapore'];
    state.mainDestination = 'singapore';

    const promptNote = buildApplicationRedirectPromptNote(blocks, state, 'zh');

    expect(promptNote).toContain('请使用下方申请卡片继续填写');
    expect(promptNote).toContain('填写新加坡电子入境卡');
    expect(promptNote).not.toContain('/client/');
    expect(promptNote).not.toContain('SG_ARRIVAL_CARD');
    expect(promptNote).not.toContain('form link');
  });

  it('describes VIZA arrival-card capability without exposing the internal route', () => {
    const capabilityPrompt = buildVizaServiceCapabilityPrompt(
      '我应该填写哪个入境表单？',
      'singapore',
      'zh'
    );

    expect(capabilityPrompt).toContain('clickable application card');
    expect(capabilityPrompt).not.toContain('/client/application');
    expect(capabilityPrompt).not.toContain('SG_ARRIVAL_CARD');
  });

  it('keeps visa and arrival declaration products isolated', () => {
    const requiredVisa = buildRuleProductRecommendationBlocks(
      reviewedRule('us', 'CHN'),
      'zh'
    );
    const exemptArrivalDeclaration = buildRuleProductRecommendationBlocks(
      reviewedRule('thailand', 'CHN'),
      'zh'
    );

    expect(requiredVisa.map((block) => block.productCode)).toEqual(['DS160']);
    expect(exemptArrivalDeclaration.map((block) => block.productCode)).toEqual([
      'TH_TDAC_ARRIVAL_CARD',
    ]);
    expect(exemptArrivalDeclaration.some((block) => block.productKind === 'visa')).toBe(false);
  });

  it('does not emit CTAs for conditional, unknown, or not-applicable outcomes', () => {
    expect(
      buildRuleProductRecommendationBlocks(reviewedRule('taiwan', 'CHN'), 'zh')
    ).toEqual([]);
    expect(
      buildRuleProductRecommendationBlocks(reviewedRule('us', 'USA'), 'zh')
    ).toEqual([]);
    expect(buildRuleProductRecommendationBlocks(null, 'zh')).toEqual([]);
  });

  it('uses official metadata for external product recommendations', () => {
    const blocks = buildRuleProductRecommendationBlocks(
      reviewedRule('uk', 'SGP'),
      'zh'
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      productCode: 'UK_ETA',
      provider: 'official',
      supportLevel: 'official_redirect',
      ctaLabel: '打开官方页面',
    });
    expect(blocks[0].redirectUrl).toMatch(/^https:\/\/www\.gov\.uk\//);
  });
});

describe('buildNoApplicationCardPromptNote', () => {
  it('tells the model no card was sent, in both locales', () => {
    expect(buildNoApplicationCardPromptNote('zh')).toContain('本轮没有向用户发送任何申请卡片');
    expect(buildNoApplicationCardPromptNote('en')).toContain('No application card or button was sent');
  });
});

describe("isSmallTalkMessage", () => {
  it.each(["你好", "您好！", "hi", "Hello!", "谢谢", "好的。", "在吗？"])("treats %s as small talk", (message) => {
    expect(isSmallTalkMessage(message)).toBe(true);
  });

  it.each(["你好，我想去日本", "hi, do I need a visa for the UK?", "谢谢，那材料呢", "好的，两周"])(
    "keeps %s as a visa question",
    (message) => {
      expect(isSmallTalkMessage(message)).toBe(false);
    }
  );
});

describe("reviewed Japan entry rules", () => {
  it("requires a visa for Chinese ordinary passports", () => {
    const rule = resolveReviewedVisaEntryRule({
      destinationCountry: "japan",
      passportCountryIso3: "CHN",
      passportType: "ordinary",
      tripPurpose: "tourism",
      stayLengthDays: 7,
    } as Parameters<typeof resolveReviewedVisaEntryRule>[0]);
    expect(rule?.outcome).toBe("visa_required");
    expect(rule?.visaType).toBe("short_term_tourism_evisa");
  });

  it("lets Singapore passports stay up to 90 days without a visa", () => {
    const rule = resolveReviewedVisaEntryRule({
      destinationCountry: "japan",
      passportCountryIso3: "SGP",
      passportType: "ordinary",
      tripPurpose: "tourism",
      stayLengthDays: 10,
    } as Parameters<typeof resolveReviewedVisaEntryRule>[0]);
    expect(rule?.outcome).toBe("visa_exempt");
    expect(rule?.maxStayDays).toBe(90);
  });
});

describe("reviewed US rules beyond tourism", () => {
  it("routes Chinese passports visiting family to DS-160", () => {
    const rule = resolveReviewedVisaEntryRule({
      destinationCountry: "us",
      passportCountryIso3: "CHN",
      passportType: "ordinary",
      tripPurpose: "family_visit",
      stayLengthDays: 21,
    } as Parameters<typeof resolveReviewedVisaEntryRule>[0]);
    expect(rule?.outcome).toBe("visa_required");
    expect(rule?.visaType).toBe("DS160");
  });
});
