import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('stream.mjs', import.meta.url));
const host = '127.0.0.1';
const pair = 'test314';

function credentials(path, role, identity, issuer = path) {
  mkdirSync(path, { mode: 0o700, recursive: true });
  const openssl = (...args) => execFileSync('openssl', args, { cwd: path, stdio: 'pipe' });
  const key = ['-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-days','1'];
  if (role === 'ca') {
    openssl('req', '-new', '-x509', ...key, '-keyout','ca.key','-out','ca.pem',
      '-subj','/CN=Blood Pool test CA','-addext','basicConstraints=critical,CA:TRUE');
    chmodSync(join(path,'ca.pem'), 0o600);
    return;
  }
  writeFileSync(join(path,role+'.ext'), [
    'basicConstraints=critical,CA:FALSE', 'subjectAltName=DNS:' + identity,
    'extendedKeyUsage=' + (role === 'primary' ? 'clientAuth' : 'serverAuth'),
  ].join('\n'));
  openssl('req','-new',...key, '-keyout',role+'.key','-out',role+'.csr','-subj','/CN=' + identity);
  openssl('x509','-req','-in',role+'.csr','-CA',join(issuer,'ca.pem'),'-CAkey',join(issuer,'ca.key'),
    '-CAcreateserial','-days','1','-out',role+'.pem','-extfile',role+'.ext');
  chmodSync(join(path, role+'.key'),0o600);
  chmodSync(join(path, role+'.pem'),0o600);
}

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bp-tls-'));
  const primary = join(root, 'primary'), secondary = join(root, 'secondary');
  const cert = join(root, 'cert');
  for (const path of [primary,secondary]) mkdirSync(path,{ mode: 0o700 });
  const children = [], sockets = [];
  let connections = 0;
  const qemu = net.createServer(socket => { connections++; sockets.push(socket); socket.on('error',()=>{}); });
  t.after(async () => {
    for (const child of children) child.kill('SIGTERM');
    for (const s of sockets) s.destroy();
    qemu.close();
    await Promise.all(children.map(child => child.exit));
    rmSync(root, {recursive:true,force:true});
  });
  credentials(cert,'ca');
  credentials(cert,'primary','primary.' + pair);
  credentials(cert,'secondary','secondary.' + pair);
  const sock = join(secondary,'colo11.sock');
  qemu.listen(sock);
  await once(qemu,'listening');
  chmodSync(sock,0o600);
  const probe = net.createServer();
  probe.listen(0,host);
  await once(probe,'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  function start(role, ip = host, name = pair) {
    const child = spawn(process.execPath, [cli,role,ip,String(port),name,cert],
      {cwd: role === 'primary' ? primary : secondary});
    children.push(child);
    let messages = '';
    child.stderr.on('data', d => { messages += d; });
    child.stdout.on('data', d => { messages += d; });
    child.exit = once(child,'close').then(([code,signal]) => ({code,signal,messages}));
    child.wait = async word => {
      while (!messages.includes(word)) {
        const status = await Promise.race([once(child.stdout,'data').then(() => null),child.exit]);
        if (status) assert.fail(JSON.stringify(status));
      }
    };
    return child;
  }
  async function connect() {
    const client = net.connect(join(primary,'colo11.sock'));
    client.on('error',()=>{});
    sockets.push(client);
    await once(client,'connect');
    return client;
  }
  return { root, primary, secondary, cert, sock, qemu, start, connect, port, count: () => connections };
}

test('mutual TLS relays binary data in both directions and does not reconnect after failure', {timeout:15000}, async t => {
  const f = await fixture(t);
  const server = f.start('secondary');
  await server.wait('ready');
  const client = f.start('primary');
  await client.wait('ready');
  const connected = once(f.qemu,'connection');
  const a = await f.connect();
  const [b] = await connected;
  await Promise.all([server.wait('linked'),client.wait('linked')]);
  async function transfer(src, dst, bytes) {
    const data = randomBytes(bytes);
    const received = [];
    let n = 0;
    const done = new Promise(resolve => dst.on('data', chunk => {
      received.push(chunk); n += chunk.length;
      if (n >= data.length) resolve();
    }));
    src.write(data);
    await done;
    assert(Buffer.concat(received).equals(data));
  }
  await Promise.all([transfer(a,b,4*1024*1024+31), transfer(b,a,256*1024+7)]);
  a.destroy();
  assert.equal((await client.exit).code,1);
  assert.equal((await server.exit).code,1);
  await assert.rejects(f.connect());
  assert.equal(f.count(),1);
});

for (const mode of ['untrusted-client','wrong-secondary','wrong-primary']) {
  test(mode + ' cannot reach the secondary QEMU socket', {timeout:10000}, async t => {
    const f = await fixture(t);
    const server = f.start('secondary');
    await server.wait('ready');
    if (mode === 'untrusted-client') {
      const issuer = join(f.root,'rogue');
      credentials(issuer,'ca');
      credentials(f.cert,'primary','primary.' + pair,issuer);
    } else if (mode === 'wrong-secondary') {
      credentials(f.cert,'primary','primary.other');
    } else {
      // A valid CA-signed cert belonging to another pair reaches the TLS
      // handshake. The secondary itself must reject that peer before QEMU.
      credentials(f.cert,'primary','primary.other');
      const read = file => readFileSync(join(f.cert,file));
      const unauthorized = tls.connect({
        host, port: f.port, servername: 'secondary.' + pair, ALPNProtocols: ['bp-colo/1'],
        ca: read('ca.pem'), key: read('primary.key'), cert: read('primary.pem'),
      });
      t.after(() => unauthorized.destroy());
      unauthorized.on('error',()=>{});
      await once(unauthorized,'secureConnect');
      const result = await server.exit;
      assert.equal(result.code,1,JSON.stringify(result));
      assert.match(result.messages,/Expected certificate for primary/);
      assert.equal(f.count(),0);
      return;
    }
    const client = f.start('primary',host,mode === 'wrong-secondary' ? 'other' : pair);
    await client.wait('ready');
    await f.connect();
    assert.equal((await server.exit).code,1);
    assert.equal((await client.exit).code,1);
    assert.equal(f.count(),0);
  });
}

test('configuration errors stop startup before opening a listener', {timeout:10000}, async t => {
  const f = await fixture(t);
  assert.match((await f.start('primary','0.0.0.0').exit).messages,/Usage/);
  assert.match((await f.start('primary',host,'wrong').exit).messages,/Expected certificate/);
  chmodSync(join(f.cert,'primary.key'),0o644);
  assert.match((await f.start('primary').exit).messages,/permissions/);
  chmodSync(f.sock,0o666);
  assert.match((await f.start('secondary').exit).messages,/private/);
  chmodSync(f.primary,0o755);
  assert.match((await f.start('primary').exit).messages,/private/);
});
