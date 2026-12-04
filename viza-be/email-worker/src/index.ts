/**
 * Cloudflare Email Worker — `viza-email-worker` (INBOX-002).
 *
 * Bound at the Cloudflare dashboard via Email Routing's catch-all route.
 * For every inbound message at *@viza.it.com:
 *   1. Read the raw RFC 822 stream once.
 *   2. Extract the standard headers we care about (from / to / subject /
 *      message-id) and the spam score Cloudflare exposes via the headers.
 *   3. Split out a text/plain and a text/html body when the mime structure
 *      is simple (single part or top-level multipart/alternative).
 *   4. Archive the complete raw message to R2 for retry/recovery. Immediate
 *      forwarding also uses the in-memory bytes if native forwarding fails.
 *   5. Insert one row into Supabase `inbound_email` via the service-role
 *      REST API.
 *
 * Failure mode: any error thrown here causes Cloudflare Email Routing to
 * 5xx the message, so the sender retries. Do NOT swallow errors silently.
 */
import PostalMime from "postal-mime";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** Resend key used to forward official mail to the applicant's real email. */
  RESEND_API_KEY?: string;
  /** Must use a domain verified in Resend. */
  INBOX_FORWARD_FROM?: string;
  INLINE_BODY_MAX_BYTES?: string;
  /** Hard reject threshold in bytes. Default 26_214_400 (25 MB). */
  MAX_RAW_BYTES?: string;
  /** Spam score above which the worker quarantines the row (default 5). */
  SPAM_SCORE_QUARANTINE?: string;
  INBOX_BODIES?: R2Bucket;
}

interface ParsedMessage {
  text: string | null;
  html: string | null;
  /** Selected header lines we preserve for forensic / debugging use. */
  headers: Record<string, string>;
  messageId: string | null;
  subject: string | null;
  spamScore: number | null;
}

interface InsertedEmailRow {
  id: string;
  to_addr: string;
  from_addr: string;
  subject: string | null;
  text: string | null;
  html: string | null;
  r2_key: string | null;
  forwarding_attempts: number;
}

const EMAIL_FORWARDING_CONSENT_TYPE = "alias_email_forwarding";
const EMAIL_FORWARDING_CONSENT_VERSION = "2026-07-22";
const EMAIL_FORWARDING_DOCUMENT_HASH =
  "sha256:5d2d7fcccd083bbde90b9d42529b5f8cab380fd7bf26a79eb2ba84315f1fb212";

const HEADERS_OF_INTEREST = [
  "from",
  "to",
  "subject",
  "message-id",
  "date",
  "received",
  "x-spam-score",
  "authentication-results",
];

/**
 * Indonesia's official portal uses a country-scoped alias derived from the
 * applicant's canonical VIZA inbox alias. The profile row remains keyed by
 * `appl-<ulid>@viza.it.com`; only the local-part prefix changes to `id-` for
 * the portal session.
 */
const INDONESIA_ALIAS_PATTERN = /^id-([0-9a-z]{26})@(viza\.it\.com)$/i;

function applicantProfileAlias(alias: string): string {
  const normalized = alias.trim().toLowerCase();
  const match = normalized.match(INDONESIA_ALIAS_PATTERN);
  return match ? `appl-${match[1]}@${match[2]}` : normalized;
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  reader.releaseLock();
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function bytesToString(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function splitHeadersBody(raw: string): { headers: string; body: string } {
  const idx = raw.search(/\r?\n\r?\n/);
  if (idx === -1) return { headers: raw, body: "" };
  const sep = raw.startsWith("\r\n", idx) || raw[idx] === "\r" ? 4 : 2;
  return { headers: raw.slice(0, idx), body: raw.slice(idx + sep) };
}

function parseHeaderBlock(block: string): Record<string, string> {
  // unfold continuation lines per RFC 822 §3.1.1
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  const out: Record<string, string> = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!HEADERS_OF_INTEREST.includes(name)) continue;
    // collapse multiple Received headers under one key
    if (out[name]) {
      out[name] = `${out[name]}\n${value}`;
    } else {
      out[name] = value;
    }
  }
  return out;
}

