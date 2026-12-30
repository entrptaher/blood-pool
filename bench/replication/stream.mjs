// Point-to-point QEMU migration transport for routed hosts. Run the secondary
// first in the same private directory as its listening colo11.sock. The primary
// creates colo11.sock in its own private directory and accepts one local QEMU.
//   node stream.mjs secondary BIND_IP PORT PAIR CERT_DIR
//   node stream.mjs primary SECONDARY_IP PORT PAIR CERT_DIR
// Each peer needs ca.pem, ROLE.pem with exactly DNS:ROLE.PAIR and ROLE.key.
// Only the primary needs clientAuth and only the secondary needs serverAuth.
// Loss of either socket permanently stops this process. It never promotes a VM.
import { X509Certificate } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import tls from 'node:tls';

const [role, host, portText, pair, certDir] = process.argv.slice(2);
const protocol = 'bp-colo/1';
const local = 'colo11.sock';
const uid = process.getuid();
const timeout = 120_000;

function loadCredential(name, secret = false) {
  const fd = openSync(join(certDir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || ![0, uid].includes(st.uid) || (st.mode & (secret ? 0o077 : 0o022))) {
      throw new Error('Unsafe owner or permissions on ' + name);
    }
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

function identity(cert, expected) {
  // Role and pair are both exact, without wildcard, CN fallback or dual-use SANs.
  if (!cert || cert.ca || cert.subjectAltName !== 'DNS:' + expected) {
    throw new Error('Expected certificate for ' + expected);
  }
}

function run() {
  const port = Number(portText);
  const family = net.isIP(host);
  const wildcard = new net.BlockList();
  wildcard.addAddress('0.0.0.0');
  wildcard.addAddress('::', 'ipv6');
  if (process.argv.length !== 7 || !['primary','secondary'].includes(role) ||
      !family || wildcard.check(host, family === 4 ? 'ipv4' : 'ipv6') ||
      !/^[1-9][0-9]{0,4}$/.test(portText) || port > 65535 ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(pair)) {
    throw new Error('Usage: stream.mjs primary|secondary explicit-IP port pair-name cert-directory');
  }
  const cwd = lstatSync('.');
  if (cwd.uid !== uid || (cwd.mode & 0o077)) throw new Error('Use a private working directory (0700)');
  process.umask(0o077);
  const cert = loadCredential(role + '.pem');
  identity(new X509Certificate(cert), role + '.' + pair);
  const options = {
    ca: loadCredential('ca.pem'), cert, key: loadCredential(role + '.key', true),
    minVersion: 'TLSv1.3', rejectUnauthorized: true, ALPNProtocols: [protocol],
  };
  // Validate key, certificate and TLS configuration before local QEMU can dial.
  tls.createSecureContext(options);

  const sockets = new Set();
  let listener, handshaking, stopping = false;
  const startup = setTimeout(() => fail(new Error('Startup timeout')), timeout).unref();
  function stop(error) {
    if (stopping) return;
    stopping = true;
    clearTimeout(startup);
    if (error) {
      console.error('COLO stream stopped:', error.message);
      process.exitCode = 1;
    }
    if (listener?.listening) listener.close();
    // Let OpenSSL finish its callback before tearing down a rejected peer.
    setImmediate(() => {
      for (const socket of sockets) socket.destroy();
    });
  }
  function fail(error) { stop(error); }
  function track(socket) {
    if (sockets.has(socket)) return socket;
    sockets.add(socket);
    socket.on('error', fail);
    socket.once('close', () => fail(new Error('Connection closed')));
    return socket;
  }
  function acceptPeer(remote, expected) {
    if (!remote.authorized || remote.alpnProtocol !== protocol) {
      throw new Error('TLS authorization or protocol mismatch');
    }
    identity(remote.getPeerX509Certificate(), expected + '.' + pair);
    remote.setNoDelay(true);
    remote.setTimeout(timeout, () => fail(new Error('Peer idle timeout')));
  }
  function bridge(qemu, remote) {
    if (stopping) return;
    clearTimeout(startup);
    // Pipe in both directions with native stream backpressure, no polling,
    // frame compression or application-level buffering.
    qemu.pipe(remote);
    remote.pipe(qemu);
    console.log(role + ' linked');
  }
  function verifySocket() {
    const socket = lstatSync(local);
    if (!socket.isSocket() || socket.uid !== uid || (socket.mode & 0o077)) {
      throw new Error('Expected private, locally owned QEMU socket');
    }
    return socket;
  }
  if (role === 'secondary') {
    const expectedSocket = verifySocket();
    listener = tls.createServer({ ...options, requestCert: true, handshakeTimeout: 10000 }, remote => {
      sockets.delete(handshaking); // The TLSSocket owns the TCP socket now.
      track(remote);
      if (stopping) return remote.destroy();
      try {
        acceptPeer(remote, 'primary');
        const socket = verifySocket();
        if (socket.ino !== expectedSocket.ino || socket.dev !== expectedSocket.dev) {
          throw new Error('QEMU socket changed during authentication');
        }
        const qemu = track(net.connect(local));
        qemu.once('connect', () => bridge(qemu, remote));
      } catch (error) { fail(error); }
    });
    listener.on('tlsClientError', fail);
    listener.listen({ host, port, exclusive: true });
  } else {
    listener = net.createServer(qemu => {
      track(qemu);
      const remote = track(tls.connect({ ...options, host, port, servername: 'secondary.' + pair }));
      remote.once('secureConnect', () => {
        try {
          acceptPeer(remote, 'secondary');
          bridge(qemu, remote);
        } catch (error) { fail(error); }
      });
    });
    listener.listen(local);
  }
  listener.maxConnections = 1;
  listener.once('connection', socket => {
    handshaking = track(socket);
    listener.close(); // Burn the listener even on a failed first handshake.
  });
  listener.on('error', fail);
  listener.once('listening', () => console.log(role + ' ready'));
  process.once('SIGINT', () => stop());
  process.once('SIGTERM', () => stop());
}

try { run(); }
catch (error) {
  console.error('COLO stream startup failed:', error.message);
  process.exitCode = 1;
}
