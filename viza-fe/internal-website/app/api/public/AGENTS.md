# Public Read API Agent Guide

Scope: this file applies to `viza-fe/internal-website/app/api/public/**`.

## Purpose

These route handlers expose deliberately public, read-only marketing data. They
must not become a path to applicant records, authentication state, credentials,
or other user-scoped values.

## Key Flows

- `marketing/blog/route.ts` and `marketing/blog/[slug]/route.ts`: expose only published articles to the public marketing website. Do not return editorial drafts, provider credentials, or staff activity logs.

- `catalogue/route.ts`: returns validated published catalogue snapshots from
  `catalogue_publications`.
- `catalogue/route.test.ts`: verifies cold-burst single-flight behavior and
  cache failure/expiry behavior.

## Concurrency and caching

- Keep catalogue responses limited to `isPublicCataloguePayload`-validated
  publication data.
- The route uses one bounded process-local cache key with a short TTL to
  coalesce concurrent Supabase reads. Keep the cache free of session,
  applicant, payment, and document data.
- Supabase reads must remain bounded by a timeout and must not amplify a public
  request burst with retries.
- Preserve the public CDN cache headers and return `no-store` for failures.

## Validation

Run from `viza-fe/internal-website`:

```powershell
npx vitest run app/api/public/catalogue/route.test.ts
npm run type-check
npm run lint
```

Smoke the route with a local dev server at
`http://127.0.0.1:3000/api/public/catalogue`.

## Public MCP server (`mcp/route.ts`)

- Stateless MCP over Streamable HTTP (JSON responses, no sessions). Short public
  address `https://viza.it.com/mcp` (rewrite in the marketing site's `next.config.ts`).
- Code in `lib/public-mcp/`: `catalogue.ts` (product codes and names), `data.ts`
  (the only Supabase reads), `tools.ts`, `server.ts` (JSON-RPC), `access.ts` (API keys).
- `data.ts` may read only reference tables: `visa_form_fields`, `visa_entry_rules`,
  `visa_documents`, `visa_chunks`, `portal_health`, `status_incidents`. Never an
  application, profile, document, payment, session or user table.
- Every tool is read-only. Free tools work without a key. `get_form_schema` and
  `get_portal_incidents` need a VIZA Data Pro key: SHA-256 hashes in `VIZA_API_KEYS`
  on viza-internal, made with `node scripts/public-mcp-key.mjs <id> "<name>"`.
- Unreviewed entry rules (`outcome = unknown` or not `reviewed`) are returned as
  `not_reviewed`, never as an answer.
- Tests: `npx vitest run lib/public-mcp/server.test.ts`.
