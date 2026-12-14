import { supabase } from "../supabase";
import { sendAlert } from "../alerts/dispatch";
import {
  emitConcurrencyMetric,
  emitRunnerMetric,
  type ConcurrencyMetricInput,
} from "../metrics/emit";
import {
  RunnerJobOwnershipLostError,
  type RunnerExecutionContext,
} from "./execution-context.js";
import { NeedsHumanError, sanitizeRunnerError } from "./types.js";
import { releaseInFlightApplicationAfterTerminalRunnerFailure } from "./release-stuck-application.js";
import { withRunProgress } from "../run-progress.js";
import { reportRunnerJobProgress } from "./runner-job-progress.js";

export { RunnerJobOwnershipLostError } from "./execution-context.js";
export type { RunnerExecutionContext } from "./execution-context.js";

/**
 * A non-empty RPC payload that does not match the lifecycle contract is a
 * schema/protocol failure, not an empty queue or an ownership miss. Keeping
 * this distinction visible prevents a malformed response from silently
 * stopping a worker drain.
 */
export class RunnerPoolRpcSchemaError extends Error {
  readonly code = "runner_pool_rpc_schema_error" as const;

  constructor(message: string) {
    super(message);
    this.name = "RunnerPoolRpcSchemaError";
  }
}

/**
 * runner_job consumer (INFRA-002).
 *
 * Postgres-backed FIFO claimed through one service-role-only RPC using
 * database locks and `SKIP LOCKED`. Each tick:
 *   1. recover expired leases and claim the oldest eligible typed flow.
 *   2. mark `status='running'`, set leased_by + leased_until.
 *   3. invoke the per-country `runOne(applicationId)` handler.
 *   4. on success → status='succeeded'; on failure with retries left
 *      → back to 'queued' + bump attempts; otherwise 'failed' or
 *      'dead_letter'.
 *
 * The Cloudflare Queues / BullMQ swap path is documented in
 * docs/infra/queue.md. The contract here (claim + lease + status
 * write-back) survives the transport change unchanged.
 */

export interface RunnerJob {
  id: string;
  application_id: string;
  country: string;
  flow_key: string | null;
  attempts: number;
  max_attempts: number;
  correlation_id: string | null;
  metadata: Record<string, unknown> | null;
}

export interface RunnerJobFailureTransition {
  update: {
    status: "queued" | "failed" | "needs_human";
    attempts: number;
    last_error: string;
    finished_at: string | null;
    leased_by: null;
    leased_until: null;
    available_at?: string;
  };
  retryDelayMs: number | null;
  exhausted: boolean;
  needsHuman: boolean;
}

export interface ClaimOpts {
  /** Stable id for this worker instance — lands in leased_by. */
  workerId: string;
  /** Lease duration in ms. Default 15 minutes. */
  leaseMs?: number;
  /** Restrict to a country bucket. Omit to claim across all countries. */
  country?: string;
  /** Test/runtime I/O boundary override. */
  client?: RunnerPoolClient;
}

const DEFAULT_LEASE_MS = 15 * 60 * 1000;
const DEFAULT_TRANSIENT_CLAIM_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000, 8_000] as const;

export function isTransientRunnerClaimLockError(error: unknown): boolean {
  return error instanceof Error
    && /could not obtain lock on row in relation ["']?applications["']?/i.test(error.message);
}

async function waitForClaimRetry(delayMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (delayMs <= 0) {
    await Promise.resolve();
    return !signal?.aborted;
  }

  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, delayMs);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isRunnerJobOwnershipLost(
  error: unknown,
): error is RunnerJobOwnershipLostError {
  return (
    error instanceof RunnerJobOwnershipLostError ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "runner_job_ownership_lost")
  );
}

/**
 * Atomically claim the next queued job through claim_runner_pool_job.
 */
export async function claimNextJob(opts: ClaimOpts): Promise<RunnerJob | null> {
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  if (opts.country) {
    throw new Error(
      "Country-scoped claims are disabled for the shared runner pool. " +
        "Start the retained rollback image instead of mixing claim transports.",
    );
  }

  const client = opts.client ?? defaultClient;
  const { data, error } = await client.rpc("claim_runner_pool_job", {
    p_worker_id: opts.workerId,
    p_lease_ms: leaseMs,
    p_require_slot: Boolean(process.env.FLY_MACHINE_ID),
  });
  if (error) {
    throw new Error(`runner pool claim RPC: ${error.message}`);
  }
  return parseClaimedRunnerJob(data);
}