function parseSpamScore(headers: Record<string, string>): number | null {
  const raw = headers["x-spam-score"];
  if (!raw) return null;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

export async function parseMessage(rawBytes: Uint8Array): Promise<ParsedMessage> {
  const rawText = bytesToString(rawBytes);
  const { headers: headerBlock } = splitHeadersBody(rawText);
  const headers = parseHeaderBlock(headerBlock);
  const parsed = await PostalMime.parse(rawBytes);
  return {
    text: parsed.text?.trim() || null,
    html: parsed.html?.trim() || null,
    headers,
    messageId: parsed.messageId ?? headers["message-id"] ?? null,
    subject: parsed.subject ?? headers["subject"] ?? null,
    spamScore: parseSpamScore(headers),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 32_768;
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function supabaseHeaders(env: Env): Record<string, string> {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  };
}

async function insertRow(
  env: Env,
  row: Record<string, unknown>,
): Promise<InsertedEmailRow> {
  const url = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/inbound_email`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...supabaseHeaders(env),
      Prefer: "return=representation",
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`inbound_email insert failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as InsertedEmailRow[];
  if (!rows[0]?.id) throw new Error("inbound_email insert returned no row id");
  return rows[0];
}

async function updateInboundEmail(
  env: Env,
  id: string,
  values: Record<string, unknown>,
): Promise<void> {
  const url = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/inbound_email?id=eq.${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...supabaseHeaders(env),
      Prefer: "return=minimal",
    },
    body: JSON.stringify(values),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`inbound_email update failed: ${res.status} ${detail}`);
  }
}

interface ForwardingDestination {
  email: string | null;
  reason: "authorized" | "missing_profile_email" | "consent_required";
}

interface AliasOwner {
  id: string;
  email: string | null;
}

function isMissingApplicationAliasSchema(status: number, detail: string): boolean {
  const normalized = detail.toLowerCase();
  return (status === 400 || status === 404) && (
    normalized.includes("application_inbox_aliases") &&
    (normalized.includes("schema cache") || normalized.includes("does not exist") || normalized.includes("could not find"))
  );
}

