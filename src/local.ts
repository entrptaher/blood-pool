import { createEffectStore, createJobStore } from './core/store.js';
import { createEmbeddedPool } from './db/embedded.js';
import { migrate } from './db/migrate.js';

/** Open a queue in this process. Supply a directory to keep jobs across restarts. */
export async function openLocalQueue(dataDir?: string) {
  const pool = await createEmbeddedPool(dataDir);
  try {
    await migrate(pool);
    return { jobs: createJobStore(pool), effects: createEffectStore(pool), close: () => pool.end() };
  } catch (error) {
    await pool.end();
    throw error;
  }
}