export interface RunnerPoolRpcResult {
  data: unknown;
  error: { message: string } | null;
}

export interface RunnerPoolQuery {
  update(values: Record<string, unknown>): RunnerPoolQuery;
  eq(column: string, value: unknown): RunnerPoolQuery;
  gt(column: string, value: unknown): RunnerPoolQuery;
  select(columns: string): RunnerPoolQuery;
  maybeSingle(): Promise<RunnerPoolRpcResult>;
}

export interface RunnerPoolClient {
  rpc(name: string, args: Record<string, unknown>): Promise<RunnerPoolRpcResult>;
  /** Retained for compatibility with callers that still inspect the queue. */
  from?: (table: string) => RunnerPoolQuery;
}

export interface RunnerQueueDependencies {
  client?: RunnerPoolClient;
}

const defaultClient = supabase as unknown as RunnerPoolClient;

const ACTIVE_POOL_FLOW_COUNTRIES = {
  vn_prearrival: "vietnam",
  sgac: "singapore",
  mdac: "malaysia",
  tdac: "thailand",
  kr_arrival_card: "south_korea",
  kr_eform: "south_korea",
  tw_entry_permit: "taiwan",
  jp_vjw: "japan",
  ke_eta: "kenya",
} as const;

const ACTIVE_POOL_COUNTRIES = new Set<string>(Object.values(ACTIVE_POOL_FLOW_COUNTRIES));

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value);
}

function asRpcRow(data: unknown, operation: string): Record<string, unknown> | null {
  if (data === null || data === undefined) return null;
  let row: unknown = data;
  if (Array.isArray(data)) {
    if (data.length === 0) return null;
    if (data.length !== 1) {
      throw new RunnerPoolRpcSchemaError(
        `${operation} RPC returned ${data.length} rows; expected at most one`,
      );
    }
    row = data[0];
  }
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new RunnerPoolRpcSchemaError(`${operation} RPC returned a malformed row`);
  }
  return row as Record<string, unknown>;
}

function parseClaimedRunnerJob(data: unknown): RunnerJob | null {
  const row = asRpcRow(data, "claim_runner_pool_job");
  if (!row) return null;
  if (
    !isNonBlankString(row.id)
    || !isNonBlankString(row.application_id)
    || !isNonBlankString(row.country)
    || !isNonBlankString(row.flow_key)
    || !isInteger(row.attempts)
    || !isInteger(row.max_attempts)
  ) {
    throw new RunnerPoolRpcSchemaError("claim_runner_pool_job RPC returned an invalid job row");
  }
  if (row.attempts < 0 || row.max_attempts <= row.attempts) {
    throw new RunnerPoolRpcSchemaError("claim_runner_pool_job RPC returned invalid attempt bounds");
  }
  if (
    ACTIVE_POOL_FLOW_COUNTRIES[row.flow_key as keyof typeof ACTIVE_POOL_FLOW_COUNTRIES]
      !== row.country
  ) {
    throw new RunnerPoolRpcSchemaError(
      "claim_runner_pool_job RPC returned an unsupported country/flow tuple",
    );
  }
  if (row.correlation_id !== null && !isNonBlankString(row.correlation_id)) {
    throw new RunnerPoolRpcSchemaError(
      "claim_runner_pool_job RPC returned an invalid correlation_id",
    );
  }
  if (
    row.metadata !== null
    && (typeof row.metadata !== "object" || Array.isArray(row.metadata))
  ) {
    throw new RunnerPoolRpcSchemaError("claim_runner_pool_job RPC returned invalid metadata");
  }
  return row as unknown as RunnerJob;
}

function parseCompletedRunnerJob(data: unknown): {
  application_id: string;
  country: string;
  started_at: string | null;
} | null {
  const row = asRpcRow(data, "complete_runner_pool_job");
  if (
    !row
    || !isNonBlankString(row.application_id)
    || !isNonBlankString(row.country)
    || !ACTIVE_POOL_COUNTRIES.has(row.country)
    || (row.started_at !== null && typeof row.started_at !== "string")
  ) {
    if (!row) return null;
    throw new RunnerPoolRpcSchemaError(
      "complete_runner_pool_job RPC returned an invalid completion row",
    );
  }
  return row as {
    application_id: string;
    country: string;
    started_at: string | null;
  };
}

