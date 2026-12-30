// Run this same file on each Linux worker host, pointed at the same PostgreSQL.
import { Worker } from 'blood-pool';

const worker = new Worker('browser', new URL('./title.ts', import.meta.url), {
  concurrency: 2,
  memory: '256MB',
  browser: { executablePath: process.env.CHROMIUM_PATH, allowHosts: ['example.com'] },
});
await worker.ready();
console.log('Ready for browser jobs');
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await worker.close(); });
}
