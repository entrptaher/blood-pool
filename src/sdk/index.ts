/**
 * Public adapter API. An adapter reads its AdapterInvocation from stdin, connects to the control
 * socket, and does all runtime interaction through `bp`. Effects go through bp.effect; the only
 * network path is bp.fetch over the egress proxy.
 */

import { StringDecoder } from 'node:string_decoder';
import type { AdapterInvocation, ControlApi, EffectOutcome, StepRecord } from '../contract.js';
import { ControlClient, ControlError, FencedOutError } from './client.js';
import { egressFetch, EgressError, type EgressRequestInit, type EgressResponse } from './egress.js';

export { ControlClient, ControlError, FencedOutError } from './client.js';
export { egressFetch, EgressError } from './egress.js';
export type { EgressErrorCode, EgressRequestInit, EgressResponse } from './egress.js';
export type { AdapterInvocation, ControlApi } from '../contract.js';

/**
 * Stable effect identity (invariant 8): a function of job id, step ordinal and logical name
 * only — never of the attempt, generation, worker or clock.
 */
export function effectKey(jobId: string, stepOrdinal: number, name: string): string {
  return `${jobId}:${stepOrdinal}:${name}`;
}

/** Read the single JSON invocation line from stdin (the runtime closes stdin after it). */
export function readInvocation(input: NodeJS.ReadableStream = process.stdin): Promise<AdapterInvocation> {
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let buf = '';
    const finish = (line: string) => {
      cleanup();
      let inv: AdapterInvocation;
      try {
        inv = JSON.parse(line);
      } catch {
        reject(new Error('invocation on stdin is not valid JSON'));
        return;
      }
      if (
        typeof inv?.job_id !== 'string' ||
        typeof inv?.tenant !== 'string' ||
        typeof inv?.adapter !== 'string' ||
        typeof inv?.attempt !== 'number' ||
        typeof inv?.generation !== 'number' ||
        typeof inv?.resume_step !== 'number' ||
        !Array.isArray(inv?.steps) ||
        typeof inv?.control_socket !== 'string'
      ) {
        reject(new Error('invocation on stdin is missing required fields'));
        return;
      }
      resolve(inv);
    };
    const onData = (chunk: Buffer | string) => {
      buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const nl = buf.indexOf('\n');
      if (nl >= 0) finish(buf.slice(0, nl));
    };
    const onEnd = () => finish(buf.trim());
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onErr);
      input.pause();
    };
    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onErr);
  });
}

export interface Bp extends ControlApi {
  browser(request: unknown): Promise<unknown>;
  fetch(url: string, init?: EgressRequestInit): Promise<EgressResponse>;
  readonly fenced: boolean;
  close(): Promise<void>;
}

export async function connect(invocation: AdapterInvocation, opts: { egressSocket?: string } = {}): Promise<Bp> {
  const controlSocket = invocation.control_socket || process.env.BP_CONTROL_SOCKET;
  if (!controlSocket) throw new ControlError('unavailable', 'no control socket: invocation.control_socket and BP_CONTROL_SOCKET are both unset');
  const egressSocket = opts.egressSocket ?? process.env.BP_EGRESS_SOCKET;
  const client = await ControlClient.connect(controlSocket);
  return {
    get fenced() {
      return client.fenced;
    },
    browser: request => client.browser(request),
    stepStart: (req: { ordinal: number; name: string; input_version?: string }): Promise<StepRecord> => client.stepStart(req),
    stepComplete: (req: { ordinal: number; output: unknown }): Promise<StepRecord> => client.stepComplete(req),
    artifact: (req: { uri: string; digest?: string; bytes?: number; step_ordinal?: number }) => client.artifact(req),
    effect: (req: { effect_key: string; destination: string; request: unknown; step_ordinal?: number }): Promise<EffectOutcome> => client.effect(req),
    progress: (req: { message: string; percent?: number }) => client.progress(req),
    log: (req: { level: 'debug' | 'info' | 'warn' | 'error'; message: string }) => client.log(req),
    fetch: (url: string, init?: EgressRequestInit) => {
      if (!egressSocket) return Promise.reject(new EgressError('unavailable', 'BP_EGRESS_SOCKET is not set; no egress path exists'));
      return egressFetch(egressSocket, url, init);
    },
    close: () => client.close(),
  };
}