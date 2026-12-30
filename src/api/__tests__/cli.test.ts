import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runCli, TEST_CAPABILITIES, testApi } from './helpers.js';

const t = await testApi();
const clientEnv = { BP_API_URL: t.base };
const parse = (text: string) => JSON.parse(text);

test('bp submit creates a job and bp status reads it back, in json and human output', async () => {
  const submitted = await runCli(
    ['submit', '--adapter', 'echo', '--payload', '{"message":"cli round trip"}', '--idempotency-key', 'cli-key-1', '--json'],
    clientEnv,
  );
  assert.equal(submitted.code, 0, submitted.err);
  const job = parse(submitted.out);
  assert.ok(job.job_id);
  assert.equal(job.state, 'pending');
  assert.equal(job.submission_key, 'cli-key-1');

  const status = await runCli(['status', job.job_id, '--json'], clientEnv);
  assert.equal(status.code, 0, status.err);
  assert.equal(parse(status.out).job_id, job.job_id);

  const human = await runCli(['status', job.job_id], clientEnv);
  assert.equal(human.code, 0, human.err);
  assert.ok(human.out.includes(job.job_id));
  assert.ok(human.out.includes('pending'));
});

test('bp submit with the same key and payload exits 0; a conflicting payload exits 1', async () => {
  const args = ['submit', '--adapter', 'echo', '--payload', '{"message":"dup"}', '--idempotency-key', 'cli-key-2', '--json'];
  const first = await runCli(args, clientEnv);
  assert.equal(first.code, 0, first.err);
  const duplicate = await runCli(args, clientEnv);
  assert.equal(duplicate.code, 0, duplicate.err);
  assert.equal(parse(duplicate.out).job_id, parse(first.out).job_id);

  const conflict = await runCli(
    ['submit', '--adapter', 'echo', '--payload', '{"message":"different"}', '--idempotency-key', 'cli-key-2', '--json'],
    clientEnv,
  );
  assert.equal(conflict.code, 1);
  assert.ok(conflict.err.length > 0, 'the error must be reported on stderr');
});

test('bp status of an unknown job exits 1', async () => {
  const res = await runCli(['status', '00000000-0000-0000-0000-000000000000', '--json'], clientEnv);
  assert.equal(res.code, 1);
});

test('bad usage exits 2', async () => {
  const noAdapter = await runCli(['submit', '--payload', '{}', '--json'], clientEnv);
  assert.equal(noAdapter.code, 2);
  const badPayload = await runCli(['submit', '--adapter', 'echo', '--payload', '{not json'], clientEnv);
  assert.equal(badPayload.code, 2);
  const unknownCommand = await runCli(['frobnicate'], clientEnv);
  assert.equal(unknownCommand.code, 2);
  const noCommand = await runCli([], clientEnv);
  assert.equal(noCommand.code, 2);
  const badDecision = await runCli(['resolve', 'k', '--decision', 'retry', '--reason', 'r', '--operator', 'o'], clientEnv);
  assert.equal(badDecision.code, 2);
});

test('bp list filters by state and tenant', async () => {
  const submitted = await runCli(['submit', '--adapter', 'echo', '--payload', '{}', '--tenant', 'cli-tenant', '--json'], clientEnv);
  assert.equal(submitted.code, 0, submitted.err);
  const jobId = parse(submitted.out).job_id;

  const listed = await runCli(['list', '--state', 'pending', '--tenant', 'cli-tenant', '--limit', '10', '--json'], clientEnv);
  assert.equal(listed.code, 0, listed.err);
  const jobs = parse(listed.out).jobs;
  assert.ok(jobs.some((j: any) => j.job_id === jobId));

  const completed = await runCli(['list', '--state', 'completed', '--tenant', 'cli-tenant', '--json'], clientEnv);
  assert.equal(completed.code, 0, completed.err);
  assert.ok(!parse(completed.out).jobs.some((j: any) => j.job_id === jobId));

  const human = await runCli(['list', '--tenant', 'cli-tenant'], clientEnv);
  assert.equal(human.code, 0, human.err);
  assert.ok(human.out.includes(jobId));
});

