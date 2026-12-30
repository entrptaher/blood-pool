import { hostname } from 'node:os';
import type { Pool } from '../db/pool.js';

export interface WorkerInfo {
  id: string;
  host: string;
  queues: string[];
  concurrency: number;
  active: number;
  draining: boolean;
  lastSeen: string;
}

// A worker heartbeat is for discovery only. Ownership is always decided by
// the fenced job lease, even when a process disappears from this view.
export async function listWorkers(pool: Pool, queue?: string): Promise<WorkerInfo[]> {
  const { rows } = await pool.query<WorkerInfo>(`
    select worker_id as id, host, to_json(queues) as queues, concurrency, draining,
           (select count(*)::int from bp_jobs j where j.lease_owner = w.worker_id
             and j.state = 'running' and j.lease_until > now()) as active,
           to_char(seen_at at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "lastSeen"
      from bp_workers w
     where seen_at > now() - interval '15 seconds'
       and ($1::text is null or $1 = any(queues))
     order by host, worker_id`, [queue ?? null]);
  return rows;
}

export async function registerWorker(pool: Pool, id: string, queues: string[], concurrency: number) {
  let draining = false;
  const beat = async () => {
    await pool.query(`
      insert into bp_workers (worker_id, host, queues, concurrency, draining)
      values ($1,$2,$3,$4,$5)
      on conflict (worker_id) do update set seen_at = now(),
        draining = bp_workers.draining or excluded.draining`, [id, hostname(), queues, concurrency, draining]);
  };
  await pool.query("delete from bp_workers where seen_at < now() - interval '1 day'");
  await beat();
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= beat().catch(err => console.error('worker heartbeat failed', err))
      .finally(() => { pending = undefined; });
  }, 4000);
  timer.unref();
  return {
    async drain() {
      draining = true;
      await beat();
    },
    async remove() {
      clearInterval(timer);
      await pending;
      await pool.query('delete from bp_workers where worker_id=$1', [id]);
    },
  };
}
