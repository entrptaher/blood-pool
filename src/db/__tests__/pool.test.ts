import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createPool, withTransaction, type Pool } from '../pool.js';

test('a lost checked-out PostgreSQL socket fails the transaction and evicts the client', async () => {
  for (const phase of ['during', 'between', 'rollback', 'commit']) {
    const lost = new Error('connection lost');
    const commands: string[] = [];
    const releases: unknown[] = [];
    const client = Object.assign(new EventEmitter(), {
      async query(sql: string) {
        commands.push(sql);
        if ((phase === 'during' && sql === 'select 1') || (phase === 'commit' && sql === 'commit')) {
          client.emit('error', lost);
          throw lost;
        }
        if (phase === 'rollback' && sql === 'rollback') throw lost;
        return { rows: [], rowCount: 0 };
      },
      release(error?: Error | boolean) { releases.push(error); },
    });
    const pool: Pool = { connect: async () => client, query: client.query, end: async () => {} };
    await assert.rejects(withTransaction(pool, async db => {
      await db.query('select 1');
      if (phase === 'between') client.emit('error', lost);
      if (phase === 'rollback') throw new Error('application error');
    }), phase === 'rollback' ? /application error/ : /connection lost/);
    assert.equal(client.listenerCount('error'), 0);
    assert.equal(releases.length, 1);
    assert(releases[0] instanceof Error);
    assert.deepEqual(commands, ['begin', 'select 1', ...(['rollback', 'commit'].includes(phase) ? [phase] : [])]);
  }
});

test('idle PostgreSQL connection failures are handled without dropping caller listeners', async () => {
  const pool = createPool('postgres://localhost/unused');
  try {
    assert.doesNotThrow(() => pool.emit('error', new Error('reset')));
    let notified = false;
    pool.on('error', () => { notified = true; });
    pool.emit('error', new Error('reset'));
    assert(notified);
  } finally { await pool.end(); }
});
