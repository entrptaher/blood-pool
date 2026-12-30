// Reference adapter: two steps, one effect through the control API. Never performs an effect
// itself and never opens a network connection. Exit codes: 0 success, 1 failure, 2 effect
// unknown (runtime holds the job), 9 fenced out.
import { readInvocation, connect, effectKey, FencedOutError } from '../../dist/sdk/index.js';

const STEPS = [
  { ordinal: 0, name: 'prepare' },
  { ordinal: 1, name: 'emit' },
];

async function main() {
  const inv = await readInvocation();
  const bp = await connect(inv);
  try {
    const done = new Map(inv.steps.map((s) => [s.ordinal, s.output]));
    const message = String(inv.payload?.message ?? 'hello');
    for (const step of STEPS) {
      if (step.ordinal < inv.resume_step) continue;
      await bp.stepStart({ ordinal: step.ordinal, name: step.name });
      let output;
      if (step.ordinal === 0) {
        output = { message };
      } else {
        const prep = done.get(0) ?? { message };
        const outcome = await bp.effect({
          effect_key: effectKey(inv.job_id, 1, 'echo'),
          destination: 'echo',
          request: { message: prep.message },
          step_ordinal: 1,
        });
        if (outcome.status === 'unknown') {
          console.error(`echo: effect unknown (${outcome.reason}); runtime holds the job`);
          return 2;
        }
        if (outcome.status === 'failed') {
          console.error(`echo: effect refused: ${outcome.reason}`);
          return 1;
        }
        output = { receipt: outcome.receipt };
      }
      await bp.stepComplete({ ordinal: step.ordinal, output });
      done.set(step.ordinal, output);
    }
    await bp.log({ level: 'info', message: 'echo complete' });
    console.log('echo: success');
    return 0;
  } catch (err) {
    if (err instanceof FencedOutError || err?.code === 'fenced_out') {
      console.error('echo: fenced_out; stopping without success');
      return 9;
    }
    console.error(`echo: ${err?.message ?? err}`);
    return 1;
  } finally {
    await bp.close().catch(() => {});
  }
}

process.exitCode = await main();