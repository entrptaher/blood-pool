import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { AdapterInvocation, ControlApi } from '../../contract.js';
import { startControlServer } from '../../control/server.js';
import { pack } from '../pack.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp('/tmp/bp-pack-');
  const dir = join(root, 'out');
  await mkdir(dir);
  const steps: AdapterInvocation['steps'] = [];
  const calls: string[] = [];
  const effectKeys: string[] = [];
  const control = {
    async stepStart({ ordinal, name }: { ordinal: number; name: string }) {
      calls.push('start ' + name);
      return { ordinal, name, state: 'running' };
    },
    async stepComplete({ ordinal, output }: { ordinal: number; output: unknown }) {
      const name = calls.at(-1)!.slice(6);
      calls.push('done ' + name);
      const record = { ordinal, name, output };
      steps.push(record);
      return { ...record, state: 'completed' };
    },
    async effect({ destination, effect_key }: { destination: string; effect_key: string }) {
      effectKeys.push(effect_key);
      if (destination === 'lost') return { status: 'unknown', reason: 'lost' };
      if (destination === 'stale') throw Object.assign(new Error('expired'), { code: 'fenced_out' });
      return { status: 'confirmed', receipt: 42, attempts: 1 };
    },
  };
  const server = await startControlServer(control as unknown as ControlApi, join(root, 'control.sock'));
  t.after(async () => { await server.close(); await rm(root, { recursive: true, force: true }); });

  async function execute(bundle: string, attempt = 1) {
    const invocation: AdapterInvocation = {
      adapter: 'reports', tenant: 'acme', payload: { name: 'invoice', data: { value: 3 } },
      job_id: 'abc', attempt, generation: attempt, steps, resume_step: steps.length,
      work_dir: root, control_socket: server.socketPath,
    };
    const child = spawn(process.execPath, [bundle], { cwd: root, env: {}, timeout: 10000 });
    const exit = once(child, 'close');
    let error = '';
    child.stderr.on('data', chunk => { error += chunk; });
    child.stdout.resume();
    child.stdin.end(JSON.stringify(invocation) + '\n');
    const [code] = await exit;
    return { code, error };
  }
  return { root, dir, steps, calls, effectKeys, execute };
}

test('inline processor runs in a separate Node process and replays only completed steps', async t => {
  const f = await fixture(t);
  const bundle = await pack('reports', async (job, ctx) => {
    const value = await ctx.step('read', () => {
      if (job.attempt > 1) throw new Error('checkpoint repeated');
      return job.data.value;
    });
    const receipt = await ctx.effect<number>('mail', { value }, 'deliver');
    if (job.attempt === 1) throw new Error('crash after receipt');
    if (job.attempt === 3) throw new Error('completed processor repeated');
    return { value, receipt, id: job.id, name: job.name, attempt: job.attempt };
  }, f.dir);
  assert.match((await f.execute(bundle)).error, /crash after receipt/);
  assert.equal(f.steps.length, 2);
  assert.deepEqual(await f.execute(bundle, 2), { code: 0, error: '' });
  assert.deepEqual(f.steps.at(-1), {
    ordinal: 2, name: '$result', output: { value: 3, receipt: 42, id: 'abc', name: 'invoice', attempt: 2 },
  });
  assert.deepEqual(f.effectKeys, ['abc:1:deliver']);
  const count = f.calls.length;
  assert.deepEqual(await f.execute(bundle, 3), { code: 0, error: '' });
  assert.equal(f.calls.length, count);
  f.steps.pop();
  f.steps[0]!.name = 'other';
  assert.match((await f.execute(bundle, 4)).error, /checkpoint order/);
  assert.equal(f.calls.length, count);
});

