'use strict';

// 只使用 Node 自带测试工具和项目已有代码，构造固定数据，无需外部网络或真实照片。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const Audit = require('./audit.js');
const Inventory = require('../web/compare.js');

// 以标准库生成已知内容的实际指纹，测试数据和页面实现独立。
function file(path, value) {
  return {
    path, size: Buffer.byteLength(value),
    hash: createHash('sha256').update(value).digest('hex')
  };
}

// 以相同内容而不同路径构造副本，检查移动、覆盖和缺失的差异。
function renamed(row, path) {
  return { ...row, path };
}

// 核对首屏案例具备可复现实物输入，不靠硬编码一行结果。
test('both copies match and share one missing movie', () => {
  const [base, a, b] = Audit.demo();
  const data = ['sample-a', 'clip', 'sample-b', '1012', 'sunset'];
  assert.deepEqual(base, data.map((s, i) => file(base[i].path, s)));
  const result = Audit.compare(base, a, b);
  assert.equal(result.equal, true);
  assert.equal(result.lostContents, 1);
  assert.deepEqual(result.rows.map(x => x.status), ['neither', 'same', 'same', 'same', 'same']);
  assert.equal(result.rows[0].path, 'DCIM/IMG_0381.MOV');
  assert.equal(result.counts.same, 4);
});

// 同字节数、同路径但内容已被替换，仍必须判为没有匹配。
test('equal path and size cannot hide changed bytes in both backups', () => {
  const source = file('A.jpg', 'abcd');
  const changed = file('A.jpg', 'dcba');
  const result = Audit.compare([source], [changed], [changed]);
  assert.equal(result.counts.neither, 1);
  assert.equal(result.rows[0].a.replaced, true);
  assert.equal(result.rows[0].b.replaced, true);
  assert.equal(result.rows[0].a.path, '');
  assert.equal(result.equal, true);
});

// 当一份副本有不同的文件名，另一份有不同的内容时，分别指出哪一边仍能找到。
test('only one side has the content and a moved copy can still be found', () => {
  const p = file('before/a', 'a');
  const q = file('before/b', 'b');
  const report = Audit.compare([p, q], [renamed(p, 'new/a'), file('before/b', 'x')], [q]);
  assert.equal(report.counts.onlyA, 1);
  assert.equal(report.counts.onlyB, 1);
  assert.equal(report.rows[0].a.path, 'new/a');
  assert.equal(report.rows[1].a.replaced, true);
  assert.equal(report.equal, false);
});

// 改名、异大小写及额外文件均不影响原内容匹配，代表路径应固定。
test('relocation with another item at the original path and stable example choice', () => {
  const old = file('p', 'photo');
  const extra = [file('p', 'new'), renamed(old, 'z'), renamed(old, 'P')];
  const result = Audit.compare([old], extra, [...extra].reverse());
  assert.equal(result.equal, true);
  assert.equal(result.counts.relocated, 1);
  assert.equal(result.rows[0].a.path, 'P');
  assert.equal(result.rows[0].b.path, 'P');
  assert.equal(result.rows[0].b.replaced, true);
  assert.equal(result.lostContents, 0);
});

// 一种内容过去有两份，但现在只有一份，不能说内容本身丢了。
test('fewer copies flags every affected path without inventing an individual deletion', () => {
  const original = file('p', 'image');
  const saved = [original, renamed(original, 'q')];
  const report = Audit.compare(saved, saved, [original]);
  assert.equal(report.counts.fewer, 2);
  assert.equal(report.lostContents, 0);
  assert.equal(report.rows[0].expected, 2);
  assert.equal(report.rows[1].b.count, 1);
  assert.equal(report.rows[1].b.path, 'p');
  assert.equal(report.rows.length, 2);
});

// 两条历史路径同时丢失同一内容时，路径和不同内容必须给出两个独立数字。
test('count missing repeated content only once', () => {
  const old = file('a', 'clip');
  const other = file('new', 'other');
  const report = Audit.compare([old, renamed(old, 'b')], [other], [other]);
  assert.equal(report.lostContents, 1);
  assert.equal(report.counts.neither, 2);
});

