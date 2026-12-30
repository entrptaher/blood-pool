import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { BrowserContext } from 'playwright-core';
import type { Claim } from '../contract.js';
import { withTransaction, type Pool } from '../db/pool.js';
import { validateQueueName } from './queue.js';

export interface BrowserHostOptions {
  /** Use the same migrated database as the workers. The caller owns the pool. */
  pool: Pool;
  queue: string;
  socketPath: string;
  executablePath?: string;
  idleTimeoutMs?: number;
  maxSessions?: number;
  /** Both host and worker must opt in before a fresh session can replace a lost browser. */
  recovery?: 'checkpoint';
}

type Ticket = { id: string; owner: string; generation: number; action?: 'resume' | 'recover' };
type Binding = { identity: string; generation?: number; checkpoint?: boolean };
type Session = {
  identity: string;
  root: string;
  context: BrowserContext;
  port: number;
  path: string;
  generation: number;
  idleSince: number;
  client?: Socket;
  upstream?: Socket;
  check?: Promise<void>;
};

// The only message before the WebSocket stream is a small JSON line in each
// direction. The adapter never sees the database credentials or claim ticket.
function line(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let header = '';
    const end = () => { cleanup(); reject(new Error('Browser host disconnected')); };
    const read = (data: Buffer) => {
      const offset = data.indexOf(10);
      header += data.subarray(0, offset < 0 ? data.length : offset).toString('ascii');
      if (header.length > 2048) return end();
      if (offset < 0) return;
      socket.pause();
      cleanup();
      if (offset + 1 < data.length) socket.unshift(data.subarray(offset + 1));
      resolve(header);
    };
    function cleanup() {
      socket.off('data', read);
      socket.off('close', end);
    }
    socket.on('data', read);
    socket.once('close', end);
  });
}

function pair(a: Socket, b: Socket) {
  a.once('close', () => b.destroy());
  b.once('close', () => a.destroy());
  a.on('error', () => a.destroy());
  b.on('error', () => b.destroy());
  a.pipe(b).pipe(a);
}

export function createSessionBroker(socketPath: string | readonly string[], workDir: string, claim: Claim) {
  let host: Socket | undefined;
  let client: Socket | undefined;
  let closed = false;
  const server = createServer(socket => {
    if (closed || client || !host || host.destroyed) return socket.destroy();
    client = socket;
    pair(client, host);
  });
  return {
    async request(req: unknown) {
      if (closed || host || (req as {op?: string} | null)?.op !== 'connect') throw new Error('Expected one live connection');
      const single = typeof socketPath === 'string';
      const paths = single ? [socketPath] : socketPath;
      // Always try to keep the live tab first, including on a standby that
      // recovered an earlier attempt. Only the second pass may allocate.
      const passes: Ticket['action'][] = single ? [undefined] : claim.generation > 1
        ? ['resume', 'recover'] : ['recover'];
      for (const action of passes) {
        for (const path of paths) {
          if (closed) throw new Error('Browser session closed');
          const candidate = host = connect(path);
          candidate.on('error', () => candidate.destroy());
          candidate.setTimeout(action === 'resume' ? 5000 : 30000, () => candidate.destroy());
          const ticket: Ticket = { id: claim.job.job_id, owner: claim.worker_id, generation: claim.generation, action };
          candidate.write(JSON.stringify(ticket) + '\n');
          const response = await line(candidate).catch(() => '');
          candidate.setTimeout(0);
          const [endpoint, state] = response.split(' ');
          if (!closed && endpoint && /^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(endpoint) &&
              (single ? !state : ['created', 'resumed', 'recovered'].includes(state ?? ''))) {
            server.listen(join(workDir, 'live.sock'));
            await once(server, 'listening');
            const url = 'ws+unix:///work/live.sock:' + endpoint;
            return single ? url : { endpoint: url, state };
          }
          candidate.destroy();
        }
      }
      throw new Error('Live browser unavailable or lease rejected');
    },
    async close() {
      closed = true;
      client?.destroy();
      host?.destroy();
      if (server.listening) server.close();
    },
  };
}

