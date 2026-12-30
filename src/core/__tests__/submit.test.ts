import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson, evidenceJson } from '../json.js';
import { testCore } from './helpers.js';

const core = await testCore();
const { store } = core;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

test('a submission key is idempotent: same payload is a duplicate, another payload a conflict', async () => {
  const first = await store.submit({ adapter: 'echo', payload: { a: 1, b: [2, 3] }, submission_key: 'k1' });
  assert.equal(first.status, 'created');

  const again = await store.submit({ adapter: 'echo', payload: { b: [2, 3], a: 1 }, submission_key: 'k1' });
  assert.equal(again.status, 'duplicate');
  assert.deepEqual(again.job, first.job);

  const other = await store.submit({ adapter: 'echo', payload: { a: 1, b: [3, 2] }, submission_key: 'k1' });
  assert.equal(other.status, 'conflict');
  assert.deepEqual(other.job, first.job, 'the existing job is returned, unchanged');

  assert.equal((await store.listJobs()).length, 1);
});

test('submission keys belong to one tenant, and jobs without a key are never merged', async () => {
  const req = { adapter: 'echo', payload: {}, submission_key: 'k1' };
  assert.equal((await store.submit({ ...req, tenant: 'a' })).status, 'created');
  assert.equal((await store.submit({ ...req, tenant: 'b' })).status, 'created');
  assert.equal((await store.submit({ ...req, submission_key: null })).status, 'created');
  assert.equal((await store.submit({ adapter: 'echo', payload: {} })).status, 'created');
  assert.equal((await store.listJobs()).length, 4);
});

test('concurrent submissions of one key create one job', async () => {
  const results = await Promise.all(
    Array.from({ length: 10 }, () => store.submit({ adapter: 'echo', payload: { n: 1 }, submission_key: 'k1' })),
  );
  assert.deepEqual(results.map((result) => result.status).sort(), ['created', ...Array(9).fill('duplicate')]);
  assert.equal(new Set(results.map((result) => result.job.job_id)).size, 1);
  assert.equal((await store.listJobs()).length, 1);
});

test('the payload digest is sha256 over JSON with sorted keys at every level', async () => {
  const { job } = await store.submit({
    adapter: 'echo',
    payload: { b: { d: null, c: [{ z: 1, a: 'é' }] }, a: 1.5, dropped: undefined, at: new Date(0) },
  });
  const canonical = '{"a":1.5,"at":"1970-01-01T00:00:00.000Z","b":{"c":[{"a":"é","z":1}],"d":null}}';
  assert.equal(job.payload_digest, createHash('sha256').update(canonical).digest('hex'));
  assert.deepEqual(job.payload, JSON.parse(canonical));
  assert.equal(canonicalJson(JSON.parse('{"b":1,"__proto__":{"y":1,"x":2}}')), '{"__proto__":{"x":2,"y":1},"b":1}');
  assert.equal(canonicalJson({ 10: 'a', 9: 'b' }), '{"10":"a","9":"b"}');
});

test('a submitted job has the documented defaults and ISO timestamps', async () => {
  const { job } = await store.submit({ adapter: 'echo', payload: undefined });
  const { job_id, payload_digest, run_after, created_at, updated_at, ...rest } = job;
  assert.ok(job_id && payload_digest);
  for (const timestamp of [run_after, created_at, updated_at]) assert.match(timestamp, ISO);
  assert.deepEqual(rest, {
    tenant: 'default', adapter: 'echo', submission_key: null, payload: {}, state: 'pending', priority: 0,
    attempts: 0, max_attempts: 5, deadline: null, code_version: null, lease_owner: null,
    lease_generation: 0, lease_until: null, result: null, terminal_reason: null,
  });
  assert.equal(await store.getJob('nope'), null);
});

test('timestamps survive a round trip with their offset resolved and their microseconds kept', async () => {
  const { job } = await store.submit({
    adapter: 'echo', payload: null, run_after: '2030-01-02T03:04:05.123456+02:00', deadline: '2030-01-03T00:00:00Z',
  });
  assert.equal(job.run_after, '2030-01-02T01:04:05.123456Z');
  assert.equal(job.deadline, '2030-01-03T00:00:00.000000Z');
  assert.equal(job.payload, null);
});

test('a submission that could never run as asked is refused', async () => {
  const invalid = [
    { max_attempts: 0 }, { max_attempts: 1.5 }, { priority: 0.5 },
    { run_after: 'tomorrow' }, { run_after: 'infinity' }, { run_after: '2030-01-01T00:00:00' }, { deadline: '2030-13-01T00:00:00Z' },
  ];
  for (const req of invalid) {
    await assert.rejects(
      store.submit({ adapter: 'echo', payload: {}, ...req }),
      { name: 'StoreError', code: 'bad_request' },
      JSON.stringify(req),
    );
  }
  assert.equal((await store.listJobs()).length, 0);
});

test('jobs are listed newest first, filtered, and paged without gaps', async () => {
  const ids: string[] = [];
  for (let n = 0; n < 7; n += 1) {
    ids.unshift((await core.submit({ tenant: n % 2 ? 'odd' : 'even', adapter: n < 3 ? 'echo' : 'report' })).job_id);
  }
  // All within one millisecond: a cursor rounded to milliseconds would skip some of them.
  await core.sql(
    `update bp_jobs j set created_at = timestamptz '2030-01-01T00:00:00Z' + n * interval '1 microsecond'
       from unnest($1::text[]) with ordinality as listed(job_id, n) where j.job_id = listed.job_id`,
    [[...ids].reverse()],
  );
  const paged: string[] = [];
  for (let before: string | undefined; ; ) {
    const page = await store.listJobs({ limit: 3, before });
    if (page.length === 0) break;
    paged.push(...page.map((job) => job.job_id));
    before = page.at(-1)!.created_at;
  }
  assert.deepEqual(paged, ids);

  assert.equal((await store.listJobs({ tenant: 'odd' })).length, 3);
  assert.equal((await store.listJobs({ tenant: 'odd', adapter: 'echo' })).length, 1);
  await core.claim();
  assert.equal((await store.listJobs({ state: 'running' })).length, 1);
  assert.equal((await store.listJobs({ state: ['running', 'pending'] })).length, 7);
  assert.equal((await store.listJobs({ state: [] })).length, 0);
  await assert.rejects(store.listJobs({ limit: -1 }), { code: 'bad_request' });
});

test('evidence replaces only what Postgres cannot store', () => {
  assert.equal(evidenceJson({ body: 'a\u0000b\ud800' }), '{"body":"a\\ufffdb\\ufffd"}');
  // An escaped backslash before "u0000" is ordinary text, and a surrogate pair is a character.
  assert.equal(evidenceJson('\\u0000 😀'), JSON.stringify('\\u0000 😀'));
});