async function loadAliasOwner(env: Env, alias: string): Promise<AliasOwner | null> {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const profileAlias = applicantProfileAlias(alias);
  const headers = supabaseHeaders(env);
  const applicationAliasUrl = `${base}/rest/v1/application_inbox_aliases?alias=eq.${encodeURIComponent(profileAlias)}&select=applicant_id,retired_at&limit=1`;
  const applicationAliasRes = await fetch(applicationAliasUrl, { method: "GET", headers });
  if (applicationAliasRes.ok) {
    const rows = (await applicationAliasRes.json()) as Array<{
      applicant_id: string;
      retired_at: string | null;
    }>;
    const applicationAlias = rows[0];
    if (applicationAlias?.applicant_id && applicationAlias.retired_at === null) {
      const profileUrl = `${base}/rest/v1/applicant_profiles?id=eq.${encodeURIComponent(applicationAlias.applicant_id)}&select=id,email&limit=1`;
      const profileRes = await fetch(profileUrl, { method: "GET", headers });
      if (!profileRes.ok) {
        const detail = await profileRes.text();
        throw new Error(`application alias owner lookup failed: ${profileRes.status} ${detail}`);
      }
      const profiles = (await profileRes.json()) as AliasOwner[];
      return profiles[0] ?? null;
    }
    if (applicationAlias?.retired_at) return null;
  } else {
    const detail = await applicationAliasRes.text();
    if (!isMissingApplicationAliasSchema(applicationAliasRes.status, detail)) {
      throw new Error(`application alias lookup failed: ${applicationAliasRes.status} ${detail}`);
    }
  }

  const url = `${base}/rest/v1/applicant_profiles?inbox_alias=eq.${encodeURIComponent(profileAlias)}&select=id,email&limit=1`;
  const res = await fetch(url, { method: "GET", headers });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`alias owner lookup failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as AliasOwner[];
  return rows[0] ?? null;
}

async function loadForwardingDestination(
  env: Env,
  alias: string,
): Promise<ForwardingDestination> {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const owner = await loadAliasOwner(env, alias);
  const email = owner?.email?.trim().toLowerCase() || null;
  if (!owner?.id || !email) {
    return { email: null, reason: "missing_profile_email" };
  }

  const accountConsentQuery = [
    `applicant_id=eq.${encodeURIComponent(owner.id)}`,
    `doc_kind=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_TYPE)}`,
    `doc_version=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_VERSION)}`,
    "select=id",
    "limit=1",
  ].join("&");
  const accountConsentRes = await fetch(
    `${base}/rest/v1/consent_event?${accountConsentQuery}`,
    {
      method: "GET",
      headers: supabaseHeaders(env),
    },
  );
  if (!accountConsentRes.ok) {
    const detail = await accountConsentRes.text();
    throw new Error(
      `account forwarding consent lookup failed: ${accountConsentRes.status} ${detail}`,
    );
  }
  const accountConsents = (await accountConsentRes.json()) as Array<{ id: string }>;
  if (accountConsents.length > 0) {
    return { email, reason: "authorized" };
  }

  // Compatibility for applicants who accepted forwarding on an application
  // before authorization became account-wide.
  const consentQuery = [
    `applicant_id=eq.${encodeURIComponent(owner.id)}`,
    `consent_type=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_TYPE)}`,
    `version=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_VERSION)}`,
    `document_hash=eq.${encodeURIComponent(EMAIL_FORWARDING_DOCUMENT_HASH)}`,
    "accepted=eq.true",
    "select=id",
    "limit=1",
  ].join("&");
  const consentRes = await fetch(`${base}/rest/v1/consent_events?${consentQuery}`, {
    method: "GET",
    headers: supabaseHeaders(env),
  });
  if (!consentRes.ok) {
    const detail = await consentRes.text();
    throw new Error(`forwarding consent lookup failed: ${consentRes.status} ${detail}`);
  }
  const consents = (await consentRes.json()) as Array<{ id: string }>;
  if (consents.length > 0) {
    return { email, reason: "authorized" };
  }

  // The applicant portal historically stored the same accepted consent in
  // `consent_event`. Submission runners already accept that record so the
  // email worker must do the same; otherwise the runner can consume an alias
  // OTP while forwarding incorrectly fails closed as `consent_required`.
  const legacyConsentQuery = [
    `applicant_id=eq.${encodeURIComponent(owner.id)}`,
    `doc_kind=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_TYPE)}`,
    `doc_version=eq.${encodeURIComponent(EMAIL_FORWARDING_CONSENT_VERSION)}`,
    "select=id",
    "limit=1",
  ].join("&");
  const legacyConsentRes = await fetch(`${base}/rest/v1/consent_event?${legacyConsentQuery}`, {
    method: "GET",
    headers: supabaseHeaders(env),
  });
  if (!legacyConsentRes.ok) {
    const detail = await legacyConsentRes.text();
    throw new Error(
      `legacy forwarding consent lookup failed: ${legacyConsentRes.status} ${detail}`,
    );
  }
  const legacyConsents = (await legacyConsentRes.json()) as Array<{ id: string }>;
  return legacyConsents.length > 0
    ? { email, reason: "authorized" }
    : { email: null, reason: "consent_required" };
}

async function skipForwarding(
  env: Env,
  row: InsertedEmailRow,
  reason: ForwardingDestination["reason"] | "identical_destination",
): Promise<void> {
  await updateInboundEmail(env, row.id, {
    forwarding_status: "skipped",
    forwarded_to: null,
    forwarding_error: reason,
    forwarding_attempts: row.forwarding_attempts,
  });
}

async function sendForwardedEmail(
  env: Env,
  row: InsertedEmailRow,
  rawBytes?: Uint8Array,
): Promise<void> {
  if (!env.RESEND_API_KEY?.trim()) {
    throw new Error("RESEND_API_KEY is not configured");
  }
  const forwarding = await loadForwardingDestination(env, row.to_addr);
  const destination = forwarding.email;
  if (!destination) {
    await skipForwarding(env, row, forwarding.reason);
    return;
  }
  if (destination === row.to_addr) {
    await skipForwarding(env, row, "identical_destination");
    return;
  }
  if (!rawBytes && !row.html && !row.text) {
    throw new Error("forwarding source body is unavailable");
  }

  // Only the attachment path needs a footer. Retries without the raw bytes
  // (scheduled re-sends) carry the stored body and need no extra explanation.
  const archiveNotice = rawBytes
    ? "完整原始邮件已作为 <code>official-message.eml</code> 附件保留，内含官方 QR、PDF 或其他附件。"
    : null;
  const html = `
    <p>此邮件由 VIZA 申请专属邮箱自动接收并转发。</p>
    <p><strong>官方发件人：</strong> ${escapeHtml(row.from_addr)}</p>
    <hr />
    ${row.html || `<pre style="white-space:pre-wrap">${escapeHtml(row.text ?? "")}</pre>`}
    ${archiveNotice ? `<hr />\n    <p>${archiveNotice}</p>` : ""}
  `;
  const text = [
    "此邮件由 VIZA 申请专属邮箱自动接收并转发。",
    `官方发件人：${row.from_addr}`,
    "",
    row.text ?? "",
    ...(rawBytes ? ["", "完整原始邮件已作为 official-message.eml 附件保留。"] : []),
  ].join("\n");
  const attachments = rawBytes
    ? [
        {
          filename: "official-message.eml",
          content: bytesToBase64(rawBytes),
        },
      ]
    : undefined;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `viza-alias-forward-${row.id}`,
    },
    body: JSON.stringify({
      from: env.INBOX_FORWARD_FROM?.trim() || "VIZA <noreply@viza.it.com>",
      to: [destination],
      subject: row.subject ? `[VIZA 转发] ${row.subject}` : "[VIZA 转发] 官方申请邮件",
      html,
      text,
      ...(attachments ? { attachments } : {}),
      tags: [
        { name: "source", value: "alias_forward" },
        { name: "inbound_email_id", value: row.id },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Resend forward failed: ${res.status} ${detail.slice(0, 300)}`);
  }

  await updateInboundEmail(env, row.id, {
    forwarding_status: "sent",
    forwarded_to: destination,
    forwarded_at: new Date().toISOString(),
    forwarding_attempts: row.forwarding_attempts + 1,
    forwarding_error: null,
  });
}

