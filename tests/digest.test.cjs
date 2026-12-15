'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const Sha256 = require('../web/digest.js');

const CHUNK = 2 * 1024 * 1024;
const reference = bytes => createHash('sha256').update(bytes).digest('hex');

function sample(length) {
  // Use an unaligned view with guard bytes on both ends.
  const buffer = new Uint8Array(length + 8);
  for (let i = 0; i < buffer.length; i++) buffer[i] = i * 137 + (i >>> 8) * 57;
  return buffer.subarray(3, 3 + length);
}

test('SHA-256 standard vectors and finalization', () => {
  const empty = new Sha256();
  assert.equal(empty.hex(), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const hash = new Sha256().update(Buffer.from('a')).update(Buffer.from('bc'));
  assert.equal(hash.hex(), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hash.hex(), reference('abc'));
  assert.throws(() => hash.update(Buffer.from('d')), /finalized/);
  assert.throws(() => new Sha256().update('abc'), TypeError);
});

test('all short input sizes, padding boundaries, nonzero offsets and split positions', () => {
  const input = sample(200);
  for (let size = 0; size <= input.length; size++) {
    const bytes = input.subarray(0, size);
    const expected = reference(bytes);
    for (let split = 0; split <= size; split++) {
      const hash = new Sha256();
      hash.update(bytes.subarray(0, split)).update(new Uint8Array(0)).update(bytes.subarray(split));
      assert.equal(hash.hex(), expected, 'length ' + size + ', split ' + split);
    }
  }
});

test('successive updates across several MiB and a partial final block', () => {
  const input = sample(6 * CHUNK + 123);
  const sizes = [1, 4, 17, 40, 3, CHUNK, CHUNK - 3, 129];
  const hash = new Sha256();
  let offset = 0;
  let index = 0;
  while (offset < input.length) {
    const size = sizes[index++ % sizes.length];
    hash.update(input.subarray(offset, offset + size));
    offset += size;
  }
  assert.equal(hash.hex(), reference(input));
});

// Run the real classic worker scripts with no crypto or Node globals.
function worker(inline = false) {
  const messages = [];
  let now = 0;
  const scope = vm.createContext({
    performance: { now: () => now += 80 },
    postMessage: message => messages.push({ ...message })
  });
  scope.self = scope;
  const load = name => vm.runInContext(readFileSync(join(__dirname, '../web', name), 'utf8'), scope);
  if (inline) load('digest.js');
  else scope.importScripts = load;
  load('worker.js');
  return {
    send(id, file) {
      return new Promise(resolve => {
        const post = scope.postMessage;
        scope.postMessage = message => {
          post(message);
          if (message.id === id && !('bytes' in message)) resolve();
        };
        scope.onmessage({ data: { id, file } });
      });
    },
    messages
  };
}

test('worker reads bounded slices, throttles progress and serializes jobs', async () => {
  const input = sample(3 * CHUNK + 56);
  const blob = new Blob([input]);
  const reads = [];
  const file = {
    size: blob.size,
    slice(start, end) {
      reads.push([start, end]);
      return blob.slice(start, end);
    }
  };
  const w = worker();
  await Promise.all([w.send(0, file), w.send(1, new Blob())]);
  assert.deepEqual(reads, [[0, CHUNK], [CHUNK, 2 * CHUNK], [2 * CHUNK, 3 * CHUNK], [3 * CHUNK, input.length]]);
  assert.deepEqual(w.messages, [
    { id: 0, bytes: 2 * CHUNK },
    { id: 0, hash: reference(input) },
    { id: 1, hash: reference('') }
  ]);
});

test('worker reports failed and short reads, then accepts the next file', async () => {
  const w = worker(true);
  await w.send('a', { size: 11, slice: () => ({ arrayBuffer: async () => { throw new Error('denied'); } }) });
  await w.send('b', { size: 100, slice: () => new Blob(['short']) });
  await w.send('c', new Blob(['abc']));
  assert.deepEqual(w.messages, [
    { id: 'a', error: 'read' },
    { id: 'b', error: 'read' },
    { id: 'c', hash: reference('abc') }
  ]);
});

// PowerShell: $env:LONG_DIGEST_TEST='1'; node --test tests/digest.test.cjs
test('4 GiB + 61 bytes with one reusable 2 MiB input', { skip: process.env.LONG_DIGEST_TEST !== '1' }, () => {
  const block = sample(CHUNK);
  const hash = new Sha256();
  const native = createHash('sha256');
  for (let i = 0; i < 2048; i++) {
    block[0] = i;
    block[1] = i >>> 8;
    hash.update(block);
    native.update(block);
  }
  const tail = block.subarray(0, 61);
  assert.equal(hash.update(tail).hex(), native.update(tail).digest('hex'));
});
