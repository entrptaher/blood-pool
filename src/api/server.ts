/**
 * Operator-facing HTTP API on node:http. `effects` is the EffectStore (not the engine): the API
 * reads and resolves effects, it never performs them and never claims jobs.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JobState } from '../contract.js';
import { StoreError } from '../core/errors.js';
import type { EffectStore, JobFilter, JobStore, Sandbox } from '../ports.js';

const BODY_LIMIT = 1024 * 1024;
const JOB_STATES: readonly string[] = ['pending', 'running', 'held', 'completed', 'failed', 'cancelled'];
const INCLUDES = ['steps', 'effects', 'events'] as const;
type Include = (typeof INCLUDES)[number];

export interface ApiServerOptions {
  store: JobStore;
  /** The EffectStore: getEffect, listHeldEffects, resolveEffect. */
  effects: EffectStore;
  sandbox: Sandbox;
  port: number;
  host?: string;
}

export interface ApiServer {
  server: Server;
  start(): Promise<void>;
  stop(): Promise<void>;
  address(): AddressInfo | null;
  /** The bound port once started; the requested port before that. */
  readonly port: number;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const badRequest = (message: string) => new HttpError(400, 'bad_request', message);
const notFound = (message: string) => new HttpError(404, 'not_found', message);
const conflict = (message: string) => new HttpError(409, 'conflict', message);

export function createApiServer({ store, effects, sandbox, port, host }: ApiServerOptions): ApiServer {
  const server = createServer((req, res) => {
    req.on('error', () => undefined);
    handle(req, res).catch((error: unknown) => sendError(res, error));
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://bp.invalid');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';

    if (method === 'GET' && path === '/v1/health') {
      const [running, held] = await Promise.all([
        store.listJobs({ state: ['running'], limit: 1000 }),
        effects.listHeldEffects(1000),
      ]);
      return send(res, 200, { status: 'ok', jobs_running: running.length, held_effects: held.length });
    }
    if (method === 'GET' && path === '/v1/capabilities') {
      return send(res, 200, await sandbox.probe());
    }
    if (method === 'GET' && path === '/v1/workers') {
      return send(res, 200, { workers: await store.listWorkers(url.searchParams.get('queue') ?? undefined) });
    }
    if (path === '/v1/jobs') {
      if (method === 'POST') return submit(req, res);
      if (method === 'GET') return list(url, res);
    }
    const jobMatch = /^\/v1\/jobs\/([^/]+)$/.exec(path);
    if (method === 'GET' && jobMatch) {
      return getJob(decodeSegment(jobMatch[1]!), url, res);
    }
    const resolveMatch = /^\/v1\/effects\/(.+)\/resolve$/.exec(path);
    if (method === 'POST' && resolveMatch) {
      return resolve(decodeSegment(resolveMatch[1]!), req, res);
    }
    throw notFound(`no route for ${method} ${path}`);
  }

  async function submit(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw badRequest('the body must be a JSON object');
    }
    const fields = body as Record<string, unknown>;
    if (typeof fields.adapter !== 'string' || fields.adapter.length === 0) {
      throw badRequest('adapter must be a non-empty string');
    }
    if (!('payload' in fields)) throw badRequest('payload is required');
    for (const field of ['tenant', 'run_after', 'code_version'] as const) {
      if (fields[field] !== undefined && fields[field] !== null && typeof fields[field] !== 'string') {
        throw badRequest(`${field} must be a string`);
      }
    }
    if (fields.deadline !== undefined && fields.deadline !== null && typeof fields.deadline !== 'string') {
      throw badRequest('deadline must be a string or null');
    }
    for (const field of ['priority', 'max_attempts'] as const) {
      if (fields[field] !== undefined && typeof fields[field] !== 'number') {
        throw badRequest(`${field} must be a number`);
      }
    }
    const header = req.headers['idempotency-key'];
    const result = await store.submit({
      adapter: fields.adapter,
      payload: fields.payload,
      submission_key: typeof header === 'string' && header.length > 0 ? header : null,
      ...(fields.tenant !== undefined && { tenant: fields.tenant as string }),
      ...(fields.priority !== undefined && { priority: fields.priority as number }),
      ...(fields.max_attempts !== undefined && { max_attempts: fields.max_attempts as number }),
      ...(fields.run_after !== undefined && { run_after: fields.run_after as string }),
      ...(fields.deadline !== undefined && { deadline: fields.deadline as string | null }),
      ...(fields.code_version !== undefined && { code_version: fields.code_version as string | null }),
    });
    if (result.status === 'conflict') {
      return send(res, 409, {
        error: { code: 'conflict', message: 'the submission key already exists with a different payload' },
        job: result.job,
      });
    }
    send(res, result.status === 'created' ? 201 : 200, result.job);
  }

  async function getJob(jobId: string, url: URL, res: ServerResponse): Promise<void> {
    const job = await store.getJob(jobId);
    if (!job) throw notFound(`no job ${jobId}`);
    const include = new Set<Include>();
    for (const value of url.searchParams.getAll('include')) {
      for (const token of value.split(',').map((t) => t.trim()).filter(Boolean)) {
        if (!INCLUDES.includes(token as Include)) throw badRequest(`unknown include ${token}`);
        include.add(token as Include);
      }
    }
    const [steps, effectRows, events] = await Promise.all([
      include.has('steps') ? store.listSteps(jobId) : undefined,
      include.has('effects') ? effects.listEffects(jobId) : undefined,
      include.has('events') ? store.listEvents(jobId) : undefined,
    ]);
    send(res, 200, {
      ...job,
      ...(steps !== undefined && { steps }),
      ...(effectRows !== undefined && { effects: effectRows }),
      ...(events !== undefined && { events }),
    });
  }

  async function list(url: URL, res: ServerResponse): Promise<void> {
    const filter: JobFilter = {};
    const tenant = url.searchParams.get('tenant');
    if (tenant !== null) filter.tenant = tenant;
    const adapter = url.searchParams.get('adapter');
    if (adapter !== null) filter.adapter = adapter;
    const states = url.searchParams.getAll('state');
    if (states.length > 0) {
      for (const state of states) {
        if (!JOB_STATES.includes(state)) throw badRequest(`unknown state ${state}`);
      }
      filter.state = states as JobState[];
    }
    const limit = url.searchParams.get('limit');
    if (limit !== null) {
      const parsed = Number(limit);
      if (!Number.isInteger(parsed) || parsed < 0) throw badRequest('limit must be a non-negative integer');
      filter.limit = parsed;
    }
    const before = url.searchParams.get('before');
    if (before !== null) filter.before = before;
    send(res, 200, { jobs: await store.listJobs(filter) });
  }

  async function resolve(effectKey: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw badRequest('the body must be a JSON object');
    }
    const fields = body as Record<string, unknown>;
    if (fields.decision !== 'confirm' && fields.decision !== 'resend' && fields.decision !== 'abandon') {
      throw badRequest('decision must be confirm, resend or abandon');
    }
    if (typeof fields.reason !== 'string') throw badRequest('reason must be a string');
    if (typeof fields.operator !== 'string') throw badRequest('operator must be a string');
    const effect = await effects.getEffect(effectKey);
    if (!effect) throw notFound(`no effect ${effectKey}`);
    if (effect.state !== 'unknown') throw conflict(`effect ${effectKey} is ${effect.state}, not unknown`);
    const resolved = await effects.resolveEffect(effectKey, {
      decision: fields.decision,
      reason: fields.reason,
      operator: fields.operator,
      ...('receipt' in fields && { receipt: fields.receipt }),
    });
    send(res, 200, resolved);
  }

