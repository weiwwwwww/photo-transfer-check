// Incremental SHA-256 for workers on plain HTTP. Constants and operations
// follow FIPS 180-4, sections 4.1.2, 4.2.2, 5.3.3 and 6.2.
(function () {
  'use strict';

  const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, bits) {
    return (x >>> bits) | (x << (32 - bits));
  }

  class Sha256 {
    constructor() {
      this.state = new Int32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
      ]);
      this.words = new Int32Array(64);
      this.tail = new Uint8Array(64);
      this.tailView = new DataView(this.tail.buffer);
      this.length = 0;
      this.result = null;
    }

    update(bytes) {
      if (this.result !== null) throw new Error('Digest already finalized');
      if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1) {
        throw new TypeError('Expected a Uint8Array');
      }
      const size = bytes.byteLength;
      const pending = this.length % 64;
      if (!Number.isSafeInteger(this.length + size)) throw new RangeError('Input too large');
      this.length += size;

      // Only copy incomplete blocks. No reference to the incoming slice survives.
      let offset = 0;
      if (pending) {
        offset = Math.min(64 - pending, size);
        this.tail.set(bytes.subarray(0, offset), pending);
        if (pending + offset < 64) return this;
        this.compress(this.tailView, 0);
      }
      if (offset + 64 <= size) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, size);
        while (offset + 64 <= size) {
          this.compress(view, offset);
          offset += 64;
        }
      }
      if (offset < size) this.tail.set(bytes.subarray(offset));
      return this;
    }

    compress(view, offset) {
      const w = this.words;
      const s = this.state;
      for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        const sigma0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        const sigma1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + sigma0 + w[i - 7] + sigma1) | 0;
      }

      let a = s[0], b = s[1], c = s[2], d = s[3];
      let e = s[4], f = s[5], g = s[6], h = s[7];
      for (let i = 0; i < 64; i++) {
        const sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const choose = (e & f) ^ (~e & g);
        const t1 = (h + sum1 + choose + K[i] + w[i]) | 0;
        const sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (sum0 + majority) | 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      s[0] += a;
      s[1] += b;
      s[2] += c;
      s[3] += d;
      s[4] += e;
      s[5] += f;
      s[6] += g;
      s[7] += h;
    }

    hex() {
      if (this.result !== null) return this.result;
      const pending = this.length % 64;
      this.tail[pending] = 0x80;
      this.tail.fill(0, pending + 1);
      if (pending >= 56) {
        this.compress(this.tailView, 0);
        this.tail.fill(0);
      }
      // 2^29 bytes = 2^32 bits. Keep the total byte count out of bitwise ops.
      this.tailView.setUint32(56, Math.floor(this.length / 0x20000000));
      this.tailView.setUint32(60, this.length * 8);
      this.compress(this.tailView, 0);
      this.result = Array.from(this.state, word => (word >>> 0).toString(16).padStart(8, '0')).join('');
      return this.result;
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sha256;
    module.exports.Sha256 = Sha256;
  } else {
    self.Sha256 = Sha256;
  }
})();
