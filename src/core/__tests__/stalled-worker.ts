/**
 * Child process for the takeover test: claims a job, reports it, and is then frozen by its parent.
 * Once thawed and told to go on, it finishes the job as if nothing had happened.
 */
import { closePool, createPool } from '../../db/pool.js';
import { createJobStore } from '../store.js';

const pool = createPool();
const store = createJobStore(pool);

const claim = await store.claim('stalled', Number(process.argv[2]));
if (!claim) throw new Error('nothing was claimable');

process.once('message', async () => {
  const results = {
    renew: await store.renew(claim, 30),
    stepComplete: await store.stepComplete(claim, 0, { from: 'stalled' }),
    complete: await store.complete(claim, { from: 'stalled' }),
  };
  await closePool(pool);
  process.send!(results, () => process.disconnect?.());
});
process.send!({ generation: claim.generation });
