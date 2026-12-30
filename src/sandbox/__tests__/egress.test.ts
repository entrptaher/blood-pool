import assert from 'node:assert/strict';
import net from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { isNonPublicAddress, startEgressProxy, type EgressEvent, type EgressOptions, type EgressResponse } from '../index.js';
import { egressCall, fetchReq, listenHttp, tempDir } from './helpers.js';

const DNS: Record<string, string[]> = {
  'internal.test': ['127.0.0.1'],
  'lan.test': ['10.0.0.8'],
  'meta.test': ['169.254.169.254'],
  'mixed.test': ['93.184.215.14', '192.168.1.1'],
  'v6.test': ['::ffff:127.0.0.1'],
};

async function proxy(t: TestContext, allowlist: string[], opts: EgressOptions = {}) {
  const events: EgressEvent[] = [];
  const p = await startEgressProxy({
    socketPath: join(tempDir(t), 'e.sock'), allowlist,
    resolve: async (h) => DNS[h] ?? [],
    onRequest: (e) => { events.push(e); },
    ...opts,
  });
  t.after(() => p.close());
  return { events, path: p.socketPath, call: (url: string, extra?: object) => egressCall(p.socketPath, fetchReq(url, extra)) };
}

function code(r: EgressResponse): string {
  assert.equal(r.ok, false, JSON.stringify(r));
  return (r as any).error.code;
}
function ok(r: EgressResponse) {
  if (!r.ok) assert.fail(JSON.stringify(r));
  return r.result;
}

test('egress denies hosts outside the allowlist', async (t) => {
  let hits = 0;
  const port = await listenHttp(t, (_q, s) => { hits++; s.end('x'); });
  const p = await proxy(t, ['allowed.test', '*.wild.test']);
  for (const url of ['https://example.com/', `http://127.0.0.1:${port}/`, 'http://wild.test/', 'http://evilwild.test/', 'http://allowed.test.evil.test/']) {
    const r = await p.call(url);
    assert.equal(code(r), 'denied', url);
    assert.match((r as any).error.message, /not in manifest egress allowlist/);
  }
  assert.equal(hits, 0);
  assert.equal(p.events.length, 5);
  assert.ok(p.events.every((e) => e.outcome === 'denied'));
});

test('egress denies allowlisted hostnames that resolve to private addresses', async (t) => {
  let hits = 0;
  const port = await listenHttp(t, (_q, s) => { hits++; s.end('x'); });
  const p = await proxy(t, Object.keys(DNS));
  for (const host of Object.keys(DNS)) {
    const r = await p.call(`http://${host}:${port}/`);
    assert.equal(code(r), 'denied', host);
    assert.match((r as any).error.message, /private or loopback/);
  }
  assert.equal(hits, 0);
  for (const ip of ['127.0.0.1', '10.1.1.1', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1']) {
    assert.equal(isNonPublicAddress(ip), true, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700::1111']) assert.equal(isNonPublicAddress(ip), false, ip);
});

test('egress allows an explicitly allowlisted address and records the request', async (t) => {
  const port = await listenHttp(t, (q, s) => {
    const chunks: Buffer[] = [];
    q.on('data', (c) => chunks.push(c));
    q.on('end', () => {
      if (q.url === '/bin') return s.end(Buffer.from([0xff, 0x00, 0xfe]));
      if (q.url === '/redir') { s.writeHead(302, { location: 'http://169.254.169.254/' }); return s.end(); }
      s.writeHead(201, { 'x-host': q.headers.host ?? '', 'x-echo': q.headers['x-in'] ?? '' });
      s.end(Buffer.concat([Buffer.from(`${q.method}:`), ...chunks]));
    });
  });
  const p = await proxy(t, ['127.0.0.1', 'internal.test']);
  const r = ok(await p.call(`http://127.0.0.1:${port}/a?token=s3cret`, { method: 'POST', body: 'héllo', headers: { 'X-In': '1' } }));
  assert.equal(r.status, 201);
  assert.equal(r.body, 'POST:héllo');
  assert.equal(r.body_encoding, 'utf8');
  assert.equal(r.headers['x-echo'], '1');
  assert.equal(p.events[0]!.outcome, 'allowed');
  assert.equal(p.events[0]!.url, `http://127.0.0.1:${port}/a`);
  assert.equal(p.events[0]!.status, 201);

  const named = ok(await p.call(`http://internal.test:${port}/`, { headers: { host: 'spoofed' } }));
  assert.equal(named.headers['x-host'], `internal.test:${port}`);
  const bin = ok(await p.call(`http://127.0.0.1:${port}/bin`));
  assert.deepEqual([bin.body_encoding, bin.body], ['base64', Buffer.from([0xff, 0, 0xfe]).toString('base64')]);
  const posted = ok(await p.call(`http://127.0.0.1:${port}/`, { method: 'PUT', body: Buffer.from('abc').toString('base64'), body_encoding: 'base64' }));
  assert.equal(posted.body, 'PUT:abc');
  assert.equal(ok(await p.call(`http://127.0.0.1:${port}/redir`)).status, 302);

  const cidr = await proxy(t, ['127.0.0.0/8']);
  assert.equal(ok(await cidr.call(`http://127.0.0.1:${port}/`)).status, 201);
});

test('egress enforces the response size limit and the timeout', async (t) => {
  const port = await listenHttp(t, (q, s) => {
    if (q.url === '/slow') return;
    if (q.url === '/chunked') { s.write('a'.repeat(600)); s.end('a'.repeat(600)); return; }
    s.end('a'.repeat(q.url === '/fits' ? 1000 : 1001));
  });
  const p = await proxy(t, ['127.0.0.1'], { maxResponseBytes: 1000, timeoutMs: 400 });
  assert.equal(ok(await p.call(`http://127.0.0.1:${port}/fits`)).body.length, 1000);
  assert.equal(code(await p.call(`http://127.0.0.1:${port}/big`)), 'denied');
  assert.equal(code(await p.call(`http://127.0.0.1:${port}/chunked`)), 'denied');
  const slow = await p.call(`http://127.0.0.1:${port}/slow`);
  assert.equal(code(slow), 'unavailable');
  assert.match((slow as any).error.message, /timed out/);
  assert.equal(p.events.length, 4);
});

test('egress rejects malformed requests and handles pipelining', async (t) => {
  const p = await proxy(t, []);
  assert.equal(code(await egressCall(p.path, 'not json')), 'bad_request');
  assert.equal(code(await egressCall(p.path, { id: 1, method: 'connect', params: {} })), 'bad_request');
  assert.equal(code(await p.call('file:///etc/passwd')), 'bad_request');
  assert.equal(code(await p.call('http://u:p@example.com/')), 'bad_request');
  assert.equal(p.events.length, 4);

  const ids = await new Promise<number[]>((resolve) => {
    const s = net.connect(p.path, () => s.write([1, 2, 3].map((i) => JSON.stringify(fetchReq('http://x.test/', {}, i)) + '\n').join('')));
    let buf = '';
    s.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n').filter(Boolean);
      if (lines.length === 3) { s.destroy(); resolve(lines.map((l) => JSON.parse(l).id).sort()); }
    });
  });
  assert.deepEqual(ids, [1, 2, 3]);

  const failing = await proxy(t, [], { onRequest: () => { throw new Error('db down'); } });
  assert.equal(code(await failing.call('http://x.test/')), 'internal');
});
