// Count the bytes of one JSON line, just like the offline VM example.
import { readInvocation, connect } from '../../../dist/sdk/index.js';

const job = await readInvocation();
const bp = await connect(job);
try {
  if (job.resume_step === 0) {
    await bp.stepStart({ ordinal: 0, name: 'size' });
    const bytes = Buffer.byteLength(JSON.stringify(job.payload) + '\n');
    await bp.stepComplete({ ordinal: 0, output: { bytes } });
  }
} finally {
  await bp.close();
}
