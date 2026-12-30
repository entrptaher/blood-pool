import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { JobRecord, JobState } from '../contract.js';
import type { WorkerInfo } from '../core/registry.js';
import { createJobStore } from '../core/store.js';
import type { Pool } from '../db/pool.js';
import type { JobStore, SubmitRequest } from '../ports.js';

export interface QueueOptions {
  /** Defaults to BP_API_URL or http://127.0.0.1:8080. */
  apiUrl?: string;
  headers?: Record<string, string>;
  /** An already migrated database. Ownership stays with the caller. */
  pool?: Pool;
  tenant?: string;
}

export interface RequestOptions {
  /** Cancels the caller's wait. An already submitted job may still run. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface AddOptions extends RequestOptions {
  /** Reuse the same key for retries of the same submission. */
  idempotencyKey?: string;
  maxAttempts?: number;
  priority?: number;
  runAfter?: string;
  codeVersion?: string;
}

export interface WaitOptions extends RequestOptions {
  pollIntervalMs?: number;
}

export class QueueError extends Error {
  override readonly name = 'QueueError';

  constructor(readonly code: 'conflict' | 'not_found' | 'http' | 'invalid_response', message: string, readonly status?: number) {
    super(message);
  }
}

/** Held jobs may still complete after an operator resolves the uncertain effect. */
export class JobStateError extends Error {
  override readonly name = 'JobStateError';

  constructor(readonly id: string, readonly state: 'held' | 'failed' | 'cancelled', readonly reason: string | null) {
    super(`Job ${id} is ${state}${reason ? ' (' + reason + ')' : ''}`);
  }
}

export function validateQueueName(name: string): string {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(name)) {
    throw new TypeError('Queue name must start with a letter or digit and contain 1–128 letters, digits, underscores or hyphens');
  }
  return name;
}

function nonempty(text: string, field: string) {
  if (typeof text !== 'string' || !text.trim() || text.includes('\0')) throw new TypeError(`Invalid ${field}`);
  return text;
}

function milliseconds(n: number, field: string) {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 31 - 1) throw new RangeError(`Invalid ${field}`);
  return n;
}

