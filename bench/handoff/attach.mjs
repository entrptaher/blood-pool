// Run from a built checkout with a disposable local Chromium installation.
// The first socket accepts connections but never replies. Host B is real.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createJobStore } from '../../dist/core/store.js';
import { createEmbeddedPool, migrate } from '../../dist/node/index.js';
import { createSessionBroker, startBrowserHost } from '../../dist/node/sessions.js';

const pool = await createEmbeddedPool();
const root = await mkdtemp('/tmp/bp-bench-');
const paths = ['silent', 'standby'].map(file => join(root, file));
const sockets = new Set();
let probes = 0;
const primary = createServer(socket => {
  probes++;
  sockets.add(socket);
  socket.on('error', () => socket.destroy());
  socket.on('close', () => sockets.delete(socket));
  socket.resume();
});
try {
  primary.listen(paths[0]);
  await once(primary, 'listening');
  await migrate(pool);
  const jobs = createJobStore(pool);
  for (let trial = 1; trial <= 3; trial++) {
    const { job } = await jobs.submit({ adapter: 'trial', payload: { trial } });
    const original = await jobs.claim('owner', 120);
    assert.equal(original.job.job_id, job.job_id);
    assert((await jobs.release(original, 'retry')).ok);
    const claim = await jobs.claim('next', 120);
    assert.equal(claim.generation, 2);
    const standby = await startBrowserHost({
      pool, queue: 'trial', recovery: 'checkpoint', socketPath: paths[1],
      executablePath: process.env.BP_TEST_CHROMIUM,
    });
    const broker = createSessionBroker(paths, root, claim);
    try {
      probes = 0;
      const start = performance.now();
      const result = await broker.request({ op: 'connect' });
      const elapsedMs = Math.round(performance.now() - start);
      assert.equal(result.state, 'created');
      assert.equal(standby.size, 1);
      assert.equal((await jobs.listEvents(job.job_id)).filter(e => e.kind === 'live_browser').length, 1);
      console.log(JSON.stringify({ trial, elapsedMs, probes, generation: claim.generation, state: result.state }));
    } finally {
      await broker.close();
      await standby.close();
    }
  }
} finally {
  for (const socket of sockets) socket.destroy();
  primary.close();
  await pool.end();
  await rm(root, { recursive: true, force: true });
}
