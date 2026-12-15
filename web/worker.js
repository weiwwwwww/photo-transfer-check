'use strict';

// A packaged worker can also have digest.js prepended to its source.
if (!self.Sha256) importScripts('digest.js');

const CHUNK_SIZE = 2 * 1024 * 1024;

async function hashFile({ id, file }) {
  try {
    const size = file.size;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid file size');
    const digest = new self.Sha256();
    let lastUpdate = performance.now();
    let bytes = 0;
    do {
      const end = Math.min(bytes + CHUNK_SIZE, size);
      const chunk = file.slice(bytes, end);
      const buffer = chunk.arrayBuffer
        ? await chunk.arrayBuffer()
        : new FileReaderSync().readAsArrayBuffer(chunk);
      if (buffer.byteLength !== end - bytes) throw new Error('Incomplete read');
      digest.update(new Uint8Array(buffer));
      bytes = end;
      const now = performance.now();
      if (bytes < size && now - lastUpdate >= 150) {
        self.postMessage({ id, bytes });
        lastUpdate = now;
      }
    } while (bytes < size);
    self.postMessage({ id, hash: digest.hex() });
  } catch {
    self.postMessage({ id, error: 'read' });
  }
}

// Limit each worker to one active file, even if several jobs arrive together.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(() => hashFile(data));
};