async function forwardOriginalEmail(
  env: Env,
  row: InsertedEmailRow,
  message: CfEmailMessage,
): Promise<void> {
  const forwarding = await loadForwardingDestination(env, row.to_addr);
  const destination = forwarding.email;
  if (!destination) {
    await skipForwarding(env, row, forwarding.reason);
    return;
  }
  if (destination === row.to_addr) {
    await skipForwarding(env, row, "identical_destination");
    return;
  }

  // Cloudflare forwards the original RFC 822 message, preserving the official
  // sender, QR, PDF, inline images, and all MIME attachments.
  await message.forward(destination);
  await updateInboundEmail(env, row.id, {
    forwarding_status: "sent",
    forwarded_to: destination,
    forwarded_at: new Date().toISOString(),
    forwarding_attempts: row.forwarding_attempts + 1,
    forwarding_error: null,
  });
}

async function recordForwardFailure(
  env: Env,
  row: InsertedEmailRow,
  error: unknown,
): Promise<void> {
  const detail = error instanceof Error ? error.message : String(error);
  await updateInboundEmail(env, row.id, {
    forwarding_status: "failed",
    forwarding_attempts: row.forwarding_attempts + 1,
    forwarding_error: detail.slice(0, 500),
  });
  console.error(`[viza-email-worker] alias forward failed for ${row.id}: ${detail}`);
}

async function loadPendingForwards(env: Env): Promise<InsertedEmailRow[]> {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const select = [
    "id",
    "to_addr",
    "from_addr",
    "subject",
    "text",
    "html",
    "r2_key",
    "forwarding_attempts",
  ].join(",");
  const url = `${base}/rest/v1/inbound_email?select=${select}&forwarding_status=in.(pending,failed)&forwarding_attempts=lt.5&quarantined=eq.false&order=received_at.asc&limit=25`;
  const res = await fetch(url, {
    method: "GET",
    headers: supabaseHeaders(env),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`pending alias forward query failed: ${res.status} ${detail}`);
  }
  return (await res.json()) as InsertedEmailRow[];
}

async function retryPendingForwards(env: Env): Promise<void> {
  if (!env.RESEND_API_KEY?.trim()) return;
  const rows = await loadPendingForwards(env);
  for (const row of rows) {
    try {
      let rawBytes: Uint8Array | undefined;
      if (env.INBOX_BODIES && row.r2_key) {
        const object = await env.INBOX_BODIES.get(row.r2_key);
        if (object) {
          rawBytes = new Uint8Array(await object.arrayBuffer());
        }
      }
      await sendForwardedEmail(env, row, rawBytes);
    } catch (error) {
      await recordForwardFailure(env, row, error);
    }
  }
}

