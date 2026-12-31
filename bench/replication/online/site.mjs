// Independent HTTP origin in a disposable network namespace, outside both VMs.
import { createServer } from 'node:https';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';

const cookie = 'session=' + randomUUID();
const origin = 'https://192.0.2.1:8181';
const events = [];
function note(event, fields = {}) {
  events.push({ event, ms: Date.now(), ...fields });
  console.log(JSON.stringify(events.at(-1)));
}
let loaded = false, connected = false;
const server = createServer({
  key: readFileSync('tls/site.key'), cert: readFileSync('tls/site.crt'), minVersion: 'TLSv1.3',
}, (req, res) => {
  if (req.url !== '/') return res.writeHead(404).end();
  assert(!loaded, 'unexpected navigation');
  loaded = true;
  res.writeHead(200, {'Content-Type':'text/html', 'Set-Cookie':cookie + '; Secure; HttpOnly; SameSite=Strict; Path=/'});
  res.end(`<!doctype html><input><script>
    const socket = new WebSocket('wss://192.0.2.1:8181/live');
    const page = [...crypto.getRandomValues(new Uint32Array(4))].join('-');
    const historyList = [];
    const draft = document.querySelector('input');
    draft.value = 'draft-' + page;
    socket.onmessage = ({ data }) => {
      historyList.push(data);
      console.log('APPLIED ' + data);
      socket.send(JSON.stringify({ page, draft: draft.value, historyList }));
    };
  </script>`);
  note('page');
});
const ws = new WebSocketServer({ server, path: '/live' });
ws.on('connection', (socket, req) => {
  assert(loaded && !connected, 'unexpected WebSocket upgrade');
  assert.equal(req.headers.cookie, cookie);
  assert.equal(req.headers.origin, origin);
  connected = true;
  note('connected', { protocol: req.socket.getProtocol(), peerPort: req.socket.remotePort });
  const sent = [];
  let page, pending = false;
  const timer = setInterval(() => {
    if (!pending && sent.length < 4 && existsSync('send-' + sent.length)) {
      pending = true;
      const nonce = randomUUID();
      sent.push(nonce);
      note('sent', { nonce });
      socket.send(nonce);
    }
  }, 10);
  socket.on('message', data => {
    assert(pending);
    const response = JSON.parse(data);
    page ??= response.page;
    assert.match(page, /^\d+(-\d+){3}$/);
    assert.deepEqual(response, { page, draft: 'draft-' + page, historyList: sent });
    note('received', response);
    pending = false;
    writeFileSync('ack-' + (sent.length - 1), '', {flag:'wx'});
    if (sent.length === 4) clearInterval(timer);
  });
  socket.once('close', () => { if (pending || sent.length < 4) process.exit(1); });
  writeFileSync('connected', '', {flag:'wx'});
});
server.listen(8181, '192.0.2.1', () => writeFileSync('ready', '', {flag:'wx'}));
