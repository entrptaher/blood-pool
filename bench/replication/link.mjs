// Lab-only duplex transport for a private QEMU socket on two non-routable hosts.
// Each trial needs a fresh, empty staging directory. Use a separate protected
// channel for the 32-byte run key. Never expose plaintext migration streams.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import assert from 'node:assert/strict';

const [role, dir] = process.argv.slice(2);
assert(['primary', 'secondary'].includes(role) && dir);
const other = role === 'primary' ? 'secondary' : 'primary';
const key = fs.readFileSync('key');
const socketPath = 'colo11.sock';
async function listen() {
  const listener = net.createServer();
  listener.listen(socketPath);
  const [s] = await once(listener, 'connection');
  listener.close();
  return s;
}
const socket = role === 'primary' ? await listen() : net.connect(socketPath);
socket.on('error', err => console.error(err.message));
const max = 8 * 1024 * 1024;
let buffer = Buffer.allocUnsafe(max), bytes = 0, outgoing = 0, incoming = 0;
function send() {
  const name = dir + '/' + role + outgoing++;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(name));
  const block = cipher.update(deflateRawSync(buffer.subarray(0,bytes), { level: 1 }));
  fs.writeFileSync(name, Buffer.concat([iv,block,cipher.final(),cipher.getAuthTag()]), {flag:'wx'});
  fs.writeFileSync(name+'.ok','1',{flag:'wx'});
  bytes = 0;
}
socket.on('data', chunk => {
  const consumed = chunk.copy(buffer,bytes);
  bytes += consumed;
  if (bytes === max) {
    send();
    bytes = chunk.copy(buffer,0,consumed);
  }
});
const flush = setInterval(() => { if (bytes) send(); }, 60);
socket.once('close', () => {
  clearInterval(flush);
  if (bytes) send();
  send(); // authenticated end of stream
});
while (!socket.destroyed) {
  const name = dir + '/' + other + incoming++;
  const deadline = Date.now() + 120000;
  while (!fs.existsSync(name+'.ok') && !socket.destroyed) {
    if (Date.now() > deadline) throw new Error('peer timed out');
    await sleep(40);
  }
  if (socket.destroyed) break;
  const block = fs.readFileSync(name);
  const cipher = createDecipheriv('aes-256-gcm', key, block.subarray(0,12));
  cipher.setAAD(Buffer.from(name));
  cipher.setAuthTag(block.subarray(-16));
  const compressed = Buffer.concat([cipher.update(block.subarray(12,-16)),cipher.final()]);
  const chunk = inflateRawSync(compressed,{maxOutputLength:max});
  if (!chunk.length) { socket.end(); break; }
  if (!socket.write(chunk)) await once(socket,'drain');
}
