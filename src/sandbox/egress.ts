import { lookup } from 'node:dns/promises';
import { chmod, lstat, unlink } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { errorMessage } from './errors.js';
import { EgressPolicy, normalizeHost } from './netpolicy.js';

export type EgressErrorCode = 'denied' | 'bad_request' | 'unavailable' | 'internal';

export interface EgressResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  body_encoding: 'utf8' | 'base64';
}

export type EgressResponse =
  | { id: number | null; ok: true; result: EgressResult }
  | { id: number | null; ok: false; error: { code: EgressErrorCode; message: string } };

/** One record per request received by the proxy, allowed or not. */
export interface EgressEvent {
  id: number | null;
  method: string | null;
  /** Origin and path only; query strings often carry secrets. */
  url: string | null;
  host: string | null;
  address: string | null;
  outcome: 'allowed' | EgressErrorCode;
  status: number | null;
  bytes: number;
  duration_ms: number;
  message: string | null;
}

export type Resolver = (host: string) => Promise<string[]>;

export interface EgressOptions {
  onRequest?: (event: EgressEvent) => void | Promise<void>;
  maxResponseBytes?: number;
  maxRequestBytes?: number;
  timeoutMs?: number;
  maxConcurrent?: number;
  resolve?: Resolver;
}

export interface EgressProxyOptions extends EgressOptions {
  socketPath: string;
  allowlist: readonly string[];
}

export interface EgressProxy {
  socketPath: string;
  close(): Promise<void>;
}

export const EGRESS_DEFAULTS = {
  maxResponseBytes: 10 * 1024 * 1024,
  maxRequestBytes: 4 * 1024 * 1024,
  timeoutMs: 30_000,
  maxConcurrent: 16,
};

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const DROPPED_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'transfer-encoding',
  'content-length',
  'upgrade',
  'te',
  'trailer',
  'expect',
]);

class EgressError extends Error {
  constructor(readonly code: EgressErrorCode, message: string) {
    super(message);
  }
}

const defaultResolve: Resolver = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function encodeBody(buf: Buffer): Pick<EgressResult, 'body' | 'body_encoding'> {
  if (!buf.includes(0)) {
    try {
      return { body: strictUtf8.decode(buf), body_encoding: 'utf8' };
    } catch {
      // fall through to base64
    }
  }
  return { body: buf.toString('base64'), body_encoding: 'base64' };
}