async function launch(executablePath: string): Promise<Session> {
  const { chromium } = await import('playwright-core');
  // Chromium appends a profile-specific SingletonSocket under TMPDIR.
  // Keep the final Unix socket path within Linux's 108-byte address limit.
  const base = Buffer.byteLength(tmpdir()) <= 40 ? tmpdir() : '/tmp';
  const root = await mkdtemp(join(base, 'bp-live-'));
  let context: BrowserContext | undefined;
  try {
    const profile = join(root, 'profile');
    context = await chromium.launchPersistentContext(profile, {
      executablePath, chromiumSandbox: true, headless: true, timeout: 20000,
      args: ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'],
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8' },
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n');
    if (!port || !path || !/^\d+$/.test(port)) throw new Error('Chromium did not supply a debugging endpoint');
    return { root, context, port: Number(port), path, identity: randomUUID(), generation: 0, idleSince: Date.now() };
  } catch (error) {
    await context?.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

// Database time governs ownership. Keep the deadline conservative even on slow links.
const lease = `
  select extract(epoch from lease_until-clock_timestamp())::float8 * 1000 as ms
    from bp_jobs where job_id=$1 and adapter=$2 and lease_owner=$3 and lease_generation=$4
      and state='running' and lease_until>clock_timestamp()`;

function remaining(ms: number | undefined, start: number) {
  const left = (ms ?? 0) - (performance.now() - start);
  if (!(left > 0)) throw new Error('Expired or foreign lease');
  return left;
}

async function authorize(pool: Pool, queue: string, t: Ticket) {
  const start = performance.now();
  const r = await pool.query<{ ms: number }>(lease, [t.id, queue, t.owner, t.generation]);
  return remaining(r.rows[0]?.ms, start);
}

const latestBinding = `select detail from bp_events
  where job_id=$1 and kind='live_browser' order by event_id desc limit 1`;

// The preflight avoids launching a replacement for a strict session. The
// transaction repeats the check under a job row lock immediately before grant.
// Concurrent hosts cannot bind the same generation, even after a lost reply.
async function bind(pool: Pool, queue: string, t: Ticket, identity: string, existing: boolean) {
  const start = performance.now();
  return withTransaction(pool, async tx => {
    const r = await tx.query<{ ms: number }>(lease + ' for update', [t.id, queue, t.owner, t.generation]);
    remaining(r.rows[0]?.ms, start);
    const prior = (await tx.query<{ detail: Binding }>(latestBinding, [t.id])).rows[0]?.detail;
    const checkpoint = !!t.action;
    const replaced = !!prior && prior.identity !== identity;
    if (prior && (!!prior.checkpoint !== checkpoint || (prior.generation ?? 0) >= t.generation)) {
      throw new Error('Invalid recovery policy or stale generation');
    }
    if (existing && (!prior || replaced)) throw new Error('Browser superseded');
    if (!existing && prior && t.action !== 'recover') throw new Error('Original browser lost');
    if (!prior || checkpoint) {
      await tx.query("insert into bp_events(job_id,kind,detail) values ($1,'live_browser',$2::jsonb)",
        [t.id, JSON.stringify({ identity, generation: t.generation, checkpoint, replaced })]);
    }
    return { ms: r.rows[0]!.ms, start, state: replaced ? 'recovered' : existing ? 'resumed' : 'created' };
  });
}

/** Run independently of the workers. Use a private directory and an authenticated
 * Unix socket forward for remote hosts. Each job owns a separate browser process. */
export async function startBrowserHost(options: BrowserHostOptions) {
  const { socketPath, pool, queue, maxSessions = 4, idleTimeoutMs = 120000 } = options;
  validateQueueName(queue);
  if (options.recovery !== undefined && options.recovery !== 'checkpoint') throw new Error('Invalid recovery policy');
  const checkpoint = options.recovery === 'checkpoint';
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1 || !Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1) {
    throw new RangeError('Invalid live browser limits');
  }
  const parent = await stat(dirname(socketPath));
  if (!isAbsolute(socketPath) || parent.uid !== process.getuid?.() || (parent.mode & 0o077)) {
    throw new Error('Use an absolute socket path inside a private directory owned by this user');
  }
  const sessions = new Map<string, Session>();
  const busy = new Set<string>();
  let launching = 0;
  const clients = new Set<Socket>();
  const pending = new Set<Promise<void>>();
  let stopping = false;

  async function retire(id: string, s: Session) {
    if (sessions.get(id) !== s) return;
    sessions.delete(id);
    s.upstream?.destroy();
    s.client?.destroy();
    await s.context.close().catch(() => {});
    await rm(s.root, { recursive: true, force: true });
  }

  async function accept(client: Socket) {
    const t: Ticket = JSON.parse(await line(client));
    if (!t || typeof t.id !== 'string' || typeof t.owner !== 'string' || !Number.isSafeInteger(t.generation)
        || stopping || busy.has(t.id)) throw new Error('Invalid or concurrent attachment');
    if (checkpoint ? t.action !== 'resume' && t.action !== 'recover' : t.action !== undefined) {
      throw new Error('Browser host and worker recovery policies must match');
    }
    if (t.action === 'resume' && !sessions.has(t.id)) {
      client.end('missing\n');
      return;
    }
    busy.add(t.id);
    let s = sessions.get(t.id);
    try {
      if (s && s.generation >= t.generation) throw new Error('Stale generation');
      await authorize(pool, queue, t);
      const existing = !!s;
      if (!s) {
        const prior = (await pool.query<{ detail: Binding }>(latestBinding, [t.id])).rows[0]?.detail;
        if (prior && (!checkpoint || !prior.checkpoint || !prior.generation || prior.generation >= t.generation)) {
          throw new Error('Original browser lost or already assigned');
        }
        if (sessions.size + launching >= maxSessions) throw new Error('Browser capacity reached');
        launching++;
        try { s = await launch(options.executablePath ?? '/usr/bin/chromium'); }
        finally { launching--; }
        sessions.set(t.id, s);
        const created = s;
        s.context.once('close', () => { void retire(t.id, created).catch(console.error); });
      }
      const session = s;
      const grant = await bind(pool, queue, t, session.identity, existing);
      const ms = remaining(grant.ms, grant.start);
      if (stopping || client.destroyed || sessions.get(t.id) !== session) throw new Error('Attachment cancelled');
      session.upstream?.destroy();
      session.client?.destroy();
      session.client = client;
      session.generation = t.generation;
      client.setTimeout(0);
      // The watchdog closes the pipe even if the next database check hangs.
      let expiry = setTimeout(() => client.destroy(), Math.min(ms, 2147483647));
      let checking = false;
      const watchdog = setInterval(async () => {
        if (checking || client.destroyed) return;
        checking = true;
        try {
          const left = await authorize(pool, queue, t);
          if (!client.destroyed) {
            clearTimeout(expiry);
            expiry = setTimeout(() => client.destroy(), Math.min(left, 2147483647));
          }
        } catch { client.destroy(); }
        finally { checking = false; }
      }, Math.max(50, Math.min(1000, ms / 3)));
      client.once('close', () => {
        clearInterval(watchdog);
        clearTimeout(expiry);
        if (session.client === client) {
          session.client = undefined;
          session.idleSince = Date.now();
        }
      });
      const upstream = connect(session.port, '127.0.0.1');
      session.upstream = upstream;
      client.write(session.path + (checkpoint ? ' ' + grant.state : '') + '\n');
      pair(client, upstream);
    } catch (err) {
      if (s && !s.generation) await retire(t.id, s);
      throw err;
    } finally { busy.delete(t.id); }
  }

  const listener = createServer(client => {
    clients.add(client);
    client.once('close', () => clients.delete(client));
    client.on('error', () => client.destroy());
    client.setTimeout(30000, () => client.destroy());
    const task = accept(client).catch(error => {
      if (!client.destroyed) client.end('rejected\n', () => client.destroy());
      if (error instanceof Error && error.message !== 'Browser host disconnected') {
        console.warn('Live browser connection rejected:', error.message);
      }
    }).finally(() => pending.delete(task));
    pending.add(task);
  });
  listener.listen(socketPath);
  await once(listener, 'listening');
  try { await chmod(socketPath, 0o600); }
  catch (err) { listener.close(); throw err; }

  const sweep = setInterval(() => {
    for (const [id, s] of sessions) {
      if (s.client || busy.has(id) || s.check) continue;
      s.check = (async () => {
        const state = await pool.query(`select state, (select detail->>'identity' from bp_events
          where job_id=$1 and kind='live_browser' order by event_id desc limit 1) as identity
          from bp_jobs where job_id=$1`, [id]);
        if (!s.client && !busy.has(id) && (Date.now() - s.idleSince >= idleTimeoutMs ||
            !state.rows.length || state.rows[0].identity !== s.identity || ['completed','failed','cancelled'].includes(state.rows[0].state))) {
          await retire(id, s);
        }
      })().catch(() => {
        if (!s.client && !busy.has(id) && Date.now() - s.idleSince >= idleTimeoutMs) return retire(id, s);
      }).finally(() => { s.check = undefined; });
    }
  }, Math.min(idleTimeoutMs, 1000));

  return {
    get size() { return sessions.size; },
    async close() {
      stopping = true;
      clearInterval(sweep);
      listener.close();
      for (const client of clients) client.destroy();
      await Promise.allSettled(pending);
      await Promise.allSettled([...sessions.values()].map(s => s.check));
      await Promise.all([...sessions].map(([id, s]) => retire(id, s)));
    },
  };
}
