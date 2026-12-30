/**
 * SDK-mediated egress (architecture §7): `bp.fetch()` speaks newline-delimited JSON over
 * BP_EGRESS_SOCKET to the runtime's proxy. Bodies are strings; non-UTF-8 payloads use
 * body_encoding "base64" in both directions. A denial is a typed EgressError with code 'denied'.
 *
 * One connection per fetch: the proxy is a local unix socket, so per-call framing keeps the
 * client trivial and leaves pipelining to the control channel.
 */

import net from 'node:net';
import { StringDecoder } from 'node:string_decoder';

export type EgressErrorCode = 'denied' | 'bad_request' | 'unavailable' | 'internal';

export class EgressError extends Error {
  constructor(readonly code: EgressErrorCode, message: string) {
    super(message);
    this.name = 'EgressError';
  }
}

export interface EgressRequestInit {
  method?: string;
  headers?: Record<string, string>;
  /** string is sent as utf8; Uint8Array is sent base64. */
  body?: string | Uint8Array | null;
}

export interface EgressResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  bodyEncoding: 'utf8' | 'base64';
  text(): string;
}

const CODES: readonly EgressErrorCode[] = ['denied', 'bad_request', 'unavailable', 'internal'];

export function egressFetch(socketPath: string, url: string, init: EgressRequestInit = {}): Promise<EgressResponse> {
  if (typeof url !== 'string' || url.length === 0) {
    return Promise.reject(new EgressError('bad_request', 'fetch requires a non-empty url'));
  }
  let body: string | null = null;
  let bodyEncoding: 'utf8' | 'base64' | undefined;
  if (typeof init.body === 'string') {
    body = init.body;
    bodyEncoding = 'utf8';
  } else if (init.body instanceof Uint8Array) {
    body = Buffer.from(init.body).toString('base64');
    bodyEncoding = 'base64';
  }
  const params: Record<string, unknown> = {
    url,
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    body,
  };
  if (bodyEncoding) params.body_encoding = bodyEncoding;

  return new Promise<EgressResponse>((resolve, reject) => {
    const socket = net.connect({ path: socketPath });
    const decoder = new StringDecoder('utf8');
    let buf = '';
    let settled = false;
    const fail = (err: EgressError) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.once('error', (err) => fail(new EgressError('unavailable', `egress proxy unreachable: ${err.message}`)));
    socket.once('close', () => fail(new EgressError('unavailable', 'egress proxy closed before responding')));
    socket.once('connect', () => socket.write(JSON.stringify({ id: 1, method: 'fetch', params }) + '\n'));
    socket.on('data', (chunk: Buffer) => {
      buf += decoder.write(chunk);
      const nl = buf.indexOf('\n');
      if (nl < 0 || settled) return;
      const line = buf.slice(0, nl);
      settled = true;
      socket.end();
      let resp: { ok?: unknown; result?: Record<string, unknown>; error?: { code?: unknown; message?: unknown } };
      try {
        resp = JSON.parse(line);
      } catch {
        reject(new EgressError('internal', 'malformed response from egress proxy'));
        return;
      }
      if (resp.ok !== true) {
        const code = resp.error?.code;
        const message = typeof resp.error?.message === 'string' ? resp.error.message : 'egress request failed';
        reject(new EgressError(CODES.includes(code as EgressErrorCode) ? (code as EgressErrorCode) : 'internal', message));
        return;
      }
      const r = resp.result ?? {};
      const encoding = r.body_encoding === 'base64' ? 'base64' : 'utf8';
      const raw = typeof r.body === 'string' ? r.body : '';
      const bytes = encoding === 'base64' ? new Uint8Array(Buffer.from(raw, 'base64')) : new TextEncoder().encode(raw);
      resolve({
        status: typeof r.status === 'number' ? r.status : 0,
        headers: (r.headers ?? {}) as Record<string, string>,
        body: bytes,
        bodyEncoding: encoding,
        text: () => new TextDecoder().decode(bytes),
      });
    });
  });
}