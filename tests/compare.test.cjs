'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { directory, compare, snapshot, parse, csv, MAX_MANIFEST } = require('../web/compare.js');

function row(path, content = path) {
  return {
    path,
    size: Buffer.byteLength(content),
    hash: createHash('sha256').update(content).digest('hex')
  };
}

const file = (webkitRelativePath, size = 3) => ({ webkitRelativePath, size });
const summary = report => report.results.map(r => [r.status, r.a?.path, r.b?.path]);

test('directory strips exactly one root, preserves file handles and rejects mixed roots', () => {
  const files = [file('原片/五月/01.JPG'), file('原片/原片/01.JPG', 0)];
  const source = directory({ 0: files[0], 1: files[1], length: 2 });
  assert.equal(source.name, '原片');
  assert.deepEqual(source.rows.map(r => r.path), ['五月/01.JPG', '原片/01.JPG']);
  assert.equal(source.rows[0].file, files[0]);
  assert.equal(source.rows[1].size, 0);
  assert.equal(directory([file('backup/五月/01.JPG')]).rows[0].path, source.rows[0].path);
  assert.throws(() => directory([file('a/1'), file('ab/2')]), /invalid/);
  assert.throws(() => directory([file('one.jpg')]), /invalid/);
  assert.throws(() => directory([file('root/x'), file('root/x')]), /invalid/);
  assert.throws(() => directory([]), /count/);
  assert.throws(() => directory({ length: 100001 }), /count/);
});

test('exact paths win over candidate moves and the report is sorted by status then path', () => {
  const source = [row('a', 'A'), row('z', 'Z'), row('b', 'B'), row('d', 'D'), row('c', 'C')];
  const copy = [row('d', 'B'), row('a', 'A'), row('nested/c', 'C'), row('e', 'D')];
  const report = compare(source, copy);
  assert.deepEqual(report.counts, { failed: 0, missing: 2, changed: 1, moved: 1, extra: 1, same: 1 });
  assert.deepEqual(summary(report), [
    ['missing', 'b', undefined], ['missing', 'z', undefined],
    ['changed', 'd', 'd'], ['moved', 'c', 'nested/c'],
    ['extra', undefined, 'e'], ['same', 'a', 'a']
  ]);
  assert.deepEqual(report.results.map(r => r.path), ['b', 'z', 'd', 'c', 'e', 'a']);
});

test('case, directory and Unicode normalization differences are preserved', () => {
  const source = [row('RAW/1.JPG', 'one'), row('RAW/1.jpg', 'two'), row('é.jpg', 'three')];
  const copy = [row('raw/1.JPG', 'one'), row('RAW/1.jpg', 'two'), row('e\u0301.jpg', 'three')];
  assert.deepEqual(summary(compare(source, copy)), [
    ['moved', 'RAW/1.JPG', 'raw/1.JPG'], ['moved', 'é.jpg', 'e\u0301.jpg'],
    ['same', 'RAW/1.jpg', 'RAW/1.jpg']
  ]);
});

test('duplicate content on either side prevents moves, even with an exact match elsewhere', () => {
  const a = row('a', 'photo'), b = row('b', 'photo'), c = row('c', 'photo');
  for (const [source, copy, missing, extra] of [
    [[a, b], [c], 2, 1], [[a], [b, c], 1, 2], [[a, b], [b, c], 1, 1],
    [[a, b, c], [row('d', 'photo')], 3, 1]
  ]) {
    const { counts } = compare(source, copy);
    assert.equal(counts.moved, 0);
    assert.equal(counts.missing, missing);
    assert.equal(counts.extra, extra);
  }
});

test('equal hashes require equal sizes, and zero-byte files never imply moves', () => {
  const source = [row('empty', ''), row('blank', ''), row('x'), row('y')];
  const copy = [row('empty', ''), row('new', ''), { ...row('x'), size: 2 },
    { ...row('renamed', 'y'), size: 2 }];
  assert.deepEqual(summary(compare(source, copy)), [
    ['missing', 'blank', undefined], ['missing', 'y', undefined], ['changed', 'x', 'x'],
    ['extra', undefined, 'new'], ['extra', undefined, 'renamed'], ['same', 'empty', 'empty']
  ]);
  assert.equal(compare([row('a', '')], [row('b', '')]).counts.moved, 0);
});

