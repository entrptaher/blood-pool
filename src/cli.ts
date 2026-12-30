#!/usr/bin/env node
/**
 * `bp` — the operator CLI. Client subcommands talk to the API at BP_API_URL; migrate, worker and
 * api run local code. Exit codes: 0 success, 1 error response or runtime failure, 2 bad usage.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { createApiServer } from './api/server.js';
import { buildDrivers, ConfigError, loadManifests, PACKAGE_ROOT, readRuntimeEnv } from './api/config.js';
import { createEffectStore, createJobStore } from './core/store.js';
import { migrate } from './db/migrate.js';
import { closePool, createPool } from './db/pool.js';
import { createOlostepSandbox } from './sandbox/olostep.js';
import { createSandbox, requiredBoundaries } from './sandbox/index.js';

class UsageError extends Error {}
class CliError extends Error {}

const USAGE = `usage:
  bp submit --adapter <name> --payload <json|@file> [--tenant t] [--idempotency-key k] [--priority n]
  bp status <job-id> [--include steps,effects,events]
  bp list [--tenant t] [--state s] [--adapter a] [--limit n]
  bp steps <job-id> | bp effects <job-id> | bp events <job-id>
  bp resolve <effect-key> --decision confirm|resend|abandon --reason <text> --operator <name> [--receipt <json|@file>]
  bp capabilities
  bp workers [--queue name]
  bp local [--dir <data-directory>]
  bp migrate | bp worker | bp api [--node]
  --json on client commands and migrate prints machine-readable output`;

function parseArgs(args: string[], valueFlags: string[], boolFlags: string[] = ['json']) {
  const flags = new Map<string, string[]>();
  const positionals: string[] = [];
  const add = (name: string, value: string) => flags.set(name, [...(flags.get(name) ?? []), value]);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    let name = arg.slice(2);
    let value: string | undefined;
    const eq = name.indexOf('=');
    if (eq >= 0) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (boolFlags.includes(name)) {
      if (value !== undefined) throw new UsageError(`--${name} takes no value`);
      add(name, 'true');
    } else if (valueFlags.includes(name)) {
      if (value === undefined) {
        i += 1;
        value = args[i];
        if (value === undefined) throw new UsageError(`--${name} needs a value`);
      }
      add(name, value);
    } else {
      throw new UsageError(`unknown flag --${name}`);
    }
  }
  return { flags, positionals };
}

const flag = (flags: Map<string, string[]>, name: string): string | undefined => flags.get(name)?.at(-1);
const has = (flags: Map<string, string[]>, name: string) => flags.has(name);

function required(flags: Map<string, string[]>, name: string): string {
  const value = flag(flags, name);
  if (value === undefined) throw new UsageError(`--${name} is required`);
  return value;
}

function positional(positionals: string[], index: number, what: string): string {
  const value = positionals[index];
  if (value === undefined) throw new UsageError(`${what} is required`);
  return value;
}

function parseJsonArg(value: string, what: string): unknown {
  let text = value;
  if (value.startsWith('@')) {
    try {
      text = readFileSync(value.slice(1), 'utf8');
    } catch (error) {
      throw new UsageError(`cannot read ${what} file ${value.slice(1)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${what} is not valid JSON`);
  }
}

const out = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const jsonOut = (value: unknown): void => {
  out(JSON.stringify(value, null, 2));
};

/* ------------------------------------------------------------ API client */

const apiBase = () => (process.env.BP_API_URL ?? 'http://127.0.0.1:8080').replace(/\/+$/, '');