interface ParsedRequest {
  url: URL;
  host: string;
  method: string;
  headers: Record<string, string>;
  body: Buffer | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function bad(message: string): never {
  throw new EgressError('bad_request', message);
}

function parseRequest(params: unknown): ParsedRequest {
  if (!isObject(params)) bad('params must be an object');
  if (typeof params.url !== 'string') bad('url must be a string');
  let url: URL;
  try {
    url = new URL(params.url);
  } catch {
    bad('url is not a valid absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') bad('only http and https URLs are supported');
  if (url.username || url.password) bad('credentials in the URL are not supported');

  const rawMethod = params.method ?? 'GET';
  if (typeof rawMethod !== 'string' || !METHODS.has(rawMethod.toUpperCase())) bad('unsupported HTTP method');
  const method = rawMethod.toUpperCase();

  const headers: Record<string, string> = Object.create(null) as Record<string, string>;
  const rawHeaders = params.headers ?? {};
  if (!isObject(rawHeaders)) bad('headers must be an object');
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (typeof v !== 'string') bad(`header ${k} must be a string`);
    try {
      http.validateHeaderName(k);
      http.validateHeaderValue(k, v);
    } catch {
      bad(`invalid header ${JSON.stringify(k)}`);
    }
    const name = k.toLowerCase();
    if (!DROPPED_HEADERS.has(name)) headers[name] = v;
  }

  const enc = params.body_encoding ?? 'utf8';
  if (enc !== 'utf8' && enc !== 'base64') bad("body_encoding must be 'utf8' or 'base64'");
  let body: Buffer | null = null;
  if (params.body !== undefined && params.body !== null) {
    if (typeof params.body !== 'string') bad('body must be a string or null');
    body = Buffer.from(params.body, enc);
    if (body.length > 0 && (method === 'GET' || method === 'HEAD')) bad(`${method} cannot carry a body`);
  }
  return { url, host: normalizeHost(url.hostname), method, headers, body };
}

function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function send(
  req: ParsedRequest,
  address: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ result: EgressResult; bytes: number }> {
  return new Promise((resolve, reject) => {
    const secure = req.url.protocol === 'https:';
    const headers: Record<string, string> = { ...req.headers, host: req.url.host, connection: 'close' };
    if (req.body && req.body.length > 0) headers['content-length'] = String(req.body.length);
    const tooLarge = () => new EgressError('denied', `response exceeds the ${maxBytes} byte limit`);

    // Connect to the vetted address so a second DNS answer cannot redirect the connection.
    const out = (secure ? https : http).request({
      host: address,
      port: req.url.port || (secure ? 443 : 80),
      method: req.method,
      path: req.url.pathname + req.url.search,
      headers,
      agent: false,
      signal,
      ...(secure && !net.isIP(req.host) ? { servername: req.host } : {}),
    });
    out.on('error', reject);
    out.on('response', (res) => {
      const declared = Number(res.headers['content-length'] ?? 0);
      if (req.method !== 'HEAD' && declared > maxBytes) {
        reject(tooLarge());
        out.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (c: Buffer) => {
        bytes += c.length;
        if (bytes > maxBytes) {
          reject(tooLarge());
          out.destroy();
          return;
        }
        chunks.push(c);
      });
      res.on('error', reject);
      res.on('close', () => {
        if (!res.complete) reject(signal.aborted ? signal.reason : new Error('upstream closed early'));
      });
      res.on('end', () => {
        const outHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (v !== undefined) outHeaders[k] = Array.isArray(v) ? v.join(', ') : v;
        }
        resolve({
          bytes,
          result: { status: res.statusCode ?? 0, headers: outHeaders, ...encodeBody(Buffer.concat(chunks)) },
        });
      });
    });
    out.end(req.body && req.body.length > 0 ? req.body : undefined);
  });
}

