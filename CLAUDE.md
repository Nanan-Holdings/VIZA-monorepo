# Ralph Loop

This file drives the autonomous story loop for VIZA.

## Your Task

1. Read the PRD at `prd.json` (in the repo root - this is the authoritative file)
2. Read `progress.txt` if it exists (check Codebase Patterns section first)
3. Pick the highest priority story where `passes: false` and `onHold` is not `true`. On-hold stories wait on outside info.
4. Implement that single user story
5. Run quality checks (typecheck, lint)
6. If checks pass, commit ALL changes with message: `feat(US-XXX): [Story Title]`
7. Update `prd.json` to set `passes: true` for the completed story
8. Append progress to `progress.txt`
9. If ALL stories pass: output `<promise>COMPLETE</promise>`

Run type-check only in packages you changed. Add packages only when a story needs a new dependency.

## Progress Format

Append to progress.txt; do not replace it:
```
## [Date] - [Story ID]
- What was implemented
- Files changed
- Learnings for future iterations
---
```

## Commit Format

feat(US-XXX): Story title
- What changed
- Why

## Stop Condition

If ALL stories in prd.json have `passes: true`, output exactly:
<promise>COMPLETE</promise>

Work on ONE story per iteration. Keep changes minimal and focused.
