// Copy a file across a private staging volume. Use a new 32-byte key per run
// delivered separately to each endpoint. Authenticate before loading any VM.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import assert from 'node:assert/strict';
const [action, file, remote] = process.argv.slice(2);
const key = readFileSync('key');
assert.equal(key.length, 32);
const options = { flags: 'wx', mode: 0o600 };
if (action === 'send') {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(remote));
  await pipeline(createReadStream(file), cipher, createWriteStream(remote, options));
  writeFileSync(remote + '.tag', Buffer.concat([nonce, cipher.getAuthTag()]), options);
} else {
  assert.equal(action, 'receive');
  const metadata = readFileSync(remote + '.tag');
  assert.equal(metadata.length, 28);
  const decipher = createDecipheriv('aes-256-gcm', key, metadata.subarray(0, 12));
  decipher.setAAD(Buffer.from(remote));
  decipher.setAuthTag(metadata.subarray(12));
  await pipeline(createReadStream(remote), decipher, createWriteStream(file + '.partial', options));
  renameSync(file + '.partial', file);
}
