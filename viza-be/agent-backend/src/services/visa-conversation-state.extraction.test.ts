import { describe, expect, it } from 'vitest';
import {
  parseStayDurationDays,
  updateVisaConversationState,
  type VisaConversationState,
} from './visa-conversation-state.service.js';

function stateAfter(turns: string[]): VisaConversationState {
  let state: VisaConversationState | null = null;
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const message of turns) {
    history.push({ role: 'user', content: message });
    state = updateVisaConversationState(state, history, message);
    history.push({ role: 'assistant', content: '好的。' });
  }
  if (!state) throw new Error('no turns');
  return state;
}

describe('parseStayDurationDays', () => {
  it.each([
    ['10 days of tourism', 10],
    ['玩十五天', 15],
    ['下个月想去日本玩一周', 7],
    ['大概两周', 14],
    ['3 weeks visiting friends', 21],
    ['a fortnight in London', 14],
    ['半个月左右', 15],
    ['两个月', 60],
  ])('reads %s as %i days', (message, days) => {
    expect(parseStayDurationDays(message)).toBe(days);
  });

  it.each(['下周五出发', 'next month', '3月出发', '周末去'])(
    'does not treat the date %s as a stay length',
    (message) => {
      expect(parseStayDurationDays(message)).toBeNull();
    }
  );
});

describe('updateVisaConversationState extraction', () => {
  it('keeps the residence out of the destinations', () => {
    const state = stateAfter(['我想去法国旅游', '中国护照，住新加坡，大概两周']);
    expect(state.mainDestination).toBe('france');
    expect(state.destinationCountries).toEqual(['france']);
    expect(state.residenceCountry).toBe('Singapore');
    expect(state.stayLengthDays).toBe(14);
  });

  it('reads where the user works or studies as the residence, not a destination', () => {
    const state = stateAfter([
      '你好，我下个月想去法国玩两周，我是中国护照，在新加坡工作，要怎么办签证？',
    ]);
    expect(state.mainDestination).toBe('france');
    expect(state.destinationCountries).toEqual(['france']);
    expect(state.residenceCountry).toBe('Singapore');

    const english = stateAfter(['I work in Singapore and want to visit Japan for a week']);
    expect(english.mainDestination).toBe('japan');
    expect(english.residenceCountry).toBe('Singapore');
  });

  it('keeps a plan to work abroad as the destination', () => {
    const state = stateAfter(['我想在法国工作两年，需要什么签证']);
    expect(state.mainDestination).toBe('france');
    expect(state.residenceCountry).toBeNull();
  });

  it('recognises UK, a demonym nationality and the residence in English', () => {
    const state = stateAfter([
      "Do I need a visa for the UK? I'm Chinese, living in Singapore, 10 days of tourism",
    ]);
    expect(state.mainDestination).toBe('uk');
    expect(state.nationality).toBe('China');
    expect(state.passportCountryIso3).toBe('CHN');
    expect(state.residenceCountry).toBe('Singapore');
  });

  it('reads a short-form passport without swallowing the sentence', () => {
    const state = stateAfter(['yo can i just rock up in thailand w my sg passport lol']);
    expect(state.nationality).toBe('Singapore');
    expect(state.passportCountryIso3).toBe('SGP');
    expect(state.mainDestination).toBe('thailand');
  });

  it('does not turn the passport country into a destination', () => {
    const state = stateAfter(['I want to go to Brazil next month, Singapore passport']);
    expect(state.destinationCountries).not.toContain('singapore');
    expect(state.nationality).toBe('Singapore');
  });

  it('does not turn a demonym into a destination', () => {
    const state = stateAfter(["I'm Malaysian, heading to the UK for a fortnight"]);
    expect(state.destinationCountries).toEqual(['uk']);
    expect(state.nationality).toBe('Malaysia');
    expect(state.stayLengthDays).toBe(14);
  });

  it('keeps accommodation wording out of the residence', () => {
    const state = stateAfter(['我中国护照，去泰国住酒店五天']);
    expect(state.residenceCountry).toBeNull();
    expect(state.mainDestination).toBe('thailand');
    expect(state.stayLengthDays).toBe(5);
  });

  it('separates the passport type from the passport country', () => {
    const state = stateAfter(['中国外交护照去日本访问一周']);
    expect(state.nationality).toBe('China');
    expect(state.passportType).toBe('diplomatic');
    expect(state.fieldSources.passportType).toBe('current_message');
  });

  it('assumes an ordinary passport once the passport country is known', () => {
    const state = stateAfter(['我中国护照，下个月想去日本玩一周，要签证吗']);
    expect(state.passportType).toBe('ordinary');
    expect(state.fieldSources.passportType).toBe('assumed');
  });

  it('lets a stated passport type replace the assumed one', () => {
    const state = stateAfter(['中国护照去日本旅游', '其实我是公务护照']);
    expect(state.passportType).toBe('service');
    expect(state.fieldSources.passportType).toBe('current_message');
  });

  it('leaves the passport type unknown when no passport country is known', () => {
    const state = stateAfter(['我想去法国旅游']);
    expect(state.passportType).toBeNull();
  });
});

describe('compact answers to numbered questions', () => {
  it('reads the passport country, residence and stay from a comma-separated reply', () => {
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = [
      { role: 'user', content: '我想去法国旅游' },
      {
        role: 'assistant',
        content: '去法国旅游的话，请告诉我：\n1. 你持哪国护照（国籍）？\n2. 你现在住在哪里？\n3. 计划在法国停留多少天？',
      },
    ];
    let state = updateVisaConversationState(null, history.slice(0, 1), '我想去法国旅游');
    const reply = '中国护照，住新加坡，大概两周';
    history.push({ role: 'user', content: reply });
    state = updateVisaConversationState(state, history, reply);
    expect(state.nationality).toBe('China');
    expect(state.passportCountryIso3).toBe('CHN');
    expect(state.passportType).toBe('ordinary');
    expect(state.residenceCountry).toBe('Singapore');
    expect(state.stayLengthDays).toBe(14);
    expect(state.mainDestination).toBe('france');
  });
});