test('bp steps, bp effects and bp events read job history', async () => {
  const { jobId, effectKey } = await t.seedCompletedJob();

  const steps = await runCli(['steps', jobId, '--json'], clientEnv);
  assert.equal(steps.code, 0, steps.err);
  const stepRows = parse(steps.out);
  assert.equal(stepRows.length, 1);
  assert.equal(stepRows[0].name, 'prepare');
  assert.equal(stepRows[0].state, 'completed');

  const effects = await runCli(['effects', jobId, '--json'], clientEnv);
  assert.equal(effects.code, 0, effects.err);
  const effectRows = parse(effects.out);
  assert.equal(effectRows.length, 1);
  assert.equal(effectRows[0].effect_key, effectKey);
  assert.equal(effectRows[0].state, 'confirmed');

  const events = await runCli(['events', jobId, '--json'], clientEnv);
  assert.equal(events.code, 0, events.err);
  const eventRows = parse(events.out);
  assert.ok(eventRows.some((e: any) => e.kind === 'submitted'));
  assert.ok(eventRows.some((e: any) => e.kind === 'completed'));

  const human = await runCli(['steps', jobId], clientEnv);
  assert.equal(human.code, 0, human.err);
  assert.ok(human.out.includes('prepare'));

  const missing = await runCli(['steps', '00000000-0000-0000-0000-000000000000', '--json'], clientEnv);
  assert.equal(missing.code, 1);
});

test('bp resolve confirms a held effect and the job returns to pending', async () => {
  const { jobId, effectKey } = await t.seedHeldEffect();
  const res = await runCli(
    ['resolve', effectKey, '--decision', 'confirm', '--reason', 'cli confirm', '--operator', 'cli-tester', '--receipt', '{"id":"cli-1"}', '--json'],
    clientEnv,
  );
  assert.equal(res.code, 0, res.err);
  const body = parse(res.out);
  assert.equal(body.effect.state, 'confirmed');
  assert.deepEqual(body.effect.receipt, { id: 'cli-1' });
  assert.equal(body.job.job_id, jobId);
  assert.equal(body.job.state, 'pending');

  const again = await runCli(
    ['resolve', effectKey, '--decision', 'confirm', '--reason', 'twice', '--operator', 'cli-tester', '--json'],
    clientEnv,
  );
  assert.equal(again.code, 1, 'resolving a confirmed effect must exit 1');
});

test('bp capabilities reports the probe', async () => {
  const res = await runCli(['capabilities', '--json'], clientEnv);
  assert.equal(res.code, 0, res.err);
  assert.deepEqual(parse(res.out), TEST_CAPABILITIES);
  const human = await runCli(['capabilities'], clientEnv);
  assert.equal(human.code, 0, human.err);
  assert.ok(human.out.includes('pid: false'));
});

test('bp submit reads a payload from @file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bp-cli-payload-'));
  const file = join(dir, 'payload.json');
  writeFileSync(file, JSON.stringify({ message: 'from file' }));
  const res = await runCli(['submit', '--adapter', 'echo', '--payload', `@${file}`, '--json'], clientEnv);
  assert.equal(res.code, 0, res.err);
  assert.deepEqual(parse(res.out).payload, { message: 'from file' });

  const missingFile = await runCli(['submit', '--adapter', 'echo', '--payload', `@${file}.missing`], clientEnv);
  assert.equal(missingFile.code, 2);
});

test('client commands exit 1 when the API is unreachable', async () => {
  const res = await runCli(['list', '--json'], { BP_API_URL: 'http://127.0.0.1:1' });
  assert.equal(res.code, 1);
  assert.ok(res.err.includes('cannot reach the API'));
});