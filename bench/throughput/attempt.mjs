// The runner stages the product SDK next to this file in the sandbox's read-only bind.
import { connect, effectKey, FencedOutError, readInvocation } from './sdk/index.js';

const invocation = await readInvocation();
const bp = await connect(invocation);
try {
  await bp.stepStart({ ordinal: 0, name: 'run' });
  if (invocation.adapter === 'http') {
    const result = await bp.effect({
      step_ordinal: 0,
      effect_key: effectKey(invocation.job_id, 0, 'post'),
      destination: 'receiver',
      request: { job_id: invocation.job_id },
    });
    if (result.status !== 'confirmed') process.exitCode = result.status === 'unknown' ? 2 : 1;
  }
  if (!process.exitCode) await bp.stepComplete({ ordinal: 0, output: null });
} catch (error) {
  if (!(error instanceof FencedOutError)) throw error;
  process.exitCode = 9;
} finally {
  await bp.close();
}