// One deadline spans the entire operation, including any in-flight database read.
// Direct store calls aren't cancellable. They can finish after the caller stops waiting.
async function bounded<T>(opts: RequestOptions, fallback: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  opts.signal?.throwIfAborted();
  const timeout = milliseconds(opts.timeoutMs ?? fallback, 'timeoutMs');
  const controller = new AbortController();
  const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(new DOMException('Queue operation timed out', 'TimeoutError')), timeout);
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([run(signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

type ReadJob = (signal: AbortSignal) => Promise<JobRecord>;

export class JobHandle<Data = unknown, Result = unknown> {
  constructor(readonly id: string, readonly name: string, readonly data: Data, private readonly read: ReadJob) {}

  getRecord(options: RequestOptions = {}) {
    return bounded(options, 10_000, this.read);
  }

  async getState(options?: RequestOptions): Promise<JobState> {
    return (await this.getRecord(options)).state;
  }

  /** Resolves to the output of a completed job. Defaults to a 60s deadline and 250ms polling. */
  async waitUntilFinished(options: WaitOptions = {}): Promise<Result> {
    const interval = milliseconds(options.pollIntervalMs ?? 250, 'pollIntervalMs');
    return bounded(options, 60_000, async signal => {
      for (;;) {
        signal.throwIfAborted();
        const job = await this.read(signal);
        switch (job.state) {
          case 'completed': return job.result as Result;
          case 'held':
          case 'failed':
          case 'cancelled': throw new JobStateError(this.id, job.state, job.terminal_reason);
          case 'pending':
          case 'running': await delay(interval, undefined, { signal }); break;
          default: throw new QueueError('invalid_response', 'Unrecognized job state');
        }
      }
    });
  }
}

export class Queue<Data = unknown, Result = unknown> {
  readonly name: string;
  private readonly tenant: string;
  private readonly store?: JobStore;
  private readonly base?: URL;
  private readonly headers: Headers;

  constructor(name: string, options: QueueOptions = {}) {
    this.name = validateQueueName(name);
    this.tenant = nonempty(options.tenant ?? 'default', 'tenant');
    this.headers = new Headers(options.headers);
    if (this.headers.has('idempotency-key')) throw new TypeError('Set idempotencyKey per submission');
    if (options.pool) {
      if (options.apiUrl !== undefined || options.headers !== undefined) throw new TypeError('Choose pool or HTTP options');
      this.store = createJobStore(options.pool);
    } else {
      this.base = new URL(options.apiUrl ?? process.env.BP_API_URL ?? 'http://127.0.0.1:8080');
      if (!['http:', 'https:'].includes(this.base.protocol) || this.base.search || this.base.hash) {
        throw new TypeError('Expected an HTTP(S) apiUrl without a query or fragment');
      }
      if (!this.base.pathname.endsWith('/')) this.base.pathname += '/';
    }
  }

  async add(name: string, data: Data, options: AddOptions = {}): Promise<JobHandle<Data, Result>> {
    nonempty(name, 'job name');
    for (const [field, n, min] of [['maxAttempts', options.maxAttempts, 1], ['priority', options.priority, -(2 ** 31)]] as const) {
      if (n !== undefined && (!Number.isInteger(n) || n < min || n >= 2 ** 31)) throw new RangeError(`Invalid ${field}`);
    }
    // Postgres keys are tenant-wide. Qualify by queue, then encode to an HTTP-safe fixed width.
    const key = options.idempotencyKey === undefined ? undefined
      : 'bp:' + this.name + ':' + createHash('sha256').update(nonempty(options.idempotencyKey, 'idempotencyKey')).digest('hex');
    const payload = JSON.parse(JSON.stringify({ name, data }));
    if (!Object.hasOwn(payload, 'data')) throw new TypeError('Job data must be JSON serializable');
    const request: SubmitRequest = {
      tenant: this.tenant, adapter: this.name, payload, priority: options.priority,
      max_attempts: options.maxAttempts, run_after: options.runAfter, code_version: options.codeVersion,
    };
    return bounded(options, 10_000, async signal => {
      let job: JobRecord | null;
      if (this.store) {
        const result = await this.store.submit({ ...request, submission_key: key });
        if (result.status === 'conflict') throw new QueueError('conflict', 'Submission key already used with different data');
        job = result.job;
      } else {
        job = await this.http<JobRecord>(signal, 'v1/jobs', request, key);
      }
      if (!job || !this.owns(job)) throw new QueueError('invalid_response', 'Unexpected queue or tenant in response');
      return this.handle(job);
    });
  }

  async getJob(id: string, options: RequestOptions = {}): Promise<JobHandle<Data, Result> | null> {
    nonempty(id, 'job ID');
    return bounded(options, 10_000, async signal => {
      const job = await this.lookup(id, signal);
      return job ? this.handle(job) : null;
    });
  }

  async workers(options: RequestOptions = {}): Promise<WorkerInfo[]> {
    return bounded(options, 10_000, async signal => {
      if (this.store) return this.store.listWorkers(this.name);
      const data = await this.http<{ workers: WorkerInfo[] }>(signal, 'v1/workers?queue=' + encodeURIComponent(this.name));
      if (!Array.isArray(data?.workers)) throw new QueueError('invalid_response', 'Missing workers in API response');
      return data.workers;
    });
  }

  private owns(job: JobRecord) {
    return job.adapter === this.name && job.tenant === this.tenant;
  }

  private async lookup(id: string, signal: AbortSignal) {
    if (id === '.' || id === '..') throw new TypeError('Invalid job ID');
    const job = this.store ? await this.store.getJob(id)
      : await this.http<JobRecord>(signal, 'v1/jobs/' + encodeURIComponent(id));
    return job && this.owns(job) && job.job_id === id ? job : null;
  }

  private handle(job: JobRecord) {
    const payload = job.payload as { name?: unknown; data?: Data } | null;
    if (!job.job_id || !payload || typeof payload.name !== 'string' || !Object.hasOwn(payload, 'data')) {
      throw new QueueError('invalid_response', 'Expected a Node SDK job with name and data');
    }
    return new JobHandle<Data, Result>(job.job_id, payload.name, payload.data as Data, async signal => {
      const fresh = await this.lookup(job.job_id, signal);
      if (!fresh) throw new QueueError('not_found', `Job ${job.job_id} not found`);
      return fresh;
    });
  }

  private async http<T>(signal: AbortSignal, path: string, request?: SubmitRequest, key?: string): Promise<T | null> {
    const headers = new Headers(this.headers);
    if (key) headers.set('idempotency-key', key);
    if (request) headers.set('content-type', 'application/json');
    const res = await fetch(new URL(path, this.base), {
      method: request ? 'POST' : 'GET', headers, signal, redirect: 'error',
      body: request && JSON.stringify(request),
    });
    const body = await res.json().catch(() => null) as (T & { error?: { message?: string } }) | null;
    if (path.startsWith('v1/jobs/') && res.status === 404) return null;
    if (!res.ok) throw new QueueError(res.status === 409 ? 'conflict' : 'http',
      body?.error?.message ?? 'Blood Pool HTTP ' + res.status, res.status);
    if (!body) throw new QueueError('invalid_response', 'Missing JSON in API response');
    return body;
  }
}
