// Reference adapter: resumes at resume_step, performs one effect whose key is derived only from
// job id + step + name, and records an artifact. Never performs an effect itself and never opens
// a network connection. Exit codes: 0 success, 1 failure, 2 effect unknown, 9 fenced out.
import { createHash } from 'node:crypto';
import { readInvocation, connect, effectKey, FencedOutError } from '../../dist/sdk/index.js';

const STEPS = [
  { ordinal: 0, name: 'collect' },
  { ordinal: 1, name: 'notify' },
  { ordinal: 2, name: 'record' },
];

async function main() {
  const inv = await readInvocation();
  const bp = await connect(inv);
  try {
    const done = new Map(inv.steps.map((s) => [s.ordinal, s.output]));
    for (const step of STEPS) {
      if (step.ordinal < inv.resume_step) continue;
      await bp.stepStart({ ordinal: step.ordinal, name: step.name });
      let output;
      if (step.ordinal === 0) {
        output = { items: inv.payload?.items ?? [], count: (inv.payload?.items ?? []).length };
      } else if (step.ordinal === 1) {
        const collected = done.get(0) ?? { items: [], count: 0 };
        const outcome = await bp.effect({
          effect_key: effectKey(inv.job_id, 1, 'notify'),
          destination: 'report',
          request: { job_id: inv.job_id, summary: collected },
          step_ordinal: 1,
        });
        if (outcome.status === 'unknown') {
          console.error(`report: effect unknown (${outcome.reason}); runtime holds the job`);
          return 2;
        }
        if (outcome.status === 'failed') {
          console.error(`report: effect refused: ${outcome.reason}`);
          return 1;
        }
        output = { receipt: outcome.receipt };
      } else {
        const doc = JSON.stringify({ job_id: inv.job_id, collected: done.get(0) ?? null, notified: done.get(1) ?? null });
        const artifact = await bp.artifact({
          uri: `bp://artifacts/${inv.job_id}/report.json`,
          digest: createHash('sha256').update(doc).digest('hex'),
          bytes: Buffer.byteLength(doc),
          step_ordinal: 2,
        });
        output = { artifact_id: artifact.artifact_id };
      }
      await bp.stepComplete({ ordinal: step.ordinal, output });
      done.set(step.ordinal, output);
    }
    await bp.log({ level: 'info', message: 'report complete' });
    console.log('report: success');
    return 0;
  } catch (err) {
    if (err instanceof FencedOutError || err?.code === 'fenced_out') {
      console.error('report: fenced_out; stopping without success');
      return 9;
    }
    console.error(`report: ${err?.message ?? err}`);
    return 1;
  } finally {
    await bp.close().catch(() => {});
  }
}

process.exitCode = await main();