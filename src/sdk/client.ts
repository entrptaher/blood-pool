/**
 * Adapter side of the control socket (architecture §5).
 *
 * Pipelined requests matched by id. `fenced_out` is fatal: the client throws FencedOutError and
 * every later call rejects immediately without touching the wire (invariant 9).
 */

import net from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import type { ControlApi, EffectOutcome, StepRecord } from '../contract.js';
import type { WireErrorCode } from '../ports.js';

export class FencedOutError extends Error {
  readonly code = 'fenced_out' as const;
  constructor(message = 'attempt lost ownership; stop touching the job') {
    super(message);
    this.name = 'FencedOutError';
  }
}

export class ControlError extends Error {
  constructor(readonly code: WireErrorCode, message: string) {
    super(message);
    this.name = 'ControlError';
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export class ControlClient implements ControlApi {
  private nextId = 1;
  private fencedFlag = false;
  private closedFlag = false;
  private readonly pending = new Map<number, Pending>();
  private readonly decoder = new StringDecoder('utf8');
  private buf = '';

  private constructor(private readonly socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('error', (err) => this.failAll(new ControlError('unavailable', `control socket error: ${err.message}`)));
    socket.on('close', () => {
      this.closedFlag = true;
      this.failAll(new ControlError('unavailable', 'control socket closed'));
    });
  }

  static connect(socketPath: string): Promise<ControlClient> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ path: socketPath });
      const onErr = (err: Error) => {
        socket.destroy();
        reject(new ControlError('unavailable', `cannot connect to control socket: ${err.message}`));
      };
      socket.once('error', onErr);
      socket.once('connect', () => {
        socket.removeListener('error', onErr);
        resolve(new ControlClient(socket));
      });
    });
  }

  get fenced(): boolean {
    return this.fencedFlag;
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private onData(chunk: Buffer): void {
    this.buf += this.decoder.write(chunk);
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      let resp: { id?: unknown; ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
      try {
        resp = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof resp.id !== 'number') continue;
      const p = this.pending.get(resp.id);
      if (!p) continue;
      this.pending.delete(resp.id);
      if (resp.ok === true) {
        p.resolve(resp.result);
      } else {
        const code = resp.error?.code;
        const message = typeof resp.error?.message === 'string' ? resp.error.message : 'control request failed';
        if (code === 'fenced_out') {
          this.fencedFlag = true;
          p.reject(new FencedOutError(message));
        } else {
          const known: readonly string[] = ['bad_request', 'not_found', 'unavailable', 'internal'];
          p.reject(new ControlError(known.includes(code as string) ? (code as WireErrorCode) : 'internal', message));
        }
      }
    }
  }

  private request<T>(method: string, params: unknown): Promise<T> {
    if (this.fencedFlag) return Promise.reject(new FencedOutError('client is fenced out; no further calls are allowed'));
    if (this.closedFlag || this.socket.destroyed) return Promise.reject(new ControlError('unavailable', 'control socket is closed'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.socket.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }

  browser(request: unknown): Promise<unknown> {
    return this.request('browser', request);
  }

  stepStart(req: { ordinal: number; name: string; input_version?: string }): Promise<StepRecord> {
    return this.request<StepRecord>('stepStart', req);
  }

  stepComplete(req: { ordinal: number; output: unknown }): Promise<StepRecord> {
    return this.request<StepRecord>('stepComplete', req);
  }

  artifact(req: { uri: string; digest?: string; bytes?: number; step_ordinal?: number }): Promise<{ artifact_id: number }> {
    return this.request<{ artifact_id: number }>('artifact', req);
  }

  effect(req: { effect_key: string; destination: string; request: unknown; step_ordinal?: number }): Promise<EffectOutcome> {
    return this.request<EffectOutcome>('effect', req);
  }

  async progress(req: { message: string; percent?: number }): Promise<void> {
    await this.request<unknown>('progress', req);
  }

  async log(req: { level: 'debug' | 'info' | 'warn' | 'error'; message: string }): Promise<void> {
    await this.request<unknown>('log', req);
  }

  close(): Promise<void> {
    if (this.closedFlag || this.socket.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      this.socket.once('close', () => resolve());
      this.socket.end();
    });
  }
}