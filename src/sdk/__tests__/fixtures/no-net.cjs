// Conformance preload: blocks every direct network connection in the adapter child.
// Unix-socket connects (path-based) stay allowed — those are the control and egress channels.
// Blocked attempts are appended to BP_NET_LOG so the test can prove the instrument works.
'use strict';
const net = require('node:net');
const fs = require('node:fs');

function record(kind, detail) {
  const file = process.env.BP_NET_LOG;
  if (!file) return;
  try {
    fs.appendFileSync(file, JSON.stringify({ kind, detail }) + '\n');
  } catch {}
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() forwards a normalized args array; Socket.connect() also accepts raw args.
  const list = Array.isArray(args[0]) ? args[0] : args;
  const first = list[0];
  let opts;
  if (typeof first === 'object' && first !== null) opts = first;
  else if (typeof first === 'string' && Number.isNaN(Number(first))) opts = { path: first };
  else opts = { port: first, host: list[1] };
  if (opts && opts.path) return origConnect.apply(this, args);
  record('tcp', { host: opts && opts.host, port: opts && opts.port });
  throw new Error('direct network connection blocked by conformance preload');
};

const dgram = require('node:dgram');
dgram.createSocket = function () {
  record('udp', {});
  throw new Error('direct UDP socket blocked by conformance preload');
};