function parseFailedRunnerJob(data: unknown, expectedJobId: string): boolean {
  const row = asRpcRow(data, "fail_runner_pool_job");
  if (!row) return false;
  if (
    !isNonBlankString(expectedJobId)
    || !isNonBlankString(row.id)
    || row.id !== expectedJobId
    || (row.status !== "queued" && row.status !== "failed" && row.status !== "needs_human")
    || (row.available_at !== null && typeof row.available_at !== "string")
  ) {
    throw new RunnerPoolRpcSchemaError("fail_runner_pool_job RPC returned an invalid failure row");
  }
  return true;
}

export async function markSucceeded(
  jobId: string,
  workerId: string,
  client: RunnerPoolClient = defaultClient,
): Promise<void> {
  const finishedAt = new Date();
  // Deliberately omit p_now in production. PostgreSQL's clock_timestamp()
  // fences both the live lease predicate and the authoritative finish stamp.
  const { data, error } = await client.rpc("complete_runner_pool_job", {
    p_job_id: jobId,
    p_worker_id: workerId,
  });
  if (error) throw new Error(`runner_job complete RPC: ${error.message}`);
  const row = parseCompletedRunnerJob(data);
  if (!row) throw new RunnerJobOwnershipLostError();
  if (row.application_id && row.country) {
    const ttsSeconds = row.started_at
      ? Math.max(
          0,
          Math.round(
            (finishedAt.getTime() - Date.parse(row.started_at)) / 1000,
          ),
        )
      : null;
    void emitRunnerMetric({
      jobId,
      applicationId: row.application_id,
      country: row.country,
      success: true,
      timeToSubmitSeconds: ttsSeconds,
    });
  }
}

export async function markFailedWithRetry(
  job: RunnerJob,
  error: unknown,
  workerId: string,
  client: RunnerPoolClient = defaultClient,
): Promise<number | null> {
  const transition = planRunnerJobFailure(job, error);
  const retryAfterSeconds = transition.retryDelayMs === null
    ? 0
    : Math.ceil(transition.retryDelayMs / 1_000);
  const { data: updated, error: updErr } = await client.rpc("fail_runner_pool_job", {
    p_job_id: job.id,
    p_worker_id: workerId,
    p_status: transition.update.status,
    p_attempts: transition.update.attempts,
    p_last_error: transition.update.last_error,
    p_retry_after_seconds: retryAfterSeconds,
  });
  if (updErr) {
    throw new Error(`runner_job mark failed: ${updErr.message}`);
  }
  if (!parseFailedRunnerJob(updated, job.id)) throw new RunnerJobOwnershipLostError();
  if ((transition.exhausted || transition.needsHuman) && client === defaultClient) {
    // A runner that threw before writing an application result would leave
    // the application "in flight" and the applicant's form locked forever.
    void releaseInFlightApplicationAfterTerminalRunnerFailure(job)
      .then((outcome) => {
        if (outcome === "released") {
          console.log(`[runner-pool] released in-flight application after terminal job ${job.id.slice(0, 8)}`);
        }
      })
      .catch((releaseError: unknown) => {
        console.warn(
          `[runner-pool] could not release application after terminal job ${job.id.slice(0, 8)}: ${
            releaseError instanceof Error ? releaseError.message : String(releaseError)
          }`,
        );
      });
  }
  if (transition.exhausted) {
    // OPS-003: page on-call once retries are exhausted. Per-country
    // throttle absorbs portal-outage storms.
    void sendAlert({
      severity: "error",
      class: `runner.failed.${job.country}`,
      title: `Runner job failed (${job.country})`,
      body:
        `Job ${job.id.slice(0, 8)} hit max_attempts=${job.max_attempts}.\n` +
        `Last error: ${transition.update.last_error}`,
      jobId: job.id,
      applicationId: job.application_id,
    });
    // OPS-005: emit a failure metric so the success-rate KPI on
    // /admin/metrics reflects exhaustion as a hard fail.
    void emitRunnerMetric({
      jobId: job.id,
      applicationId: job.application_id,
      country: job.country,
      success: false,
      timeToSubmitSeconds: null,
    });
  }
  return transition.retryDelayMs;
}

/**
 * Produce the durable transition for a handler failure without weakening the
 * ownership-fenced RPC used to persist it. Applicant/operator checkpoints are
 * terminal and do not consume a retry; transient failures use bounded backoff.
 */
