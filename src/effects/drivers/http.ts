import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { text } from 'node:stream/consumers';
import type { DestinationContext, DestinationDriver } from '../../contract.js';

export interface HttpDriverOptions {
  id: string;
  /** POST the JSON request. The successful response body is the receipt. */
  url: string | URL;
  /**
   * GET ?key=<effect_key> returns { found, receipt? }. A 404 or found:false
   * authorizes another POST, so a non-deduplicating receiver must also
   * account for requests still in flight when answering this lookup.
   */
  queryUrl?: string | URL;
  /** The receiver guarantees deduplication on Idempotency-Key. */
  dedupe?: boolean;
}

// Only known, deterministic rejections establish that nothing was applied.
// A timeout, key conflict or unrecognized 4xx may leave the outcome unresolved.
const refusals = new Set([
  400, 401, 402, 403, 404, 405, 406, 407, 410, 411, 412, 413, 414, 415, 416, 417,
  421, 422, 423, 424, 426, 428, 431, 451,
]);

function endpoint(url: string | URL): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('effect endpoints require HTTP or HTTPS');
  }
  return parsed;
}

// One ClientRequest, with no redirect handling or retry. Keep the deadline in
// force through the last byte of the response, including a stalled body.
async function exchange(url: URL, ctx: DestinationContext, post?: { key: string; body: string }) {
  if (ctx.timeout_ms <= 0) throw new Error('destination timeout');
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(ctx.timeout_ms)]);
  signal.throwIfAborted();
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(url, {
      signal,
      method: post ? 'POST' : 'GET',
      headers: post && {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(post.body),
        'Idempotency-Key': post.key,
      },
    }, resolve);
    req.on('error', reject);
    req.end(post?.body);
  });
  const body = await text(response);
  return { status: response.statusCode ?? 0, body, contentType: response.headers['content-type'] };
}

export function createHttpDriver({ id, url, queryUrl, dedupe = false }: HttpDriverOptions): DestinationDriver {
  const sendEndpoint = endpoint(url);
  const lookup = queryUrl === undefined ? undefined : endpoint(queryUrl);
  return {
    id,
    capabilities: { dedupe, query: lookup !== undefined },

    async send(key, request, ctx) {
      try {
        const { status, body, contentType } = await exchange(sendEndpoint, ctx, {
          key, body: JSON.stringify(request),
        });
        if (status >= 200 && status < 300) {
          const receipt = body && contentType?.includes('json') ? JSON.parse(body) : body || null;
          return { outcome: 'accepted', receipt };
        }
        return { outcome: refusals.has(status) ? 'refused' : 'unknown', reason: `HTTP ${status}` };
      } catch (error) {
        return { outcome: 'unknown', reason: error instanceof Error ? error.message : 'HTTP request failed' };
      }
    },

    async query(key, _request, ctx) {
      if (!lookup) throw new Error('destination query is disabled');
      const target = new URL(lookup);
      target.searchParams.set('key', key);
      const { status, body } = await exchange(target, ctx);
      if (status === 404) return { found: false };
      if (status !== 200) throw new Error(`HTTP query returned ${status}`);
      const result = JSON.parse(body);
      if (result?.found === false) return { found: false };
      if (result?.found !== true) throw new Error('invalid destination query response');
      return { found: true, receipt: 'receipt' in result ? result.receipt : result };
    },
  };
}
