# VIZA Rules

## Data Safety

- The Supabase MCP is read-only. Do not write, insert, update or delete data through it.
- Use `createAdminClient()` only where RLS must be bypassed (admin portal, agent backend). Do not hardcode user IDs.

## Commits

Format: `<type>(<scope>): <description>`, lowercase, imperative, specific (at least 10 characters).
Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `style`, `perf`. Scope is the package or module.
No Co-Authored-By lines, no emoji, no ticket-only messages.

## Plan Mode

Enter plan mode when the path is not obvious or the change is architectural. Skip it for simple mechanical work.
Always plan first for:
- Database schema changes or migrations
- Auth, security or RLS policy changes
- Changes that span more than one package

If the user says "just do it", skip plan mode, except for the three cases above.
If the work goes sideways mid-task, stop and re-plan.

## Lessons

At the start of every session, read `.claude/lessons.md` and make the first line of your reply:
`Reviewed .claude/lessons.md: N lessons active.`

After an explicit correction, append an entry to `.claude/lessons.md` that names the pattern, not just the slip:

```
## YYYY-MM-DD: <short title>
**What happened:** brief description of the mistake
**Rule:** actionable instruction to prevent recurrence
```

Delete lessons that are no longer true. The file is committed and shared with the team.
