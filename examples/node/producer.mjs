// No worker/database credentials. BP_API_URL defaults to http://127.0.0.1:8080.
import { Queue } from 'blood-pool/producer';
import { randomUUID } from 'node:crypto';

const queue = new Queue('browser');
console.table(await queue.workers());
const requestId = process.argv[2] ?? randomUUID();
console.log('Request', requestId);
const job = await queue.add('title', { url: 'https://example.com/' }, {
  idempotencyKey: requestId, maxAttempts: 3,
});
console.log('Job', job.id);
console.log('Result', await job.waitUntilFinished({ timeoutMs: 90_000 }));