test('bundles a TypeScript module and npm dependencies without executing them on the host', async t => {
  const f = await fixture(t);
  const src = join(f.root, 'src');
  const dep = join(src, 'node_modules', 'demo-dep');
  await mkdir(dep, { recursive: true });
  await writeFile(join(dep, 'index.js'), 'module.exports = require("node:path").basename;');
  await writeFile(join(src, 'file.ts'), 'export const file: string = "/test/source";');
  await writeFile(join(src, '.env'), 'UNRELATED=not-in-output');
  await writeFile(join(src, 'main.ts'), `
    import basename from 'demo-dep';
    import { file } from './file.js';
    if (process.pid === ${process.pid}) throw new Error('handler executed during build');
    export default (job: { name: string }) => [basename(file), job.name];
  `);
  const bundle = await pack('reports', pathToFileURL(join(src, 'main.ts')), f.dir);
  assert.deepEqual(await readdir(f.dir), ['processor.mjs']);
  assert(!(await readFile(bundle, 'utf8')).includes('not-in-output'));
  await rm(src, { recursive: true });
  assert.deepEqual(await f.execute(bundle), { code: 0, error: '' });
  assert.deepEqual(f.steps[0]?.output, ['source', 'invoice']);
});

test('lost and fenced effects never commit a final checkpoint, even if caught', async t => {
  for (const [destination, code] of [['lost', 2], ['stale', 9]] as const) {
    const f = await fixture(t);
    const file = join(f.root, 'processor.js');
    await writeFile(file, `export default async (_, ctx) => ctx.effect('${destination}', {}).catch(() => 'ignored');`);
    const bundle = await pack('reports', file, f.dir);
    assert.equal((await f.execute(bundle)).code, code);
    assert.deepEqual(f.steps, []);
  }
});

test('rejects nested steps and reports unsupported inline closures', async t => {
  const nested = await fixture(t);
  const bundle = await pack('reports', async (_, ctx) => {
    return ctx.step('outer', () => ctx.step('inner', () => true));
  }, nested.dir);
  assert.match((await nested.execute(bundle)).error, /Await each step/);
  assert.deepEqual(nested.steps, []);
  const captured = await fixture(t);
  const token = 'worker-secret';
  const file = await pack('reports', () => token, captured.dir);
  assert(!(await readFile(file, 'utf8')).includes('worker-secret'));
  assert.match((await captured.execute(file)).error, /captured variables/);
});

test('browser writes survive receipt loss and never repeat a confirmed action', async t => {
  const f = await fixture(t);
  const bundle = await pack('reports', async (job, ctx) => {
    const result = await ctx.browserWrite('order', {
      async submit(ref) { throw new Error('lost ' + ref); },
      async lookup(ref) {
        if (job.attempt !== 2) throw new Error('unnecessary lookup');
        return { ref };
      },
    });
    if (job.attempt === 2) throw new Error('after receipt');
    return result;
  }, f.dir);
  assert.match((await f.execute(bundle)).error, /lost abc:0:order/);
  assert.match((await f.execute(bundle, 2)).error, /after receipt/);
  assert.equal((await f.execute(bundle, 3)).code, 0);
  assert.deepEqual(f.steps.at(-1)?.output, { via: 'lookup', receipt: { ref: 'abc:0:order' } });
});

test('a caught ambiguous browser write cannot complete, change policy or submit again', async t => {
  const f = await fixture(t);
  const bundle = await pack('reports', async (job, ctx) => {
    return ctx.browserWrite('order', {
      destinationDeduplicates: job.attempt === 4,
      async submit() { throw new Error('submitted'); },
      async lookup() {
        if (job.attempt === 2) throw new Error('lookup offline');
        return null;
      },
    }).catch(() => 'ignored');
  }, f.dir);
  assert.match((await f.execute(bundle)).error, /submitted/);
  assert.match((await f.execute(bundle, 2)).error, /lookup offline/);
  assert.match((await f.execute(bundle, 3)).error, /Reconcile/);
  assert.match((await f.execute(bundle, 4)).error, /checkpoint order/);
  assert.equal(f.steps.length, 1);
});

test('a failed receipt lookup blocks even a deduplicated resubmission', async t => {
  const f = await fixture(t);
  const bundle = await pack('reports', async (_, ctx) => ctx.browserWrite('order', {
    destinationDeduplicates: true,
    async submit() { throw new Error('no response'); },
    async lookup() { throw new Error('site unreachable'); },
  }), f.dir);
  assert.match((await f.execute(bundle)).error, /no response/);
  assert.match((await f.execute(bundle, 2)).error, /site unreachable/);
  assert.equal(f.steps.length, 1);
});
