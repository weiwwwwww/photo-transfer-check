/* All matching is case-sensitive and relative to the selected folder. */
'use strict';
const Inventory = (() => {
  const CAP = 100000;
  const MAX_MANIFEST = 48 * 1024 * 1024;
  const format = 'photo-transfer-check/sha256/v1';
  const order = ['failed', 'missing', 'changed', 'moved', 'extra', 'same'];

  function checked(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > CAP) throw Error('count');
    const seen = new Set();
    let bytes = 0;
    for (const r of rows) {
      if (!r || typeof r.path !== 'string' || !r.path.length || r.path.length > 8192 ||
          r.path.includes('\0') || r.path.split('/').some(x => !x || x === '..' || x === '.') ||
          seen.has(r.path) || !Number.isSafeInteger(r.size) || r.size < 0) throw Error('invalid');
      seen.add(r.path);
      bytes += r.size;
      if (!Number.isSafeInteger(bytes)) throw Error('count');
    }
    return rows;
  }
  function isName(name) {
    return typeof name === 'string' && !!name.length && name.length <= 512 &&
      !name.includes('/') && !name.includes('\0') && name !== '.' && name !== '..';
  }
  function directory(files) {
    if (!files.length || files.length > CAP) throw Error('count');
    const root = files[0].webkitRelativePath.split('/')[0];
    if (!isName(root)) throw Error('invalid');
    const rows = Array.from(files, file => {
      if (!file.webkitRelativePath.startsWith(root + '/')) throw Error('invalid');
      return { path: file.webkitRelativePath.slice(root.length + 1), size: file.size, file };
    });
    return { name: root, rows: checked(rows) };
  }
  function snapshot(list) {
    if (!isName(list.name)) throw Error('invalid');
    if (list.rows.some(r => !validHash(r.hash))) throw Error('failed');
    const data = JSON.stringify({format, name:list.name, files:checked(list.rows).map(
      ({path,size,hash}) => ({path,size,hash}))});
    if (new Blob([data]).size > MAX_MANIFEST) throw Error('count');
    return data;
  }
  const validHash = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);
  function parse(text) {
    if (typeof text !== 'string' || new Blob([text]).size > MAX_MANIFEST) throw Error('invalid');
    let data;
    try { data = JSON.parse(text); } catch { throw Error('invalid'); }
    if (!data || data.format !== format || !isName(data.name)) throw Error('invalid');
    const rows = checked(data.files).map(({path,size,hash}) => {
      if (!validHash(hash)) throw Error('invalid');
      return {path,size,hash};
    });
    return {name:data.name, rows, imported:true};
  }
  function key(row) { return row.size + ':' + row.hash; }
  function uniqueByDigest(rows) {
    const index = new Map();
    for (const r of rows) {
      if (!r.size || !validHash(r.hash)) continue;
      index.set(key(r), index.has(key(r)) ? null : r);
    }
    return index;
  }
  // A sidecar is flagged only when its sibling actually occurs in the source.
  function family(path) {
    const match = /^(.*)\.(arw|dng|nef|raf|cr[23]|orf|rw2|heic|heif|jpe?g|png|tiff?|xmp|aae|mov|mp4)$/i.exec(path);
    return match ? [match[1], match[2].toLowerCase()] : null;
  }
  function compare(source, copy) {
    const target = new Map(checked(copy).map(r=>[r.path,r]));
    const unmatched = [], results = [], counts = Object.fromEntries(order.map(k=>[k,0]));
    const families = new Map();
    const add = (status,a,b) => {
      const path = (a || b).path;
      results.push({status,path,a,b});
      counts[status]++;
    };
    let unreadable = false;
    for (const a of checked(source)) {
      const pair = family(a.path);
      if (pair) {
        const [base,ext] = pair;
        if (!families.has(base)) families.set(base,new Set());
        families.get(base).add(ext);
      }
      const b = target.get(a.path);
      if (b) target.delete(a.path);
      if (!validHash(a.hash) || (b && !validHash(b.hash))) {
        unreadable = true;
        add('failed',a,b);
      } else if (b) {
        add(a.hash === b.hash && a.size === b.size ? 'same' : 'changed',a,b);
      } else unmatched.push(a);
    }
    // A missing digest or duplicate content can make a suggested move ambiguous.
    const left = uniqueByDigest(source), right = uniqueByDigest(copy);
    unreadable ||= copy.some(r=>!validHash(r.hash));
    for (const a of unmatched) {
      const b = right.get(key(a));
      if (!unreadable && left.get(key(a)) === a && b && target.has(b.path)) {
        target.delete(b.path);
        add('moved',a,b);
      } else add('missing',a,null);
    }
    for (const b of target.values()) add(validHash(b.hash)?'extra':'failed',null,b);
    for (const r of results) {
      const p = r.a && family(r.path);
      if (p && r.status !== 'same') {
        const other = [...families.get(p[0])].filter(ext=>ext!==p[1]).sort();
        if (other.length) r.siblings = other.join(', ');
      }
    }
    results.sort((x,y)=>order.indexOf(x.status)-order.indexOf(y.status) ||
      (x.path<y.path ? -1 : x.path>y.path ? 1 : 0));
    return {results,counts};
  }
  function csv(rows) {
    function cell(s) {
      let value = String(s??'');
      if (/^(?:[\s\uFEFF]*[=+@\-＝＋－＠]|[\t\r\n])/.test(value)) value = "'" + value;
      return '"' + value.replaceAll('"','""') + '"';
    }
    const table = [['status','source','copy','source_bytes','copy_bytes',
      'source_sha256','copy_sha256','source_sibling_extensions']];
    for (const {status,a,b,siblings} of rows) {
      table.push([status,a?.path,b?.path,a?.size,b?.size,a?.hash,b?.hash,siblings]);
    }
    return '\uFEFF' + table.map(row=>row.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  return {directory, compare, csv, snapshot, parse, order, MAX_MANIFEST};
})();
if (typeof module !== 'undefined') module.exports = Inventory;
