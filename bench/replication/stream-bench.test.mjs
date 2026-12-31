import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const bench = fileURLToPath(new URL('./stream-bench.mjs', import.meta.url));
const certs = fileURLToPath(new URL('./stream-certs.sh', import.meta.url));
const run = promisify(execFile);

test('cross-host harness verifies both receipt histories and rejects mixed or inconsistent reports',
  { timeout: 30000 }, async t => {
    const root = mkdtempSync('/tmp/bp-pair-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const pair = 'benchmark-test';
    const dir = join(root, 'certs');
    execFileSync('bash', [certs, pair, dir], { stdio: 'pipe' });
    assert.deepEqual(readdirSync(dir).sort(), ['primary', 'secondary']);
    const host = '127.0.0.1';
    const probe = createServer().listen(0, host);
    await once(probe, 'listening');
    const port = String(probe.address().port);
    await new Promise(resolve => probe.close(resolve));
    const start = role => run(process.execPath, [bench, role, host, port, pair, join(dir, role)],
      { timeout: 20000 });
    const standby = start('secondary');
    await Promise.race([once(standby.child.stderr, 'data'), standby]);
    const [{ stdout: first }, { stdout: second }] = await Promise.all([start('primary'), standby]);
    const a = join(root, 'a.json'), b = join(root, 'b.json');
    writeFileSync(a, first);
    writeFileSync(b, second);
    const check = () => run(process.execPath, [bench, 'verify', a, b]);
    await check();
    for (const mutate of [
      result => { result.transcriptSha256 = '0'.repeat(64); },
      result => { result.samples.pop(); },
      result => { result.summary[0].medianMs = 999; },
    ]) {
      const changed = JSON.parse(second);
      mutate(changed);
      writeFileSync(b, JSON.stringify(changed));
      await assert.rejects(check());
    }
  });
