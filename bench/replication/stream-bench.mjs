// Exercise stream.mjs through its actual Unix sockets, without a VM.
// node stream-bench.mjs secondary BIND_IP PORT PAIR CERT_DIR >secondary.json
// node stream-bench.mjs primary TARGET_IP PORT PAIR CERT_DIR >primary.json
// node stream-bench.mjs verify primary.json secondary.json
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const sizes = [4096, 65536, 1048576, 4194304];
const rounds = 5;
const roles = ['primary', 'secondary'];

function summary(samples) {
  assert.equal(samples.length, sizes.length * rounds);
  return sizes.map((bytes, index) => {
    const times = Array.from({ length: rounds }, (_, i) => {
      const sample = samples[i * sizes.length + index];
      assert.equal(sample.bytes, bytes);
      assert(Number.isSafeInteger(sample.ackNs) && sample.ackNs > 0);
      return sample.ackNs / 1e6;
    }).sort((a,b) => a-b);
    const medianMs = times[Math.floor(rounds / 2)];
    const round = n => Number(n.toFixed(3));
    return { bytes, rounds, medianMs: round(medianMs), maxMs: round(times.at(-1)),
      medianMiBps: round(bytes * 1000 / (1024 * 1024 * medianMs)) };
  });
}

// Preserve bytes crossing frame boundaries, including ACKs coalesced with data.
function reader(socket) {
  const stream = socket[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0);
  return async size => {
    const frame = Buffer.allocUnsafe(size);
    let pos = 0;
    while (pos < size) {
      if (!chunk.length) {
        const result = await stream.next();
        if (result.done) throw new Error('Connection lost before a complete frame');
        chunk = result.value;
      }
      const consumed = chunk.copy(frame, pos);
      pos += consumed;
      chunk = chunk.subarray(consumed);
    }
    return frame;
  };
}

async function measure(socket, role, pair) {
  socket.setTimeout(90_000, () => socket.destroy(new Error('Benchmark idle timeout')));
  const read = reader(socket);
  const transcript = createHash('sha256');
  const samples = [];
  // First exchange pays the handshake cost, outside the steady-state timings.
  const start = process.hrtime.bigint();
  const nonce = role === 'primary' ? randomBytes(32) : await read(32);
  socket.write(nonce);
  if (role === 'primary') assert(nonce.equals(await read(32)), 'Handshake mismatch');
  const firstEchoMs = role === 'primary' ? Number(process.hrtime.bigint() - start) / 1e6 : undefined;
  transcript.update(nonce);
  const hash = data => createHash('sha256').update(data).digest();
  for (let trial = 0; trial < rounds; trial++) {
    for (const bytes of sizes) {
      for (const sender of roles) {
        if (role === sender) {
          const payload = randomBytes(bytes);
          const expected = hash(payload);
          const sent = process.hrtime.bigint();
          socket.write(payload);
          const receipt = await read(32);
          const ackNs = Number(process.hrtime.bigint() - sent);
          assert(expected.equals(receipt), 'Corrupted payload or wrong ACK');
          samples.push({ bytes, ackNs });
          transcript.update(receipt);
        } else {
          const receipt = hash(await read(bytes));
          socket.write(receipt);
          transcript.update(receipt);
        }
      }
    }
  }
  const digest = transcript.digest();
  if (role === 'primary') socket.write(digest);
  assert(digest.equals(await read(32)), 'Inconsistent receipt history');
  if (role === 'secondary') {
    socket.write(digest);
    // Do not kill the bridge until the primary has received our final reply.
    await once(socket, 'end');
  }
  return { role, pair, node: process.version, finished: new Date().toISOString(),
    transcriptSha256: digest.toString('hex'), firstEchoMs, samples, summary: summary(samples) };
}

async function run(role, host, port, pair, certDir) {
  const cwd = mkdtempSync('/tmp/bp-stream-');
  const path = join(cwd, 'colo11.sock');
  let server, socket, child;
  try {
    if (role === 'secondary') {
      server = net.createServer();
      server.listen(path);
      await once(server, 'listening');
      chmodSync(path, 0o600);
    }
    const bridge = fileURLToPath(new URL('./stream.mjs', import.meta.url));
    child = spawn(process.execPath, [bridge, role, host, port, pair, resolve(certDir)], { cwd });
    const lines = createInterface({ input: child.stdout });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    const died = once(child, 'close').then(() => {
      throw new Error(errors.trim() || 'Bridge stopped before connection');
    });
    const pending = server && once(server, 'connection');
    const [ready] = await Promise.race([once(lines, 'line'), died]);
    assert.equal(ready, role + ' ready');
    console.error(ready);
    if (server) {
      [socket] = await Promise.race([pending, died]);
      server.close();
    } else {
      socket = net.connect(path);
      await once(socket, 'connect');
    }
    return await measure(socket, role, pair);
  } finally {
    // A completed test deliberately closes stream.mjs's single-use sockets.
    socket?.destroy();
    if (server?.listening) server.close();
    if (child) {
      child.kill();
      if (child.exitCode === null && !child.signalCode) await once(child, 'close');
    }
    rmSync(cwd, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args[0] === 'verify' && args.length === 3) {
  const reports = args.slice(1).map(file => JSON.parse(readFileSync(file, 'utf8')));
  const [a, b] = reports;
  assert.equal(a.pair, b.pair);
  assert.match(a.transcriptSha256, /^[a-f0-9]{64}$/);
  assert.equal(a.transcriptSha256, b.transcriptSha256);
  for (const [i, report] of reports.entries()) {
    assert.equal(report.role, roles[i]);
    assert.deepEqual(report.summary, summary(report.samples));
    console.log(report.role, report.summary);
  }
} else {
  assert(args.length === 5 && roles.includes(args[0]), 'Expected ROLE IP PORT PAIR CERT_DIR');
  console.log(JSON.stringify(await run(...args), null, 2));
}