async function aliasIsActive(env: Env, toAddr: string): Promise<boolean> {
  const profileAlias = applicantProfileAlias(toAddr);
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const applicationAliasUrl = `${base}/rest/v1/application_inbox_aliases?alias=eq.${encodeURIComponent(profileAlias)}&select=retired_at&limit=1`;
  const applicationAliasRes = await fetch(applicationAliasUrl, {
    method: "GET",
    headers: supabaseHeaders(env),
  });
  if (applicationAliasRes.ok) {
    const aliases = (await applicationAliasRes.json()) as Array<{ retired_at: string | null }>;
    if (aliases.length > 0) return aliases[0].retired_at === null;
  } else {
    const detail = await applicationAliasRes.text();
    if (!isMissingApplicationAliasSchema(applicationAliasRes.status, detail)) {
      return true;
    }
  }

  const url = `${base}/rest/v1/applicant_profiles?inbox_alias=eq.${encodeURIComponent(profileAlias)}&select=inbox_alias_retired_at&limit=1`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) {
    // Fail open on a transient lookup error — better to record the
    // message than to bounce a real applicant's mail.
    return true;
  }
  const rows = (await res.json()) as Array<{ inbox_alias_retired_at: string | null }>;
  if (rows.length === 0) {
    // Unknown alias; the applicant_profiles row has not been minted yet.
    // Default-allow so we don't lose mail during the assignment race.
    return true;
  }
  return rows[0].inbox_alias_retired_at === null;
}

export default {
  async email(message: CfEmailMessage, env: Env): Promise<void> {
    const inlineCap = Number.parseInt(env.INLINE_BODY_MAX_BYTES ?? "", 10) ||
      1_048_576;
    const maxRawBytes = Number.parseInt(env.MAX_RAW_BYTES ?? "", 10) ||
      26_214_400; // 25 MB
    const spamQuarantineThreshold =
      Number.parseFloat(env.SPAM_SCORE_QUARANTINE ?? "") || 5;
    const toAddr = message.to.toLowerCase();

    // Hard reject oversized messages before reading the body. Cloudflare
    // surfaces rawSize on the message envelope so we don't have to drain
    // the stream first.
    if (message.rawSize > maxRawBytes) {
      throw new Error(
        `[viza-email-worker] reject oversized message ${message.rawSize}B > ${maxRawBytes}B from=${message.from} to=${toAddr}`,
      );
    }

    if (!(await aliasIsActive(env, toAddr))) {
      throw new Error(
        `[viza-email-worker] reject retired alias ${toAddr} from=${message.from}`,
      );
    }

    const rawBytes = await readAll(message.raw);
    const parsed = await parseMessage(rawBytes);

    let r2Key: string | null = null;
    let inlineText: string | null = parsed.text;
    let inlineHtml: string | null = parsed.html;

    // Production binds R2 so delayed retries retain the complete MIME message.
    // Keeping this guard also makes local parser/worker tests straightforward.
    if (env.INBOX_BODIES) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      r2Key =
        `inbound/${toAddr}/${stamp}-${parsed.messageId ?? crypto.randomUUID()}.eml`;
      await env.INBOX_BODIES.put(r2Key, rawBytes, {
        httpMetadata: { contentType: "message/rfc822" },
      });
    }

    if (rawBytes.byteLength > inlineCap) {
      inlineText = null;
      inlineHtml = null;
    }

    const quarantined =
      parsed.spamScore !== null && parsed.spamScore >= spamQuarantineThreshold;

    const inserted = await insertRow(env, {
      to_addr: toAddr,
      from_addr: message.from,
      subject: parsed.subject,
      message_id: parsed.messageId,
      text: inlineText,
      html: inlineHtml,
      headers: parsed.headers,
      raw_size: message.rawSize,
      r2_key: r2Key,
      spam_score: parsed.spamScore,
      quarantined,
      rejection_reason: quarantined
        ? `spam_score>=${spamQuarantineThreshold}`
        : null,
      received_at: new Date().toISOString(),
      processed: false,
      forwarding_status: quarantined ? "skipped" : "pending",
      forwarding_attempts: 0,
    });
    if (!quarantined) {
      try {
        await forwardOriginalEmail(env, inserted, message);
      } catch (nativeError) {
        try {
          // A destination can lose Cloudflare verification independently of
          // the applicant's VIZA consent. Use the already-buffered original
          // message immediately so the applicant still receives the complete
          // official MIME message while it is available in this invocation.
          await sendForwardedEmail(env, inserted, rawBytes);
        } catch (fallbackError) {
          const nativeMessage = nativeError instanceof Error ? nativeError.message : String(nativeError);
          const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          // Keep SMTP delivery successful. The scheduled handler retries from
          // R2 (or the safely stored inline body for legacy rows).
          await recordForwardFailure(
            env,
            inserted,
            new Error(`native forward failed: ${nativeMessage}; resend fallback failed: ${fallbackMessage}`),
          );
        }
      }
    }
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(retryPendingForwards(env));
  },
};
