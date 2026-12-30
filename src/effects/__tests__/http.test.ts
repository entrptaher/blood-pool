import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { text } from 'node:stream/consumers';
import { test, type TestContext } from 'node:test';
import type { DestinationContext } from '../../contract.js';
import { createHttpDriver } from '../index.js';

const id = 'receiver';
const key = 'job:0:transfer/a+b?c=d&e';
const request = { note: 'café', amount: 123 };
const receipt = { sequence: 4 };

function context(signal = new AbortController().signal): DestinationContext {
  return { job_id: 'job', attempt: 1, timeout_ms: 3_000, signal };
}

async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}/effect`;
}

test('HTTP accepts one JSON POST with the exact Idempotency-Key and returns its receipt', async t => {
  const calls: unknown[] = [];
  const url = await listen(t, async (req, res) => {
    calls.push([req.method, req.url, req.headers['idempotency-key'], req.headers['content-type'], await text(req)]);
    res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(receipt));
  });
  const driver = createHttpDriver({ id, url });
  assert.deepEqual(driver.capabilities, { dedupe: false, query: false });
  assert.deepEqual(await driver.send(key, request, context()), { outcome: 'accepted', receipt });
  await assert.rejects(driver.query(key, request, context()), /disabled/);
  assert.deepEqual(calls, [['POST', '/effect', key, 'application/json', JSON.stringify(request)]]);
});

test('HTTP refuses a deterministic 422 without retrying', async t => {
  let posts = 0;
  const url = await listen(t, (_req, res) => {
    posts++;
    res.writeHead(422).end('invalid');
  });
  const driver = createHttpDriver({ id, url, dedupe: true });
  assert.deepEqual(driver.capabilities, { dedupe: true, query: false });
  assert.deepEqual(await driver.send(key, request, context()), { outcome: 'refused', reason: 'HTTP 422' });
  assert.equal(posts, 1);
});

test('HTTP dropped connection after application returns unknown with one POST', async t => {
  const applied: string[] = [];
  const url = await listen(t, async req => {
    applied.push(await text(req));
    req.socket.destroy();
  });
  const result = await createHttpDriver({ id, url }).send(key, request, context());
  assert.equal(result.outcome, 'unknown');
  assert.deepEqual(applied, [JSON.stringify(request)]);
});

test('HTTP query found uses the configured GET endpoint and encoded key', async t => {
  const calls: unknown[] = [];
  const url = await listen(t, (req, res) => {
    const target = new URL(req.url!, 'http://localhost');
    calls.push([req.method, target.pathname, target.searchParams.get('key'), target.searchParams.get('tenant')]);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ found: true, receipt }));
  });
  const driver = createHttpDriver({ id, url, queryUrl: url + '/lookup?tenant=team', dedupe: true });
  assert.deepEqual(driver.capabilities, { dedupe: true, query: true });
  assert.deepEqual(await driver.query(key, request, context()), { found: true, receipt });
  assert.deepEqual(calls, [['GET', '/effect/lookup', key, 'team']]);
});

test('HTTP query missing recognizes explicit false and 404', async t => {
  const calls: string[] = [];
  const url = await listen(t, (req, res) => {
    calls.push(req.method!);
    if (calls.length === 1) res.writeHead(200).end('{"found":false}');
    else res.writeHead(404).end();
  });
  const driver = createHttpDriver({ id, url, queryUrl: url });
  assert.deepEqual(driver.capabilities, { dedupe: false, query: true });
  assert.deepEqual(await driver.query(key, request, context()), { found: false });
  assert.deepEqual(await driver.query(key, request, context()), { found: false });
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('HTTP query rejects errors and malformed replies instead of authorizing a resend', async t => {
  let calls = 0;
  const url = await listen(t, (req, res) => {
    calls++;
    if (calls === 1) res.writeHead(503).end('{"found":false}');
    else if (calls === 2) res.writeHead(200).end('{"found":"false"}');
    else req.socket.destroy();
  });
  const driver = createHttpDriver({ id, url, queryUrl: url });
  await assert.rejects(driver.query(key, request, context()), /503/);
  await assert.rejects(driver.query(key, request, context()), /invalid destination query/);
  await assert.rejects(driver.query(key, request, context()));
  assert.equal(calls, 3);
});

test('HTTP ambiguous 4xx, 5xx and redirects are unknown without retries or redirects', async t => {
  let status = 0;
  let calls = 0;
  const url = await listen(t, (_req, res) => {
    calls++;
    res.writeHead(status, { location: '/elsewhere' }).end();
  });
  const driver = createHttpDriver({ id, url });
  const statuses = [408, 409, 425, 429, 498, 499, 503, 307];
  for (status of statuses) {
    assert.deepEqual(await driver.send(key, request, context()), { outcome: 'unknown', reason: `HTTP ${status}` });
  }
  assert.equal(calls, statuses.length);
});

test('HTTP deadline covers a stalled POST response body and a stalled query', { timeout: 4_000 }, async t => {
  const calls: string[] = [];
  const url = await listen(t, (req, res) => {
    calls.push(req.method!);
    if (req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"sequence":4}');
    }
  });
  const driver = createHttpDriver({ id, url, queryUrl: url });
  const ctx = { ...context(), timeout_ms: 250 };
  assert.equal((await driver.send(key, request, ctx)).outcome, 'unknown');
  await assert.rejects(driver.query(key, request, ctx));
  assert.deepEqual(calls, ['POST', 'GET']);
});

test('HTTP abort cancels an in-flight POST and prevents a subsequent query', { timeout: 2_000 }, async t => {
  const controller = new AbortController();
  const calls: string[] = [];
  const url = await listen(t, (req, _res) => {
    calls.push(req.method!);
    controller.abort();
  });
  const driver = createHttpDriver({ id, url, queryUrl: url });
  const ctx = context(controller.signal);
  assert.equal((await driver.send(key, request, ctx)).outcome, 'unknown');
  await assert.rejects(driver.query(key, request, ctx), { name: 'AbortError' });
  assert.deepEqual(calls, ['POST']);
});
