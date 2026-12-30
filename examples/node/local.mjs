// One Linux host, one process owning the database, no API or PostgreSQL server.
import { Queue, Worker, createEmbeddedPool, migrate } from 'blood-pool';

const pool = await createEmbeddedPool();
try {
  await migrate(pool);
  const queue = new Queue('reports', { pool });
  const worker = new Worker('reports', async (job, ctx) => {
    return ctx.step('sum', () => job.data.items.reduce((a, b) => a + b, 0));
  }, { pool });
  try {
    await worker.ready();
    const job = await queue.add('total', { items: [3, 4, 5] });
    console.log(await job.waitUntilFinished()); // 12
  } finally {
    await worker.close();
  }
} finally {
  await pool.end();
}
