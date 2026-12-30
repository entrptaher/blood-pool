import { constants } from 'node:fs';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AdapterManifest, DestinationDriver } from '../contract.js';
import { createPool, type Pool } from '../db/pool.js';
import { createRuntime, type Runtime } from '../index.js';
import { assertIsolation } from '../sandbox/policy.js';
import { createBrowserBroker, type BrowserOptions } from './browser.js';
import { createPlaywrightBroker, validatePlaywright, type PlaywrightOptions } from './playwright.js';
import type { Processor, PlaywrightProcessor } from './handler.js';
import { pack } from './pack.js';
import { createSessionBroker } from './sessions.js';
import { validateQueueName } from './queue.js';

export interface WorkerOptions {
  /** A migrated, caller-owned pool, or use databaseUrl / DATABASE_URL. */
  pool?: Pool;
  databaseUrl?: string;
  concurrency?: number;
  leaseSeconds?: number;
  timeoutMs?: number;
  memory?: number | string;
  pids?: number;
  cpuMs?: number;
  /** These guarantees cannot be disabled on Node SDK workers. */
  sandbox?: true;
  durable?: true;
  egress?: string[];
  drivers?: Map<string, DestinationDriver>;
  browser?: BrowserOptions;
  /** Retain attempt logs here. Otherwise the temporary tree is removed on close. */
  workRoot?: string;
}

export interface PlaywrightWorkerOptions extends Omit<WorkerOptions, 'browser'> {
  browser: PlaywrightOptions;
}

type Options = WorkerOptions | PlaywrightWorkerOptions;
type Handler<Data = any, Result = unknown> = URL | string | Processor<Data, Result> | PlaywrightProcessor<Data, Result>;

function bytes(input: number | string = '256MB'): number {
  if (typeof input === 'number') return input;
  const match = /^(\d+)\s*([KMG])i?B$/i.exec(input);
  if (!match) throw new TypeError('Use a byte count or a size such as 512MB');
  return Number(match[1]) * 1024 ** ('KMG'.indexOf(match[2]!.toUpperCase()) + 1);
}

/** One queue subscription. Startup compiles the handler but never invokes it on the host. */
export class Worker<Data = any, Result = unknown> {
  readonly name: string;
  private readonly startup: Promise<void>;
  private closing?: Promise<void>;
  private runtime?: Runtime;
  private root?: string;

  constructor(name: string, handler: URL | string | PlaywrightProcessor<Data, Result>, options: PlaywrightWorkerOptions);
  constructor(name: string, handler: URL | string | Processor<Data, Result>, options?: WorkerOptions);
  constructor(name: string, handler: Handler<Data, Result>, options: Options = {}) {
    this.name = validateQueueName(name);
    if ((options.sandbox ?? true) !== true || (options.durable ?? true) !== true) {
      throw new Error('Worker requires sandboxed, durable execution');
    }
    if (options.pool && options.databaseUrl) throw new Error('Choose pool or databaseUrl');
    if (options.browser?.mode === 'playwright') validatePlaywright(options.browser);
    else if (options.browser?.mode !== undefined && options.browser.mode !== 'restricted') throw new Error('Unknown browser mode');
    this.startup = this.start(handler, options);
  }

  ready(): Promise<void> { return this.startup; }

  /** Stop claiming, finish active work, then deregister. Force releases unfinished claims. */
  close({ force = false } = {}): Promise<void> {
    return this.closing ??= this.startup.then(() => this.dispose(!force), () => {});
  }

  private async dispose(drain: boolean) {
    try { await this.runtime?.stop({ drain }); }
    finally { if (this.root) await rm(this.root, { recursive: true, force: true }); }
  }

  private async start(handler: Handler, options: Options) {
    if (process.platform !== 'linux') throw new Error('Node workers require the Linux sandbox');
    const root = this.root = await mkdtemp('/tmp/bp-node-');
    const adaptersDir = join(root, 'adapters');
    const dir = join(adaptersDir, this.name);
    try {
      const drivers = new Map(options.drivers);
      for (const [id, driver] of drivers) {
        if (!id || driver.id !== id) throw new TypeError('Driver key must match its destination id');
      }
      await mkdir(dir, { recursive: true });
      const browser = options.browser;
      const native = browser?.mode === 'playwright' ? browser : undefined;
      const engine = native ? native.engine ?? 'chromium' : undefined;
      const sessionSocket = native?.sessionSockets ? [...native.sessionSockets] : native?.sessionSocket;
      const bundle = await pack(this.name, handler, dir, engine, !!sessionSocket);
      const manifest: AdapterManifest = {
        name: this.name, version: '1', trust: 'untrusted', command: ['node', bundle],
        resources: {
          timeout_ms: options.timeoutMs ?? 60_000, memory_bytes: bytes(options.memory),
          pids: options.pids ?? 32, cpu_ms: options.cpuMs,
        },
        egress: options.egress ?? [],
        destinations: Object.fromEntries(Array.from(drivers.keys(), key => [key, {}])),
        stop: { signal: 'SIGTERM', grace_ms: 1500 },
      };
      await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
      if (browser && !sessionSocket) {
        const executable = browser.executablePath ?? (engine && engine !== 'chromium'
          ? (await import('playwright-core'))[engine].executablePath() : '/usr/bin/chromium');
        await access(executable, constants.X_OK);
        if (browser.mode !== 'playwright') await createBrowserBroker(browser).close();
      }
      const pool = options.pool ?? createPool(options.databaseUrl);
      try {
        this.runtime = createRuntime({
          pool, keepPoolOpen: !!options.pool, adaptersDir, drivers, requireFinalStep: true,
          workRoot: options.workRoot ? resolve(options.workRoot) : join(root, 'work'),
          concurrency: options.concurrency ?? 1, leaseSeconds: options.leaseSeconds,
          preventBrowserReplay: native && !native.allowReplay,
          liveSession: !!sessionSocket,
          browserFactory: browser ? (dir, claim) => {
            if (sessionSocket) return createSessionBroker(sessionSocket, dir, claim, native);
            if (browser.mode === 'playwright') return createPlaywrightBroker(browser, dir);
            return createBrowserBroker(browser);
          } : undefined,
        });
      } catch (error) {
        if (!options.pool) await pool.end();
        throw error;
      }
      assertIsolation(manifest, await this.runtime.sandbox.probe());
      await this.runtime.start();
    } catch (error) {
      await this.dispose(false);
      throw error;
    }
  }
}