async function apiFetch(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
  let response: Response;
  try {
    response = await fetch(apiBase() + path, {
      method,
      headers: { 'content-type': 'application/json', ...(headers ?? {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new CliError(`cannot reach the API at ${apiBase()}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  if (response.status >= 400) {
    throw new CliError(json?.error?.message ?? `the API answered HTTP ${response.status}`);
  }
  return { status: response.status, json };
}

/* ------------------------------------------------------- client commands */

async function submit(args: string[]): Promise<void> {
  const { flags } = parseArgs(args, ['adapter', 'payload', 'tenant', 'idempotency-key', 'priority']);
  const adapter = required(flags, 'adapter');
  const payload = parseJsonArg(required(flags, 'payload'), '--payload');
  const body: Record<string, unknown> = { adapter, payload };
  const tenant = flag(flags, 'tenant');
  if (tenant !== undefined) body.tenant = tenant;
  const priority = flag(flags, 'priority');
  if (priority !== undefined) {
    const parsed = Number(priority);
    if (!Number.isInteger(parsed)) throw new UsageError('--priority must be an integer');
    body.priority = parsed;
  }
  const key = flag(flags, 'idempotency-key');
  const { status, json } = await apiFetch('POST', '/v1/jobs', body, key !== undefined ? { 'idempotency-key': key } : undefined);
  if (has(flags, 'json')) return jsonOut(json);
  out(`${status === 201 ? 'created' : 'duplicate'} job ${json.job_id} (state ${json.state}, adapter ${json.adapter})`);
}

async function status(args: string[]): Promise<void> {
  const { flags, positionals } = parseArgs(args, ['include']);
  const jobId = positional(positionals, 0, 'a job id');
  const include = flag(flags, 'include');
  const query = include !== undefined ? `?include=${encodeURIComponent(include)}` : '';
  const { json } = await apiFetch('GET', `/v1/jobs/${encodeURIComponent(jobId)}${query}`);
  if (has(flags, 'json')) return jsonOut(json);
  out(`job ${json.job_id}`);
  out(`  state:    ${json.state}`);
  out(`  adapter:  ${json.adapter}   tenant: ${json.tenant}`);
  out(`  attempts: ${json.attempts}/${json.max_attempts}   priority: ${json.priority}`);
  out(`  created:  ${json.created_at}   updated: ${json.updated_at}`);
  if (json.terminal_reason) out(`  reason:   ${json.terminal_reason}`);
  if (json.result !== null && json.result !== undefined) out(`  result:   ${JSON.stringify(json.result)}`);
  printSections(json);
}

function printSections(json: any): void {
  if (json.steps) {
    out('steps:');
    for (const step of json.steps) out(`  ${step.ordinal}  ${step.name}  ${step.state}`);
    if (json.steps.length === 0) out('  (none)');
  }
  if (json.effects) {
    out('effects:');
    for (const effect of json.effects) out(`  ${effect.effect_key}  ${effect.state}  attempts=${effect.attempts}`);
    if (json.effects.length === 0) out('  (none)');
  }
  if (json.events) {
    out('events:');
    for (const event of json.events) out(`  ${event.at}  ${event.kind}  ${JSON.stringify(event.detail ?? null)}`);
    if (json.events.length === 0) out('  (none)');
  }
}

async function list(args: string[]): Promise<void> {
  const { flags } = parseArgs(args, ['tenant', 'state', 'adapter', 'limit']);
  const params = new URLSearchParams();
  const tenant = flag(flags, 'tenant');
  if (tenant !== undefined) params.set('tenant', tenant);
  for (const state of flags.get('state') ?? []) params.append('state', state);
  const adapter = flag(flags, 'adapter');
  if (adapter !== undefined) params.set('adapter', adapter);
  const limit = flag(flags, 'limit');
  if (limit !== undefined) {
    if (!Number.isInteger(Number(limit)) || Number(limit) < 0) throw new UsageError('--limit must be a non-negative integer');
    params.set('limit', limit);
  }
  const qs = params.toString();
  const { json } = await apiFetch('GET', `/v1/jobs${qs ? `?${qs}` : ''}`);
  if (has(flags, 'json')) return jsonOut(json);
  if (json.jobs.length === 0) return out('no jobs');
  for (const job of json.jobs) out(`${job.job_id}  ${job.state}  ${job.adapter}  ${job.tenant}  ${job.created_at}`);
}

async function history(command: 'steps' | 'effects' | 'events', args: string[]): Promise<void> {
  const { flags, positionals } = parseArgs(args, []);
  const jobId = positional(positionals, 0, 'a job id');
  const { json } = await apiFetch('GET', `/v1/jobs/${encodeURIComponent(jobId)}?include=${command}`);
  const rows = json[command] ?? [];
  if (has(flags, 'json')) return jsonOut(rows);
  if (rows.length === 0) return out(`no ${command}`);
  if (command === 'steps') for (const s of rows) out(`${s.ordinal}  ${s.name}  ${s.state}`);
  if (command === 'effects') for (const e of rows) out(`${e.effect_key}  ${e.state}  attempts=${e.attempts}`);
  if (command === 'events') for (const e of rows) out(`${e.at}  ${e.kind}  ${JSON.stringify(e.detail ?? null)}`);
}

async function resolve(args: string[]): Promise<void> {
  const { flags, positionals } = parseArgs(args, ['decision', 'reason', 'operator', 'receipt']);
  const effectKey = positional(positionals, 0, 'an effect key');
  const decision = required(flags, 'decision');
  if (!['confirm', 'resend', 'abandon'].includes(decision)) {
    throw new UsageError('--decision must be confirm, resend or abandon');
  }
  const body: Record<string, unknown> = {
    decision,
    reason: required(flags, 'reason'),
    operator: required(flags, 'operator'),
  };
  const receipt = flag(flags, 'receipt');
  if (receipt !== undefined) body.receipt = parseJsonArg(receipt, '--receipt');
  const { json } = await apiFetch('POST', `/v1/effects/${encodeURIComponent(effectKey)}/resolve`, body);
  if (has(flags, 'json')) return jsonOut(json);
  out(`effect ${json.effect.effect_key} -> ${json.effect.state}; job ${json.job.job_id} -> ${json.job.state}`);
}

async function capabilities(args: string[]): Promise<void> {
  const { flags } = parseArgs(args, []);
  const { json } = await apiFetch('GET', '/v1/capabilities');
  if (has(flags, 'json')) return jsonOut(json);
  for (const [boundary, value] of Object.entries(json)) {
    if (boundary === 'detail') continue;
    out(`${boundary}: ${value}`);
  }
  for (const [boundary, detail] of Object.entries(json.detail ?? {})) out(`  ${boundary}: ${detail}`);
}

/* -------------------------------------------------------- local commands */

async function migrateCommand(args: string[]): Promise<void> {
  const { flags } = parseArgs(args, []);
  const pool = createPool();
  try {
    const version = await migrate(pool);
    if (has(flags, 'json')) jsonOut({ schema_version: version });
    else out(`schema version ${version}`);
  } finally {
    await closePool(pool).catch(() => undefined);
  }
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    process.once('SIGTERM', () => resolve());
    process.once('SIGINT', () => resolve());
  });
}

/** A stop that hangs must not keep the process alive past the operator's patience. */
function forceExitSoon(): void {
  setTimeout(() => process.exit(0), 10_000).unref();
}

// One process owns the database. Separate API and worker processes still use PostgreSQL.
async function local(args: string[]): Promise<void> {
  const { flags, positionals } = parseArgs(args, ['dir'], []);
  if (positionals.length || flag(flags, 'dir') === '') throw new UsageError('usage: bp local [--dir <path>]');
  const path = flag(flags, 'dir') ?? '.blood-pool';
  if (!path.trim() || path.includes('://')) throw new UsageError('--dir must be a local directory');
  const dataDir = resolvePath(path);
  const vm = process.env.BP_OLOSTEP_BIN;
  const cfg = readRuntimeEnv();
  const adaptersDir = process.env.BP_ADAPTERS_DIR ?? join(PACKAGE_ROOT, 'examples', vm ? 'offline' : 'local');
  const drivers = buildDrivers(loadManifests(adaptersDir));
  const { createRuntime } = await import('./index.js');
  const { createEmbeddedPool } = await import('./db/embedded.js');
  const stop = untilSignal();
  const pool = await createEmbeddedPool(dataDir);
  let runtime: ReturnType<typeof createRuntime> | undefined;
  try {
    await migrate(pool);
    runtime = createRuntime({ ...cfg, adaptersDir, pool, drivers, olostepBinary: vm });
    // The built-in size example needs the untrusted Linux sandbox. Fail here
    // instead of accepting jobs that the worker would decline indefinitely.
    if (vm === undefined && process.env.BP_ADAPTERS_DIR === undefined) {
      const caps = await runtime.sandbox.probe();
      const missing = requiredBoundaries('untrusted', cfg.allowDegradedIsolation).filter(k => !caps[k]);
      if (missing.length) {
        throw new CliError('Local sandbox unavailable (' + missing.join(', ') +
          '). Use npm run try or openLocalQueue() for Node-only execution. See docs/operations.md.');
      }
    }
    const api = createApiServer({
      store: runtime.store, effects: runtime.effectStore, sandbox: runtime.sandbox,
      port: cfg.apiPort, host: '127.0.0.1',
    });
    await api.start();
    try {
      await runtime.start();
      out(`bp local listening at http://127.0.0.1:${api.port} (PGlite: ${dataDir})`);
      await stop;
    } finally {
      await api.stop();
    }
  } finally {
    if (runtime) await runtime.stop();
    else await pool.end();
  }
}

async function worker(args: string[]): Promise<void> {
  parseArgs(args, []);
  const cfg = readRuntimeEnv();
  const manifests = loadManifests(cfg.adaptersDir);
  const drivers = buildDrivers(manifests);
  mkdirSync(cfg.workRoot, { recursive: true });
  const pool = createPool();
  let createRuntime: (options: Record<string, unknown>) => { start(): Promise<void> | void; stop(): Promise<void> | void };
  try {
    // Loaded lazily so a composition-root failure cannot break the client subcommands.
    // tsc emits src/index.ts to dist/index.js next to this file's dist/cli.js.
    const mod = await import(new URL('./index.js', import.meta.url).href);
    createRuntime = mod.createRuntime;
  } catch (error) {
    await closePool(pool).catch(() => undefined);
    throw new CliError(
      `bp worker needs the composition root (src/index.ts -> dist/index.js), which is missing or failed to load: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof createRuntime !== 'function') {
    await closePool(pool).catch(() => undefined);
    throw new CliError('dist/index.js does not export createRuntime');
  }
  const runtime = createRuntime({
    pool,
    adaptersDir: cfg.adaptersDir,
    olostepBinary: process.env.BP_OLOSTEP_BIN,
    workRoot: cfg.workRoot,
    drivers,
    concurrency: cfg.concurrency,
    leaseSeconds: cfg.leaseSeconds,
    allowDegradedIsolation: cfg.allowDegradedIsolation,
  });
  await runtime.start();
  out(`bp worker started (concurrency ${cfg.concurrency}, adapters ${cfg.adaptersDir})`);
  await untilSignal();
  forceExitSoon();
  await runtime.stop();
  await closePool(pool).catch(() => undefined);
  process.exit(0);
}

async function api(args: string[]): Promise<void> {
  const { flags } = parseArgs(args, [], ['node']);
  const cfg = readRuntimeEnv();
  // Node workers own their handler bundles and destination configurations.
  if (!has(flags, 'node')) buildDrivers(loadManifests(cfg.adaptersDir));
  const pool = createPool();
  const store = createJobStore(pool);
  const effectStore = createEffectStore(pool);
  const sandbox = process.env.BP_OLOSTEP_BIN === undefined
    ? createSandbox({ allowDegradedIsolation: cfg.allowDegradedIsolation })
    : createOlostepSandbox(process.env.BP_OLOSTEP_BIN);
  const server = createApiServer({ store, effects: effectStore, sandbox, port: cfg.apiPort, host: process.env.BP_API_HOST || '127.0.0.1' });
  await server.start();
  out(`bp api listening on port ${server.port}`);
  await untilSignal();
  forceExitSoon();
  await server.stop();
  await closePool(pool).catch(() => undefined);
  process.exit(0);
}

/* ------------------------------------------------------------------ main */

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'submit': return submit(rest);
    case 'status': return status(rest);
    case 'list': return list(rest);
    case 'steps': return history('steps', rest);
    case 'effects': return history('effects', rest);
    case 'events': return history('events', rest);
    case 'resolve': return resolve(rest);
    case 'workers': {
      const { flags } = parseArgs(rest, ['queue']);
      const queue = flag(flags, 'queue');
      const { json } = await apiFetch('GET', '/v1/workers' + (queue ? '?queue=' + encodeURIComponent(queue) : ''));
      if (has(flags, 'json')) return jsonOut(json);
      for (const w of json.workers) out(`${w.host}  ${w.id}  ${w.queues.join(',')}  ${w.active}/${w.concurrency}  ${w.draining ? 'draining' : 'online'}`);
      if (!json.workers.length) out('No active workers');
      return;
    }
    case 'capabilities': return capabilities(rest);
    case 'migrate': return migrateCommand(rest);
    case 'local': return local(rest);
    case 'worker': return worker(rest);
    case 'api': return api(rest);
    case 'help':
    case '--help':
    case '-h':
      out(USAGE);
      return;
    case undefined:
      process.stderr.write(`${USAGE}\n`);
      process.exitCode = 2;
      return;
    default:
      process.stderr.write(`unknown command ${command}\n${USAGE}\n`);
      process.exitCode = 2;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof UsageError) {
    process.stderr.write(`${message}\n${USAGE}\n`);
    process.exit(2);
  }
  if (error instanceof ConfigError || error instanceof CliError) {
    process.stderr.write(`error: ${message}\n`);
    process.exit(1);
  }
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
});