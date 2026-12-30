import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ControlApi } from '../../contract.js';
import { startControlServer } from '../server.js';

const calls: string[] = [];
const api = {
  async progress(req: { message: string }) { calls.push(`progress:${req.message.length}`); },
  async log(req: { level: string; message: string }) { calls.push(`log:${req.message.length}`); },
} as unknown as ControlApi;

interface Wire {
  socket: net.Socket;
  lines: Record<string, unknown>[];
  ended: () => boolean;
}

async function connect(socketPath: string): Promise<Wire> {
  const socket = net.connect(socketPath);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  const lines: Record<string, unknown>[] = [];
  let ended = false;
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line) lines.push(JSON.parse(line));
    }
  });
  socket.on('end', () => { ended = true; });
  socket.on('close', () => { ended = true; });
  // The server closes an oversized connection, which can surface as a reset while we still write.
  socket.on('error', () => {});
  return { socket, lines, ended: () => ended };
}

async function until(ready: () => boolean, what: string, ms = 5_000) {
  const deadline = performance.now() + ms;
  while (!ready()) {
    if (performance.now() >= deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function withServer(run: (socketPath: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-control-'));
  const socketPath = path.join(dir, 'control.sock');
  const server = await startControlServer(api, socketPath);
  try {
    await run(socketPath);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a request line over 1 MiB is refused by id 0 and the connection ends', async () => {
  calls.length = 0;
  await withServer(async socketPath => {
    const wire = await connect(socketPath);
    wire.socket.write(JSON.stringify({ id: 1, method: 'progress', params: { message: 'before' } }) + '\n');
    wire.socket.write('x'.repeat(1_100_000));
    await until(() => wire.lines.length >= 2 && wire.ended(), 'the refusal and the end of the connection');
    assert.deepEqual(wire.lines[0], { id: 1, ok: true, result: null });
    assert.deepEqual(wire.lines[1], {
      id: 0, ok: false, error: { code: 'bad_request', message: 'request line exceeds 1 MiB' },
    });
    assert.deepEqual(calls, ['progress:6']);
    wire.socket.destroy();
  });
});

test('a complete line over 1 MiB is refused without reaching the control API', async () => {
  calls.length = 0;
  await withServer(async socketPath => {
    const wire = await connect(socketPath);
    wire.socket.write(JSON.stringify({ id: 7, method: 'progress', params: { message: 'y'.repeat(1_100_000) } }) + '\n');
    await until(() => wire.lines.length >= 1 && wire.ended(), 'the refusal and the end of the connection');
    assert.deepEqual(wire.lines[0], {
      id: 0, ok: false, error: { code: 'bad_request', message: 'request line exceeds 1 MiB' },
    });
    assert.deepEqual(calls, []);
    wire.socket.destroy();
  });
});

test('a line just under the cap is still served, and the server keeps serving new connections', async () => {
  calls.length = 0;
  await withServer(async socketPath => {
    const first = await connect(socketPath);
    first.socket.write(JSON.stringify({ id: 2, method: 'log', params: { level: 'info', message: 'z'.repeat(1_000_000) } }) + '\n');
    await until(() => first.lines.length >= 1, 'the large request to be answered');
    assert.deepEqual(first.lines[0], { id: 2, ok: true, result: null });
    assert.deepEqual(calls, ['log:1000000']);

    const second = await connect(socketPath);
    second.socket.write(JSON.stringify({ id: 3, method: 'progress', params: { message: 'after' } }) + '\n');
    await until(() => second.lines.length >= 1, 'the next connection to be answered');
    assert.deepEqual(second.lines[0], { id: 3, ok: true, result: null });
    assert.deepEqual(calls, ['log:1000000', 'progress:5']);
    first.socket.destroy();
    second.socket.destroy();
  });
});