export function planRunnerJobFailure(
  job: RunnerJob,
  error: unknown,
  nowMs = Date.now(),
): RunnerJobFailureTransition {
  const message = sanitizeRunnerError(error).message;
  if (error instanceof NeedsHumanError) {
    return {
      update: {
        status: "needs_human",
        attempts: job.attempts,
        last_error: message,
        finished_at: new Date(nowMs).toISOString(),
        leased_by: null,
        leased_until: null,
      },
      retryDelayMs: null,
      exhausted: false,
      needsHuman: true,
    };
  }

  const attempts = job.attempts + 1;
  const exhausted = attempts >= job.max_attempts;
  const retryDelayMs = Math.min(300, 15 * attempts) * 1_000;
  const update: RunnerJobFailureTransition["update"] = {
    status: exhausted ? "failed" : "queued",
    attempts,
    last_error: message,
    finished_at: exhausted ? new Date(nowMs).toISOString() : null,
    leased_by: null,
    leased_until: null,
  };
  if (!exhausted) update.available_at = new Date(nowMs + retryDelayMs).toISOString();
  return {
    update,
    retryDelayMs: exhausted ? null : retryDelayMs,
    exhausted,
    needsHuman: false,
  };
}

export type JobHandler = (
  job: RunnerJob,
  execution: RunnerExecutionContext,
) => Promise<void>;

export interface DrainOpts {
  /** Stable id for this worker instance — lands in leased_by. */
  workerId: string;
  /** Job handler invoked for each atomically claimed row. */
  handler: JobHandler;
  /** Stop before the next claim when the process is shutting down. */
  signal?: AbortSignal;
  /** Lease duration in ms. Default 15 minutes. */
  leaseMs?: number;
  /** Override the heartbeat period for tests; defaults to one minute. */
  renewEveryMs?: number;
  /** Bounded retry delays for transient application-row lock conflicts. */
  claimLockRetryDelaysMs?: readonly number[];
  /** Runtime I/O overrides for executable worker tests. */
  dependencies?: RunnerQueueDependencies;
  onJobStart?: (job: RunnerJob) => void;
  onJobFinish?: (job: RunnerJob) => void;
  onClaimHealthy?: () => void;
  onClaimError?: (error: unknown) => void;
  /** Best-effort operational claim telemetry override for tests/runtime. */
  emitClaimMetric?: (metric: ConcurrencyMetricInput) => Promise<void> | void;
  /** Schedule one local wake for a retry made available in the future. */
  onRetryScheduled?: (delayMs: number) => void;
}

export interface DrainResult {
  jobsProcessed: number;
  stoppedBecause: "empty" | "aborted" | "claim_error";
}

