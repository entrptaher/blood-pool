import { constants } from 'node:fs';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterManifest, DestinationDriver } from '../contract.js';
import { createPool, type Pool } from '../db/pool.js';
import { createRuntime, type Runtime } from '../index.js';
import { assertIsolation } from '../sandbox/policy.js';
import { createBrowserBroker, type BrowserOptions } from './browser.js';
import type { Processor } from './handler.js';
import { pack } from './pack.js';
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
  /** Explicitly grant the restricted browser capability. */
  browser?: BrowserOptions;
  /** Retain attempt logs here. Otherwise the temporary tree is removed on close. */
  workRoot?: string;
}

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

  constructor(name: string, handler: URL | string | Processor<Data, Result>, options: WorkerOptions = {}) {
    this.name = validateQueueName(name);
    if ((options.sandbox ?? true) !== true || (options.durable ?? true) !== true) {
      throw new Error('Worker requires sandboxed, durable execution');
    }
    if (options.pool && options.databaseUrl) throw new Error('Choose pool or databaseUrl');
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

  private async start(handler: URL | string | Processor, options: WorkerOptions) {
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
      const bundle = await pack(this.name, handler, dir);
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
      const browser = options.browser;
      if (browser) {
        await access(browser.executablePath ?? '/usr/bin/chromium', constants.X_OK);
        await createBrowserBroker(browser).close(); // Validate policy before claiming jobs.
      }
      const pool = options.pool ?? createPool(options.databaseUrl);
      try {
        this.runtime = createRuntime({
          pool, keepPoolOpen: !!options.pool, adaptersDir, drivers, requireFinalStep: true,
          workRoot: options.workRoot ?? join(root, 'work'),
          concurrency: options.concurrency ?? 1, leaseSeconds: options.leaseSeconds,
          browserFactory: browser ? () => createBrowserBroker(browser) : undefined,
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
