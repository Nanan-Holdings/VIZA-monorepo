# Interview API

Scope: `app/api/interview/**`.

- `route.ts` streams officer questions, with deterministic fallback questions.
- `report/route.ts` scores transcripts and provides a local fallback report.
- `avatar/[action]/route.ts` proxies the existing avatar service.
- `locale.test.ts` verifies request language, fallback copy, report labels and
  preservation of applicant answers.
- `interview.live.test.ts` and `report/report.live.test.ts` run real DeepSeek
  interviews and reports; they only run with `LIVE_AI=1` and `DEEPSEEK_API_KEY`.

Each request carries a `visaType` (`us_b1b2`, `us_f1`, `uk_visitor`,
`schengen_tourist`; default `us_b1b2`) that sets the officer's role and the
report's framing. The page decides each turn's topic and question; the model
only words it, and the turn instruction is sent after the transcript so the
model does not drift into later topics. The closing turn is fixed text and
never calls the model.

Use the explicit current interface locale when provided, otherwise the
`NEXT_LOCALE` cookie. Both English and Chinese must reach model prompts and
fallbacks. Transcript content remains the applicant's original text. Report
enums are stable data values; localize their labels at the display boundary.