// 零字节文件只能在原位置检查，不能凭空摘要认定文件已移动。
test('empty files are manual review and never matched to a different empty path', () => {
  const blank = file('empty', '');
  const report = Audit.compare([blank], [blank], [file('elsewhere', '')]);
  assert.equal(report.counts.empty, 1);
  assert.equal(report.lostContents, 0);
  assert.equal(report.rows[0].b.path, '');
  assert.equal(report.rows[0].a.exact, true);
});

// 备份目录后来出现新文件时只追查历史记录，新增文件不能被列为缺项。
test('reference scope excludes new files and equality is separate', () => {
  const old = file('original', 'ref');
  const result = Audit.compare([old], [old, file('new', 'extra')], [old]);
  assert.equal(result.equal, false);
  assert.equal(result.counts.same, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(Audit.csv(result).split('\r\n').length, 2);
});

// 本工具先前导出的清单可直接读回，字段损坏或目录异常要阻止比较。
test('roundtrip v1 manifests and reject incomplete or invalid data', () => {
  const [base, a, b] = Audit.demo();
  const restored = [base, a, b].map(rows => Inventory.parse(Inventory.snapshot({ name: 'test', rows })).rows);
  assert.deepEqual(Audit.compare(...restored), Audit.compare(base, a, b));
  const invalid = [[], [base[0], base[0]], [{ ...base[0], size: -1 }], [{ ...base[0], hash: 'bad' }]];
  // 把每种错误轮流放进三个来源，确保它们都会阻止本次报告。
  for (const rows of invalid) {
    // 每个来源的相同错误都不能被转成丢失结果。
    assert.throws(() => Audit.compare(rows, a, b));
    assert.throws(() => Audit.compare(base, rows, b));
    assert.throws(() => Audit.compare(base, a, rows));
  }
  const example = JSON.parse(Inventory.snapshot({ name: '参考', rows: base }));
  example.files[0].path = '../elsewhere';
  assert.throws(() => Inventory.parse(JSON.stringify(example)));
  assert.throws(() => Inventory.parse('{"files":[],"format":"different"}'));
});

// 导出包含断行、公式、双引号或中文的路径时须安全转义，不把摘要带出。
test('CSV is UTF-8, quoted, protected and includes only findings', () => {
  const row = file('  =x,"测"\n片', 's');
  const copy = file('keep', 'k');
  const result = Audit.compare([row, copy], [renamed(row, '@shift'), copy], [copy]);
  const text = Audit.csv(result);
  assert.ok(text.startsWith('\ufeffstatus,'));
  assert.ok(text.includes('"\'  =x,""测""\n片"'));
  assert.ok(text.includes('"\'@shift"'));
  assert.ok(!text.includes(row.hash));
  assert.ok(!text.includes('"keep"'));
  assert.ok(text.endsWith('\r\n'));
});

// 针对长路径重复产生的巨大 CSV，必须失败而不是将截断文件交给用户。
test('over-size reports stop before download', () => {
  const row = file('测'.repeat(7800), 'original');
  const other = file('elsewhere', 'different');
  const result = Audit.compare([row], [other], [other]);
  result.rows = Array(2300).fill(result.rows[0]);
  assert.throws(() => Audit.csv(result), /tooLarge/);
});

// 对十万条重复内容保留线性输出，明确边界之外停止，防止两两展开。
test('100,000 identical files do not expand into pairs and 100,001 is refused', () => {
  const item = file('p', 'x');
  const many = Array.from({ length: 100000 }, (_, i) => renamed(item, 'dir/' + i));
  const report = Audit.compare(many, many, many);
  assert.equal(report.equal, true);
  assert.equal(report.rows.length, 100000);
  assert.equal(report.counts.same, 100000);
  assert.equal(report.rows[99999].expected, 100000);
  assert.throws(() => Audit.compare([...many, item], [item], [item]), /count/);
});