  return {
    server,
    start: () =>
      new Promise<void>((resolve, reject) => {
        if (server.listening) return resolve();
        server.once('error', reject);
        const ready = () => {
          server.removeListener('error', reject);
          resolve();
        };
        server.listen(port, host ?? '127.0.0.1', ready);
      }),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
    address: () => (server.address() as AddressInfo | null) ?? null,
    get port() {
      return (server.address() as AddressInfo | null)?.port ?? port;
    },
  };
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw badRequest(`malformed path segment ${segment}`);
  }
}

/** Reads at most 1 MiB; beyond that the request is answered 413 and the rest is drained. */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        settled = true;
        req.resume();
        reject(new HttpError(413, 'payload_too_large', 'the request body exceeds 1 MiB'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    req.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const text = await readBody(req);
  if (text.trim().length === 0) throw badRequest('the request body is empty');
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('the request body is not valid JSON');
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (status === 413) headers.connection = 'close';
  try {
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  } catch {
    res.destroy();
  }
}

function sendError(res: ServerResponse, error: unknown): void {
  if (error instanceof HttpError) {
    return send(res, error.status, { error: { code: error.code, message: error.message } });
  }
  if (error instanceof StoreError) {
    const status = error.code === 'bad_request' ? 400 : error.code === 'not_found' ? 404 : 409;
    return send(res, status, { error: { code: error.code, message: error.message } });
  }
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`api internal error: ${message}\n`);
  send(res, 500, { error: { code: 'internal', message } });
}