test('a read failure on either side is reported once and prevents speculative moves', () => {
  const bad = { path: 'bad', size: 1 };
  for (const [left, right] of [
    [[bad], []], [[], [bad]], [[bad], [row('bad')]], [[row('bad')], [bad]], [[bad], [bad]]
  ]) {
    const source = [...left, row('old', 'photo'), row('ok')];
    const copy = [...right, row('new', 'photo'), row('ok')];
    const report = compare(source, copy);
    assert.deepEqual(report.counts, { failed: 1, missing: 1, changed: 0, moved: 0, extra: 1, same: 1 });
    assert.deepEqual(summary(report)[0], ['failed', left[0]?.path, right[0]?.path]);
  }
  assert.throws(() => snapshot({ name: 'x', rows: [bad] }), /failed/);
});

test('sibling hints use existing original files with the same folder and exact stem', () => {
  const source = ['d/IMG.1.HEIC', 'd/IMG.1.mOv', 'd/IMG.1.AAE', 'd/IMG.1.xmp',
    'd/IMG.1.XMP', 'd/IMG.1.txt', 'd/img.1.JPG', 'other/IMG.1.CR3'].map(path => row(path));
  const copy = [row('d/IMG.1.HEIC'), row('d/IMG.1.AAE', 'edited'), row('d/IMG.1.jpg')];
  const report = compare(source, copy);
  const hints = Object.fromEntries(report.results.map(r => [r.path, r.siblings]));
  assert.equal(hints['d/IMG.1.xmp'], 'aae, heic, mov');
  assert.equal(hints['d/IMG.1.mOv'], 'aae, heic, xmp');
  assert.equal(hints['d/IMG.1.AAE'], 'heic, mov, xmp');
  for (const path of ['d/IMG.1.HEIC', 'd/IMG.1.txt', 'd/img.1.JPG', 'other/IMG.1.CR3', 'd/IMG.1.jpg']) {
    assert.equal(hints[path], undefined, path);
  }
});

test('manifest round trip strips handles and unrelated fields and retains exact paths', () => {
  const rows = [row('五月/1.jpg'), row('五月/1.JPG'), row('空档', '')];
  const source = { name: '相册', rows: rows.map(r => ({ ...r, file: { private: true }, time: 123 })) };
  const text = snapshot(source);
  const data = JSON.parse(text);
  assert.deepEqual(data, { format: 'photo-transfer-check/sha256/v1', name: source.name, files: rows });
  data.files[0].file = 'ignore';
  const loaded = parse(JSON.stringify(data));
  assert.deepEqual(loaded, { name: source.name, imported: true, rows });
  assert.equal(snapshot(loaded), text);
  assert.equal(compare(loaded.rows, rows).counts.same, 3);
});

test('directory selection, manifest export and import agree on valid root names', () => {
  const rows = [row('x.jpg')];
  const data = JSON.parse(snapshot({ name: 'album', rows }));
  for (const name of ['', '.', '..', 'a\0b', 'x'.repeat(513)]) {
    assert.throws(() => directory([file(name + '/x.jpg')]), /invalid/);
    assert.throws(() => snapshot({ name, rows }), /invalid/);
    assert.throws(() => parse(JSON.stringify({ ...data, name })), /invalid/);
  }
  for (const name of [null, 1, 'a/b']) {
    assert.throws(() => snapshot({ name, rows }), /invalid/);
    assert.throws(() => parse(JSON.stringify({ ...data, name })), /invalid/);
  }
  const name = '相'.repeat(512);
  assert.equal(directory([file(name + '/x.jpg')]).name, name);
  assert.equal(parse(snapshot({ name, rows })).name, name);
});

