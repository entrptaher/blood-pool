import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { isAbsolute, join } from 'node:path';
import type { BrowserServer, BrowserType } from 'playwright-core';

export type PlaywrightEngine = 'chromium' | 'firefox' | 'webkit';
type ServerOptions = NonNullable<Parameters<BrowserType['launchServer']>[0]>;

export interface PlaywrightOptions {
  mode: 'playwright';
  /** Native browser control grants the worker host's network privileges. */
  trusted: true;
  engine?: PlaywrightEngine;
  executablePath?: string;
  /** Only for jobs where repeating all unfinished actions is acceptable. */
  allowReplay?: boolean;
  /** Reattach to the original Chromium process via the browser host's private Unix socket. */
  sessionSocket?: string;
  /** Ordered private hosts. Replacement creates a fresh page; the handler must restore saved data. */
  sessionSockets?: readonly string[];
  /** Shared attachment deadline, including browser launch (default 30s). */
  sessionTimeoutMs?: number;
  /** Multi-host first response deadline (default 1s). */
  sessionProbeTimeoutMs?: number;
  launchOptions?: Omit<ServerOptions, 'host' | 'port' | 'wsPath' | 'allowedHosts' | 'env' |
    'executablePath' | 'chromiumSandbox' | 'handleSIGINT' | 'handleSIGTERM' | 'handleSIGHUP'>;
}

export function validatePlaywright(options: PlaywrightOptions) {
  if (options.trusted !== true) throw new Error('Playwright requires explicit trusted: true');
  if (!['chromium', 'firefox', 'webkit'].includes(options.engine ?? 'chromium')) throw new Error('Invalid Playwright engine');
  for (const field of ['sessionTimeoutMs', 'sessionProbeTimeoutMs'] as const) {
    const ms = options[field];
    if (ms === undefined) continue;
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2147483647 ||
        (options.sessionSockets === undefined && (options.sessionSocket === undefined || field === 'sessionProbeTimeoutMs'))) {
      throw new Error('Invalid live browser ' + field);
    }
  }
  if (options.sessionSockets !== undefined) {
    const paths = options.sessionSockets;
    if (options.sessionSocket !== undefined || !Array.isArray(paths) || paths.length < 2 ||
        new Set(paths).size !== paths.length || paths.some(path => typeof path !== 'string' || !isAbsolute(path))) {
      throw new Error('Use sessionSocket or at least two distinct absolute sessionSockets');
    }
  }
  if (options.sessionSocket !== undefined || options.sessionSockets !== undefined) {
    if ((options.sessionSocket !== undefined && !isAbsolute(options.sessionSocket)) || (options.engine && options.engine !== 'chromium') ||
        options.executablePath || options.launchOptions || options.allowReplay !== true) {
      throw new Error('Live sessions require an absolute sessionSocket, Chromium, allowReplay: true and host-owned launch settings');
    }
  }
  if ('allowHosts' in options || 'maxPages' in options || 'timeoutMs' in options) {
    throw new Error('Restricted browser settings cannot be enforced in Playwright mode');
  }
  if (options.allowReplay !== undefined && typeof options.allowReplay !== 'boolean') throw new Error('Invalid allowReplay');
}

// The adapter has no TCP route. Relay only its own Playwright connection over
// a private Unix socket in the attempt workspace. Never accept a job-supplied
// endpoint or launch options. Closing the attempt revokes the whole connection.
export function createPlaywrightBroker(options: PlaywrightOptions, workDir: string) {
  validatePlaywright(options);
  const sockets = new Set<Socket>();
  let root: string | undefined;
  let server: BrowserServer | undefined;
  let relay: ReturnType<typeof createServer> | undefined;
  let starting: Promise<string> | undefined;
  let closing: Promise<void> | undefined;

  async function start() {
    const engine = options.engine ?? 'chromium';
    const pw = await import('playwright-core');
    root = await mkdtemp('/tmp/bp-playwright-');
    if (closing) throw new Error('Playwright closed');
    server = await pw[engine].launchServer({
      headless: true, timeout: 30_000, ...options.launchOptions,
      host: '127.0.0.1', port: 0, wsPath: undefined, allowedHosts: undefined,
      executablePath: options.executablePath ?? (engine === 'chromium' ? '/usr/bin/chromium' : undefined),
      ...(engine === 'chromium' && { chromiumSandbox: true }),
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8' },
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    if (closing) throw new Error('Playwright closed');
    const endpoint = new URL(server.wsEndpoint());
    relay = createServer(client => {
      if (closing || sockets.size) return client.destroy();
      const upstream = connect(Number(endpoint.port), '127.0.0.1');
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
        socket.on('close', () => {
          sockets.delete(socket);
          client.destroy();
          upstream.destroy();
        });
      }
      client.pipe(upstream).pipe(client);
    });
    // The pinned Node Playwright client supports ws+unix via its WebSocket
    // transport. Only the current attempt can see this /work mount.
    relay.listen(join(workDir, 'playwright.sock'));
    await once(relay, 'listening');
    return 'ws+unix:///work/playwright.sock:' + endpoint.pathname;
  }

  async function dispose() {
    await starting?.catch(() => {});
    for (const socket of sockets) socket.destroy();
    relay?.close();
    try {
      if (server) {
        try { await server.close(); }
        catch { await server.kill(); }
      }
    } finally {
      if (root) await rm(root, { recursive: true, force: true });
    }
  }
  return {
    async request(req: unknown) {
      if (closing || starting || (req as { op?: string } | null)?.op !== 'connect') {
        throw new Error('Expected one Playwright connection per attempt');
      }
      starting = start();
      return starting;
    },
    close: () => closing ??= dispose(),
  };
}
