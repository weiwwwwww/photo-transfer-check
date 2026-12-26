'use strict';

// A packaged worker can also have digest.js prepended to its source.
if (!self.Sha256) importScripts('digest.js');

const CHUNK_SIZE = 2 * 1024 * 1024;

// In browsers unable to read a cloned File, ask the page for a single
// transferable buffer. Do not request another until this one was consumed.
let pending = null;
function requestPart(id, start, end) {
  return new Promise(resolve => {
    pending = { id, start, resolve };
    self.postMessage({ id, start, end, request: true });
  });
}

async function hashFile({ id, file, readFromPage, size: length }) {
  try {
    const size = readFromPage ? length : file.size;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid file size');
    const digest = new self.Sha256();
    let lastUpdate = performance.now();
    let bytes = 0;
    do {
      const end = Math.min(bytes + CHUNK_SIZE, size);
      let buffer;
      if (readFromPage) {
        buffer = await requestPart(id, bytes, end);
      } else {
        const chunk = file.slice(bytes, end);
        buffer = chunk.arrayBuffer
          ? await chunk.arrayBuffer()
          : new FileReaderSync().readAsArrayBuffer(chunk);
      }
      if (!buffer || buffer.byteLength !== end - bytes) throw new Error('Incomplete read');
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
  if (data.part) {
    if (pending && pending.id === data.id && pending.start === data.start) {
      const { resolve } = pending;
      pending = null;
      resolve(data.buffer);
    }
    return;
  }
  queue = queue.then(() => hashFile(data));
};