test('manifest import enforces 48 MiB in UTF-8 bytes, including ignored fields', () => {
  assert.equal(MAX_MANIFEST, 48 * 1024 * 1024);
  const data = snapshot({ name: 'camera', rows: [row('x')] });
  const text = '{"notes":"' + '图'.repeat(MAX_MANIFEST / 3) + '",' + data.slice(1);
  assert.ok(text.length < MAX_MANIFEST);
  assert.ok(Buffer.byteLength(text) > MAX_MANIFEST);
  assert.throws(() => parse(text), /invalid/);
});

test('malformed, unsupported, unbounded or ambiguous manifests are rejected', () => {
  const good = row('dir/p.jpg');
  const base = JSON.parse(snapshot({ name: 'camera', rows: [good] }));
  const read = changes => parse(JSON.stringify({ ...base, ...changes }));
  for (const text of ['{', 'null', '[]', '""']) assert.throws(() => parse(text), /invalid/);
  assert.throws(() => read({ format: 'photo-transfer-check/sha256/v2' }), /invalid/);
  for (const files of [[], null, {}, new Array(100001)]) assert.throws(() => read({ files }), /count/);
  for (const path of [null, '', '/a', 'a/', 'a//b', '../a', 'a/../b', 'a/./b', 'a\0b', 'a'.repeat(8193)]) {
    assert.throws(() => read({ files: [{ ...good, path }] }), /invalid/);
  }
  for (const size of [-1, 0.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => read({ files: [{ ...good, size }] }), /invalid/);
  }
  for (const hash of [null, 0, 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), good.hash.toUpperCase()]) {
    assert.throws(() => read({ files: [{ ...good, hash }] }), /invalid/);
  }
  assert.throws(() => read({ files: [good, good] }), /invalid/);
  assert.throws(() => read({ files: [good, { ...row('x'), size: Number.MAX_SAFE_INTEGER }] }), /count/);
  assert.equal(read({ name: 'a'.repeat(512), files: [{ ...good, path: 'b'.repeat(8192) }] }).rows.length, 1);
});

test('CSV includes a BOM, quotes and escapes fields, and preserves zero and missing values', () => {
  const original = row('图,"一"\n.jpg', '');
  const header = '\uFEFF"status","source","copy","source_bytes","copy_bytes","source_sha256","copy_sha256","source_sibling_extensions"\r\n';
  const line = '"missing","图,""一""\n.jpg","","0","","' + original.hash + '","","heic, xmp"\r\n';
  assert.equal(csv([{ status: 'missing', a: original, siblings: 'heic, xmp' }]), header + line);
});

test('CSV prevents formula interpretation for both path columns after whitespace and BOM', () => {
  for (const prefix of ['=', '+', '-', '@', '＝', '＋', '－', '＠', '  =', '\uFEFF\t+', '\t', '\r', '\n']) {
    const name = prefix + '123.jpg';
    const text = csv([{ status: 'same', a: row(name), b: row(name) }]);
    const quoted = '"' + "'" + name + '"';
    assert.ok(text.includes('"same",' + quoted + ',' + quoted + ','), JSON.stringify(prefix));
  }
});

test('permuting or reversing the inputs preserves pairings and accounts for each file once', () => {
  let seed = 718;
  const pick = limit => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 0x100000000) * limit);
  };
  const paths = Array.from({ length: 30 }, (_, i) => 'f' + i);
  const sample = () => paths.filter((_, i) => i === 0 || pick(3)).map(path => {
    const r = row(path, pick(8) ? String(pick(20)) : '');
    if (!pick(80)) delete r.hash;
    return r;
  });
  const mirror = { missing: 'extra', extra: 'missing' };
  for (let i = 0; i < 100; i++) {
    const a = sample(), b = sample();
    const report = compare(a, b);
    assert.deepEqual(compare([...a].reverse(), [...b].reverse()), report);
    for (const [rows, side] of [[a, 'a'], [b, 'b']]) {
      const found = report.results.flatMap(r => r[side] ? [r[side].path] : []);
      assert.deepEqual(found.sort(), rows.map(r => r.path).sort());
    }
    const reversed = summary(compare(b, a)).map(([s, x, y]) => [mirror[s] || s, y, x]);
    assert.deepEqual(reversed.sort(), summary(report).sort());
  }
});
