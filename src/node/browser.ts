import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page, Route } from 'playwright-core';
import { startEgressProxy, type EgressProxy } from '../sandbox/egress.js';
import { normalizeHost, parseAllowEntry } from '../sandbox/netpolicy.js';
import { egressFetch } from '../sdk/egress.js';

export interface BrowserOptions {
  mode?: 'restricted';
  executablePath?: string;
  /** Exact, public HTTPS hostnames. Omit for static offline HTML only. */
  allowHosts?: readonly string[];
  timeoutMs?: number;
  maxPages?: number;
}

function limit(n: number, max: number, name: string) {
  if (!Number.isInteger(n) || n < 1 || n > max) throw new RangeError('invalid browser ' + name);
  return n;
}

function argument(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw new Error('invalid browser argument');
  return value;
}

/** One lazy browser per attempt. Its host process is outside the adapter's cgroup.
 * Playwright routing is application policy. Deploy Chromium on a separately
 * isolated host with outbound traffic restricted for untrusted sites.
 */
export function createBrowserBroker(options: BrowserOptions) {
  const timeout = limit(options.timeoutMs ?? 15000, 60000, 'timeoutMs');
  const maxPages = limit(options.maxPages ?? 4, 16, 'maxPages');
  const hosts = new Set((options.allowHosts ?? []).map(raw => {
    const entry = parseAllowEntry(raw);
    if (entry?.kind !== 'host' || !entry.host.includes('.') || entry.host.endsWith('.localhost')) {
      throw new Error('browser allowHosts requires exact public hostnames');
    }
    return entry.host;
  }));
  const pages = new Map<number, Page>();
  let nextId = 0, commands = 0, requests = 0, inflight = 0;
  let root: string | undefined, proxy: EgressProxy | undefined, browser: Browser | undefined;
  let starting: Promise<BrowserContext> | undefined, closing: Promise<void> | undefined;

  function checkUrl(raw: string) {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !hosts.has(normalizeHost(url.hostname))) {
      throw new Error('browser URL denied: require HTTPS and an explicitly allowed host');
    }
    return url.href;
  }

  // Never use route.continue or route.fetch. The same pin-and-connect proxy as
  // bp.fetch validates every DNS answer. Only a small set of response headers
  // is carried back to Chromium, without cookies, auth or compression.
  async function intercept(route: Route) {
    try {
      const request = route.request();
      if (closing || !proxy || ++requests > 128 || request.method() !== 'GET') throw new Error('denied');
      const result = await egressFetch(proxy.socketPath, checkUrl(request.url()));
      if (result.status >= 300 && result.status < 400) throw new Error('redirect denied');
      const headers: Record<string, string> = {};
      for (const name of ['content-type', 'content-security-policy', 'x-content-type-options',
        'access-control-allow-origin', 'cross-origin-resource-policy', 'x-frame-options']) {
        if (result.headers[name]) headers[name] = result.headers[name];
      }
      await route.fulfill({ status: result.status, headers, body: Buffer.from(result.body) });
    } catch {
      await route.abort('blockedbyclient').catch(() => {});
    }
  }

  async function start() {
    const { chromium } = await import('playwright-core');
    root = await mkdtemp('/tmp/bp-chrome-');
    if (hosts.size) {
      proxy = await startEgressProxy({
        socketPath: join(root, 'http.sock'), allowlist: [...hosts], timeoutMs: timeout,
        maxConcurrent: 8, maxResponseBytes: 4 * 1024 * 1024,
      });
    }
    if (closing) throw new Error('browser closed');
    browser = await chromium.launch({
      headless: true, chromiumSandbox: true, executablePath: options.executablePath ?? '/usr/bin/chromium',
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8' },
      args: ['--disable-quic', '--host-resolver-rules=MAP * ~NOTFOUND',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
      proxy: { server: 'http://127.0.0.1:1', bypass: '<-loopback>' },
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, timeout,
    });
    const context = await browser.newContext({
      offline: true, serviceWorkers: 'block', javaScriptEnabled: hosts.size > 0, acceptDownloads: false,
    });
    context.setDefaultTimeout(timeout);
    await context.route('**/*', intercept);
    await context.routeWebSocket(/.*/, socket => socket.close());
    context.on('page', page => {
      page.on('popup', popup => { void popup.close().catch(() => {}); });
    });
    return context;
  }

  async function request(raw: unknown): Promise<unknown> {
    if (closing) throw new Error('browser closed');
    if (++commands > 512 || inflight >= 16) throw new Error('browser command limit reached');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid browser request');
    const { op, page: id, value } = raw as Record<string, unknown>;
    inflight++;
    try {
      if (op === 'newPage') {
        if (nextId >= maxPages) throw new Error('browser page limit reached');
        const pageId = ++nextId;
        const ctx = await (starting ??= start());
        if (closing) throw new Error('browser closed');
        const page = await ctx.newPage();
        pages.set(pageId, page);
        return pageId;
      }
      const page = typeof id === 'number' && pages.get(id);
      if (!page) throw new Error('unknown browser page');
      if (op === 'close') {
        pages.delete(id as number);
        await page.close();
        return null;
      }
      if (op === 'goto') {
        const url = checkUrl(argument(value, 8192));
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        if (!response?.ok()) throw new Error('browser navigation failed');
        return null;
      }
      if (op === 'setContent') {
        if (hosts.size) throw new Error('setContent requires offline mode');
        await page.setContent(argument(value, 262144), { waitUntil: 'domcontentloaded', timeout });
        return null;
      }
      if (op !== 'title' && op !== 'textContent') throw new Error('unknown browser operation');
      if (page.url() !== 'about:blank') checkUrl(page.url());
      const result = op === 'title' ? await page.title() :
        await page.textContent('css=' + argument(value, 1024), { timeout });
      if (result !== null && result.length > 131072) throw new Error('browser result too large');
      return result;
    } finally {
      inflight--;
    }
  }

  async function dispose() {
    await starting?.catch(() => {});
    pages.clear();
    try { await browser?.close(); }
    finally {
      await proxy?.close();
      if (root) await rm(root, { recursive: true, force: true });
    }
  }
  return { request, close: () => closing ??= dispose() };
}