function recordClaimMetric(
  opts: DrainOpts,
  metric: ConcurrencyMetricInput,
): void {
  try {
    const result = opts.emitClaimMetric
      ? opts.emitClaimMetric(metric)
      : emitConcurrencyMetric(metric);
    void Promise.resolve(result).catch((error: unknown) => {
      // Telemetry is deliberately non-blocking and cannot affect queue state.
      console.error(
        `[metrics] claim metric callback failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  } catch (error) {
    console.error(
      `[metrics] claim metric callback failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function renewJobLease(
  jobId: string,
  workerId: string,
  leaseMs: number,
  client: RunnerPoolClient = defaultClient,
): Promise<{ leasedUntil: Date; roundTripMs: number }> {
  const startedAt = Date.now();
  const { data, error } = await client.rpc("renew_runner_pool_job", {
    p_job_id: jobId,
    p_worker_id: workerId,
    p_lease_ms: leaseMs,
  });
  if (error) throw new Error(`runner_job lease renewal: ${error.message}`);
  const row = asRpcRow(data, "renew_runner_pool_job");
  if (!row || typeof row.leased_until !== "string") {
    throw new RunnerJobOwnershipLostError();
  }
  const leasedUntilMs = Date.parse(row.leased_until);
  if (!Number.isFinite(leasedUntilMs)) {
    throw new RunnerJobOwnershipLostError("runner job renewal returned an invalid lease timestamp");
  }
  return {
    leasedUntil: new Date(leasedUntilMs),
    roundTripMs: Math.max(0, Date.now() - startedAt),
  };
}

/**
 * Drain the runner_job queue once, claiming until the database reports that
 * no eligible row remains. Only the exact transient application-row lock
 * conflict is retried locally with a bounded backoff; other claim failures
 * still stop immediately. A single caller owns the coalescing promise in
 * index.ts, so concurrent endpoint wakes never create duplicate consumers.
 */
export async function drainAndRun(opts: DrainOpts): Promise<DrainResult> {
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  const client = opts.dependencies?.client ?? defaultClient;
  const claimLockRetryDelaysMs =
    opts.claimLockRetryDelaysMs ?? DEFAULT_TRANSIENT_CLAIM_RETRY_DELAYS_MS;
  let jobsProcessed = 0;
  let transientClaimRetryCount = 0;

  for (;;) {
    if (opts.signal?.aborted) {
      return { jobsProcessed, stoppedBecause: "aborted" };
    }

    let job: RunnerJob | null;
    let claimRoundTripMs = 0;
    const claimStartedAt = Date.now();
    try {
      job = await claimNextJob({ workerId: opts.workerId, leaseMs, client });
      claimRoundTripMs = Math.max(0, Date.now() - claimStartedAt);
      recordClaimMetric(opts, {
        eventType: "claim",
        outcome: job ? "claimed" : "empty",
        durationMs: claimRoundTripMs,
        country: job?.country ?? null,
        machineKind: process.env.RUNNER_MACHINE_KIND?.trim() || null,
      });
      opts.onClaimHealthy?.();
      transientClaimRetryCount = 0;
    } catch (error) {
      claimRoundTripMs = Math.max(0, Date.now() - claimStartedAt);
      recordClaimMetric(opts, {
        eventType: "claim",
        outcome: "error",
        durationMs: claimRoundTripMs,
        machineKind: process.env.RUNNER_MACHINE_KIND?.trim() || null,
      });
      if (
        isTransientRunnerClaimLockError(error)
        && transientClaimRetryCount < claimLockRetryDelaysMs.length
      ) {
        const delayMs = Math.max(0, claimLockRetryDelaysMs[transientClaimRetryCount] ?? 0);
        transientClaimRetryCount += 1;
        console.warn(
          `[queue] runner_job claim hit an application row lock; retrying `
          + `attempt=${transientClaimRetryCount}/${claimLockRetryDelaysMs.length} delayMs=${delayMs}`,
        );
        if (!(await waitForClaimRetry(delayMs, opts.signal))) {
          return { jobsProcessed, stoppedBecause: "aborted" };
        }
        continue;
      }
      // Do not poll through an outage. The next explicit wake retries the
      // claim and avoids an idle worker repeatedly reading Supabase.
      console.error("[queue] runner_job claim failed", error);
      opts.onClaimError?.(error);
      return { jobsProcessed, stoppedBecause: "claim_error" };
    }

    if (!job) {
      return { jobsProcessed, stoppedBecause: "empty" };
    }

    jobsProcessed += 1;
    opts.onJobStart?.(job);
    let ownershipLost = false;
    let ownershipLostError: RunnerJobOwnershipLostError | null = null;
    let renewInFlight: Promise<void> | null = null;
    let renewalStopped = false;
    let expiryStopped = false;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();
    const markOwnershipLost = (error: unknown): void => {
      if (ownershipLost) return;
      ownershipLost = true;
      ownershipLostError = isRunnerJobOwnershipLost(error)
        ? error
        : new RunnerJobOwnershipLostError(
            error instanceof Error
              ? `runner job lease renewal failed: ${error.message}`
              : "runner job lease ownership was lost",
          );
      controller.abort(ownershipLostError);
    };
    const execution: RunnerExecutionContext = {
      jobId: job.id,
      workerId: opts.workerId,
      attempt: job.attempts + 1,
      signal: controller.signal,
      assertOwned: () => {
        if (ownershipLost || controller.signal.aborted) {
          throw ownershipLostError ?? new RunnerJobOwnershipLostError();
        }
      },
      checkpoint: () => {
        if (ownershipLost || controller.signal.aborted) {
          throw ownershipLostError ?? new RunnerJobOwnershipLostError();
        }
      },
    };
    const expiryLeadMs = Math.min(1_000, Math.floor(leaseMs / 10));
    const scheduleExpiry = (roundTripMs: number): void => {
      if (expiryStopped || ownershipLost) return;
      if (expiryTimer) clearTimeout(expiryTimer);
      // The DB RPC's lease starts at the server's clock. Subtract the full
      // observed round-trip plus a bounded safety margin locally so network
      // delay can only make us stop early, never act after the DB lease.
      // We intentionally do not subtract against `leased_until` here: the
      // claim/renew RPC grants exactly `leaseMs`, while a server timestamp
      // would introduce local-vs-DB wall-clock skew. The elapsed local
      // round-trip budget is the skew-independent conservative duration.
      const conservativeDelay =
        leaseMs - Math.max(0, roundTripMs) - expiryLeadMs;
      if (conservativeDelay <= 0) {
        // The observed claim/renewal round trip has already consumed the
        // conservative lease budget. Fence ownership in this call stack so
        // the handler cannot observe a live signal for one event-loop turn
        // (or a queued microtask) before a zero/one-millisecond timer fires.
        markOwnershipLost(new RunnerJobOwnershipLostError("runner job lease expired"));
        return;
      }
      expiryTimer = setTimeout(() => {
        if (expiryStopped) return;
        markOwnershipLost(new RunnerJobOwnershipLostError("runner job lease expired"));
      }, conservativeDelay);
      expiryTimer.unref?.();
    };
    const beginRenewal = (): void => {
      if (renewalStopped || renewInFlight || ownershipLost) return;
      renewInFlight = renewJobLease(job.id, opts.workerId, leaseMs, client)
        .then((renewal) => {
          scheduleExpiry(renewal.roundTripMs);
          opts.onClaimHealthy?.();
        })
        .catch((error) => {
          console.error(`[queue] job ${job.id} lease renewal failed`, error);
          opts.onClaimError?.(error);
          markOwnershipLost(error);
        })
        .finally(() => {
          renewInFlight = null;
        });
    };
    const renewEveryMs = Math.max(1, opts.renewEveryMs ?? 60_000);
    const leaseTimer = setInterval(beginRenewal, renewEveryMs);
    // Claim/renew latency is subtracted from the local lease timer. Abort a
    // small bounded margin early so delayed network responses cannot let the
    // handler reach an irreversible action after the database lease expires.
    scheduleExpiry(claimRoundTripMs);
    leaseTimer.unref?.();
    let handlerError: unknown = null;
    try {
      if (client === defaultClient) {
        await withRunProgress(
          (stage) => reportRunnerJobProgress(job.id, opts.workerId, stage),
          () => opts.handler(job, execution),
        );
      } else {
        await opts.handler(job, execution);
      }
    } catch (error) {
      handlerError = error;
    }

    // Stop scheduling new heartbeats as soon as handler execution returns.
    // Otherwise an interval tick can start a renewal while completion/failure
    // settlement is already in flight, creating a stale-owner write race.
    renewalStopped = true;
    expiryStopped = true;
    clearInterval(leaseTimer);
    if (expiryTimer) clearTimeout(expiryTimer);
    // A renewal may have crossed the handler's completion boundary. Capture
    // and await that last promise before deciding whether terminal settlement
    // is safe; `renewalStopped` also guards a callback already queued by the
    // event loop when clearInterval ran.
    const finalRenewal = renewInFlight;
    if (finalRenewal) {
      await finalRenewal;
    }

    if (!handlerError && !ownershipLost) {
      try {
        execution.assertOwned();
        await markSucceeded(job.id, opts.workerId, client);
      } catch (error) {
        handlerError = error;
        if (isRunnerJobOwnershipLost(error)) markOwnershipLost(error);
      }
    }

    try {
      if (handlerError) {
        console.error(`[queue] job ${job.id} failed`, handlerError);
        if (ownershipLost || isRunnerJobOwnershipLost(handlerError)) {
          console.warn(`[queue] job ${job.id} ownership lost; skipping fallback failure write`);
        } else {
          try {
            const retryDelayMs = await markFailedWithRetry(job, handlerError, opts.workerId, client);
            if (retryDelayMs !== null) opts.onRetryScheduled?.(retryDelayMs);
          } catch (markError) {
            if (isRunnerJobOwnershipLost(markError)) {
              console.warn(`[queue] job ${job.id} ownership lost; skipping alert/metric fallback`);
            } else {
              console.error("[queue] mark failed write failed", markError);
            }
          }
        }
      }
    } finally {
      if (expiryTimer) clearTimeout(expiryTimer);
      opts.onJobFinish?.(job);
    }
  }
}