export async function startEgressProxy(opts: EgressProxyOptions): Promise<EgressProxy> {
  const policy = new EgressPolicy(opts.allowlist);
  const maxResponse = opts.maxResponseBytes ?? EGRESS_DEFAULTS.maxResponseBytes;
  const maxRequest = opts.maxRequestBytes ?? EGRESS_DEFAULTS.maxRequestBytes;
  const timeoutMs = opts.timeoutMs ?? EGRESS_DEFAULTS.timeoutMs;
  const maxConcurrent = opts.maxConcurrent ?? EGRESS_DEFAULTS.maxConcurrent;
  const resolve = opts.resolve ?? defaultResolve;
  const sockets = new Set<net.Socket>();
  const inflight = new Set<AbortController>();
  let closed = false;

  async function perform(req: ParsedRequest, ev: EgressEvent, signal: AbortSignal): Promise<EgressResult> {
    if (!policy.hostAllowed(req.host)) {
      throw new EgressError('denied', 'host not in manifest egress allowlist');
    }
    let addresses: string[];
    if (net.isIP(req.host)) {
      addresses = [req.host];
    } else {
      try {
        addresses = await abortable(resolve(req.host), signal);
      } catch (err) {
        if (signal.aborted) throw err;
        throw new EgressError('unavailable', `cannot resolve ${req.host}`);
      }
    }
    if (addresses.length === 0) throw new EgressError('unavailable', `cannot resolve ${req.host}`);
    const forbidden = addresses.find((a) => !policy.addressAllowed(a));
    if (forbidden !== undefined) {
      ev.address = forbidden;
      throw new EgressError('denied', `${req.host} resolves to ${forbidden}, a private or loopback address that is not explicitly allowlisted`);
    }
    // Prefer IPv4, which is the more commonly routed family.
    const address = addresses.find((a) => net.isIP(a) === 4) ?? addresses[0]!;
    ev.address = address;
    const { result, bytes } = await abortable(send(req, address, maxResponse, signal), signal);
    ev.status = result.status;
    ev.bytes = bytes;
    return result;
  }

  async function handle(line: string | null, overloaded: boolean): Promise<EgressResponse> {
    const started = performance.now();
    const ev: EgressEvent = {
      id: null, method: null, url: null, host: null, address: null,
      outcome: 'allowed', status: null, bytes: 0, duration_ms: 0, message: null,
    };
    let response: EgressResponse;
    const ac = new AbortController();
    inflight.add(ac);
    const timer = setTimeout(
      () => ac.abort(new EgressError('unavailable', `request timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    try {
      if (line === null) bad(`request exceeds the ${maxRequest} byte limit`);
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        bad('request is not valid JSON');
      }
      if (!isObject(msg)) bad('request must be a JSON object');
      if (typeof msg.id !== 'number' || !Number.isFinite(msg.id)) bad('id must be a number');
      ev.id = msg.id;
      if (msg.method !== 'fetch') bad(`unknown method ${JSON.stringify(msg.method)}`);
      const req = parseRequest(msg.params);
      ev.method = req.method;
      ev.url = req.url.origin + req.url.pathname;
      ev.host = req.host;
      if (overloaded) throw new EgressError('unavailable', 'too many concurrent egress requests');
      if (closed) throw new EgressError('unavailable', 'egress proxy is closed');
      response = { id: ev.id, ok: true, result: await perform(req, ev, ac.signal) };
    } catch (err) {
      const e = err instanceof EgressError ? err : new EgressError('unavailable', `upstream request failed: ${errorMessage(err)}`);
      ev.outcome = e.code;
      ev.message = e.message;
      response = { id: ev.id, ok: false, error: { code: e.code, message: e.message } };
    } finally {
      clearTimeout(timer);
      inflight.delete(ac);
    }
    ev.duration_ms = Math.round(performance.now() - started);
    if (opts.onRequest) {
      try {
        await opts.onRequest(ev);
      } catch {
        return { id: ev.id, ok: false, error: { code: 'internal', message: 'could not record egress request' } };
      }
    }
    return response;
  }

  const server = net.createServer((sock) => {
    sockets.add(sock);
    let active = 0;
    let pending: Buffer[] = [];
    let pendingBytes = 0;
    const reply = (r: EgressResponse) => {
      if (!sock.destroyed && sock.writable) sock.write(JSON.stringify(r) + '\n');
    };
    sock.on('error', () => sock.destroy());
    sock.on('close', () => sockets.delete(sock));
    sock.on('data', (chunk: Buffer) => {
      let rest = chunk;
      for (;;) {
        const nl = rest.indexOf(10);
        const part = nl < 0 ? rest : rest.subarray(0, nl);
        pendingBytes += part.length;
        if (pendingBytes > maxRequest) {
          sock.removeAllListeners('data');
          sock.pause();
          void handle(null, false).then((r) => {
            reply(r);
            sock.end();
            sock.destroySoon();
          });
          return;
        }
        pending.push(part);
        if (nl < 0) return;
        const line = Buffer.concat(pending).toString('utf8');
        pending = [];
        pendingBytes = 0;
        rest = rest.subarray(nl + 1);
        if (line.trim() === '') continue;
        const overloaded = active >= maxConcurrent;
        active++;
        void handle(line, overloaded).then(reply).finally(() => active--);
      }
    });
  });

  // Replace a stale socket, never an unrelated file.
  const existing = await lstat(opts.socketPath).catch(() => null);
  if (existing) {
    if (!existing.isSocket()) throw new Error(`egress socket path exists and is not a socket: ${opts.socketPath}`);
    await unlink(opts.socketPath);
  }
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(opts.socketPath, () => {
      server.off('error', reject);
      resolveListen();
    });
  });
  await chmod(opts.socketPath, 0o600);

  let closing: Promise<void> | null = null;
  return {
    socketPath: opts.socketPath,
    close() {
      closing ??= new Promise<void>((done) => {
        closed = true;
        for (const ac of inflight) ac.abort(new EgressError('unavailable', 'egress proxy is closed'));
        for (const s of sockets) s.destroy();
        server.close(() => done());
      });
      return closing;
    },
  };
}
