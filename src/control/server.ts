/**
 * Runtime side of the control socket (architecture §5).
 *
 * Newline-delimited JSON over a unix socket. Requests may be pipelined; each line is handled
 * independently so responses may be out of order and are matched by `id`.
 *
 * Fencing convention: the injected ControlApi signals a lost claim by throwing an Error whose
 * `code` is a WireErrorCode (or whose `name` is 'FencedOutError'). Anything else maps to
 * `internal`. A malformed line or an unknown method is answered with `bad_request`; when the
 * line cannot be parsed there is no id to echo, so the response carries id 0.
 */

import net from 'node:net';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { ControlApi } from '../contract.js';
import type { WireErrorCode, WireResponse } from '../ports.js';

const METHODS = ['stepStart', 'stepComplete', 'artifact', 'effect', 'progress', 'log', 'browser'] as const;
type Method = (typeof METHODS)[number];

const ERROR_CODES: readonly WireErrorCode[] = ['fenced_out', 'bad_request', 'not_found', 'unavailable', 'internal'];

/**
 * Longest accepted request line, in characters. An adapter that never sends a newline would
 * otherwise grow the runtime's buffer without bound, so the connection is closed instead.
 */
const MAX_LINE_LENGTH = 1_048_576;

export interface ControlServer {
  socketPath: string;
  close(): Promise<void>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isOrdinal(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** Returns an error message when params are invalid for the method, null when valid. */
function validateParams(method: Method, params: unknown): string | null {
  if (!isRecord(params)) return 'params must be an object';
  switch (method) {
    case 'browser': return null;
    case 'stepStart':
      if (!isOrdinal(params.ordinal)) return 'stepStart requires integer ordinal >= 0';
      if (!isNonEmptyString(params.name)) return 'stepStart requires a non-empty name';
      if (params.input_version !== undefined && typeof params.input_version !== 'string') return 'input_version must be a string';
      return null;
    case 'stepComplete':
      if (!isOrdinal(params.ordinal)) return 'stepComplete requires integer ordinal >= 0';
      if (!('output' in params)) return 'stepComplete requires output';
      return null;
    case 'artifact':
      if (!isNonEmptyString(params.uri)) return 'artifact requires a non-empty uri';
      if (params.digest !== undefined && typeof params.digest !== 'string') return 'digest must be a string';
      if (params.bytes !== undefined && (typeof params.bytes !== 'number' || !Number.isFinite(params.bytes))) return 'bytes must be a number';
      if (params.step_ordinal !== undefined && !isOrdinal(params.step_ordinal)) return 'step_ordinal must be an integer >= 0';
      return null;
    case 'effect':
      if (!isNonEmptyString(params.effect_key)) return 'effect requires a non-empty effect_key';
      if (!isNonEmptyString(params.destination)) return 'effect requires a non-empty destination';
      if (!('request' in params)) return 'effect requires request';
      if (params.step_ordinal !== undefined && !isOrdinal(params.step_ordinal)) return 'step_ordinal must be an integer >= 0';
      return null;
    case 'progress':
      if (typeof params.message !== 'string') return 'progress requires a message string';
      if (params.percent !== undefined && (typeof params.percent !== 'number' || !Number.isFinite(params.percent))) return 'percent must be a number';
      return null;
    case 'log':
      if (!['debug', 'info', 'warn', 'error'].includes(params.level as string)) return 'log requires level debug|info|warn|error';
      if (typeof params.message !== 'string') return 'log requires a message string';
      return null;
  }
}

function wireError(err: unknown): { code: WireErrorCode; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code)) {
    return { code: code as WireErrorCode, message };
  }
  if ((err as { name?: unknown } | null)?.name === 'FencedOutError') {
    return { code: 'fenced_out', message };
  }
  return { code: 'internal', message };
}

export function startControlServer(api: ControlApi, socketPath: string): Promise<ControlServer> {
  if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);

  const sockets = new Set<net.Socket>();
  const server = net.createServer((conn) => {
    sockets.add(conn);
    const decoder = new StringDecoder('utf8');
    let buf = '';

    const send = (resp: WireResponse) => {
      if (!conn.destroyed && conn.writable) conn.write(JSON.stringify(resp) + '\n');
    };

    // An oversized line has no id to answer by, so the response carries id 0 and the connection
    // ends: nothing after the cap is buffered or handled.
    let closed = false;
    const oversize = () => {
      if (closed) return;
      closed = true;
      buf = '';
      send({ id: 0, ok: false, error: { code: 'bad_request', message: 'request line exceeds 1 MiB' } });
      conn.end();
    };

    const handleLine = async (line: string) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        send({ id: 0, ok: false, error: { code: 'bad_request', message: 'malformed JSON line' } });
        return;
      }
      if (!isRecord(parsed) || typeof parsed.id !== 'number' || !Number.isFinite(parsed.id)) {
        send({ id: 0, ok: false, error: { code: 'bad_request', message: 'request requires a numeric id' } });
        return;
      }
      const id = parsed.id;
      const method = parsed.method;
      if (typeof method !== 'string' || !(METHODS as readonly string[]).includes(method)) {
        send({ id, ok: false, error: { code: 'bad_request', message: `unknown method: ${String(method)}` } });
        return;
      }
      const invalid = validateParams(method as Method, parsed.params);
      if (invalid) {
        send({ id, ok: false, error: { code: 'bad_request', message: invalid } });
        return;
      }
      try {
        const fn = (api as unknown as Record<Method, (p: unknown) => Promise<unknown>>)[method as Method];
        if (!fn) {
          send({ id, ok: false, error: { code: 'bad_request', message: 'browser access disabled' } });
          return;
        }
        const result = await fn.call(api, parsed.params);
        send({ id, ok: true, result: result ?? null });
      } catch (err) {
        send({ id, ok: false, error: wireError(err) });
      }
    };

    conn.on('data', (chunk: Buffer) => {
      if (closed) return;
      buf += decoder.write(chunk);
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        if (nl > MAX_LINE_LENGTH) return oversize();
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        void handleLine(line);
      }
      if (buf.length > MAX_LINE_LENGTH) oversize();
    });
    conn.on('end', () => conn.end());
    conn.on('error', () => conn.destroy());
    conn.on('close', () => sockets.delete(conn));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.removeListener('error', reject);
      resolve({
        socketPath,
        close: () =>
          new Promise<void>((res) => {
            for (const s of sockets) s.destroy();
            sockets.clear();
            server.close(() => res());
          }),
      });
    });
  });
}