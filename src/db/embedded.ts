/** Single-session, in-process PostgreSQL. Keep the WASM engine off the server-backed path. */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { PGlite, types } from '@electric-sql/pglite';
import type { QueryResult } from './pool.js';

const marker = 'BLOOD_POOL';
const signature = 'blood-pool/pglite/1\n';

// The socket carries no data. On Linux and Windows, the kernel releases the
// name even after SIGKILL. Embedded databases must be on a local filesystem.
async function reserve(root: string): Promise<() => Promise<void>> {
  const busy = new Error('Blood Pool database already open or locked: ' + root);
  if (process.platform !== 'linux' && process.platform !== 'win32') {
    const lock = join(root, '.bp-lock');
    try {
      await writeFile(lock, String(process.pid) + '\n', { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(busy.message + '. Remove .bp-lock only after verifying the owner has exited.');
      }
      throw err;
    }
    return () => unlink(lock);
  }

  const { dev, ino } = await stat(root, { bigint: true });
  const id = createHash('sha256').update(dev + ':' + ino).digest('hex');
  const lock = createServer(socket => socket.destroy());
  const prefix = process.platform === 'win32' ? '\\\\.\\pipe\\' : '\0';
  try {
    lock.listen(prefix + 'blood-pool-' + id);
    await once(lock, 'listening');
    lock.unref();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') throw busy;
    throw err;
  }
  return () => new Promise<void>((resolve, reject) => {
    lock.close(err => err ? reject(err) : resolve());
  });
}

async function directory(dataDir: string) {
  if (!dataDir.trim() || dataDir.includes('://')) throw new Error('Expected a local PGlite directory path');
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const root = await realpath(dataDir);
  const unlock = await reserve(root);
  try {
    const files = (await readdir(root, { withFileTypes: true })).filter(f => f.name !== '.bp-lock');
    const file = join(root, marker);
    if (!files.length) {
      await writeFile(file, signature, { flag: 'wx', mode: 0o600 });
    } else if (!files.some(f => f.name === marker && f.isFile())
      || files.some(f => f.name !== marker && !(f.name === 'pgdata' && f.isDirectory()))
      || await readFile(file, 'utf8') !== signature) {
      throw new Error('Expected an empty directory or an existing Blood Pool database: ' + root);
    }
    return { path: join(root, 'pgdata'), unlock };
  } catch (err) {
    await unlock();
    throw err;
  }
}

// The store already passes JSON text, as required by node-postgres.
const serialize = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value);

export async function createEmbeddedPool(dataDir?: string) {
  const disk = dataDir === undefined ? undefined : await directory(dataDir);
  const db = await PGlite.create(disk?.path, {
    // PGlite's -F disables PostgreSQL fsync. Omit it for persistent queues.
    startParams: PGlite.defaultStartParams.filter(arg => !disk || arg !== '-F'),
    parsers: { [types.INT8]: String },
    serializers: { [types.JSON]: serialize, [types.JSONB]: serialize },
  }).catch(async err => {
    await disk?.unlock();
    throw err;
  });

  // Reserve the session across an entire checkout (including BEGIN through
  // COMMIT or ROLLBACK). Queries from other callers wait outside the transaction.
  let tail = Promise.resolve();
  let closing: Promise<void> | undefined;
  async function connect() {
    if (closing) throw new Error('Embedded pool is closed');
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    let released = false;
    return {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>> {
        if (released) throw new Error('Embedded client has been released');
        // Migrations use a multi-statement script. Never interpolate parameters.
        const result = values === undefined
          ? (await db.exec(text)).at(-1)
          : await db.query<T>(text, values);
        return { rows: (result?.rows ?? []) as T[], rowCount: result?.rowCount ?? 0 };
      },
      release() {
        released = true;
        release();
      },
    };
  }

  return {
    connect,
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>> {
      const client = await connect();
      try { return await client.query<T>(text, values); }
      finally { client.release(); }
    },
    end() {
      return closing ??= tail.then(async () => {
        await db.close();
        await disk?.unlock();
      });
    },
  };
}

export type EmbeddedPool = Awaited<ReturnType<typeof createEmbeddedPool>>;
