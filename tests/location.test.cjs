'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {compare,locate,csv}=require('../web/compare.js');
const row=(path,code='a',size=7)=>({path,size,hash:code?code.repeat(64):undefined});

test('a complete content swap is still a path mismatch',()=>{
  const a=[row('A.jpg','a'),row('B.jpg','b')], b=[row('A.jpg','b'),row('B.jpg','a')];
  assert.equal(compare(a,b).counts.changed,2);
  const r=locate(a,b);
  assert.equal(r.counts.found,2);
  assert.deepEqual(r.results.map(({a,b})=>[a.path,b.path]),[['A.jpg','B.jpg'],['B.jpg','A.jpg']]);
  assert.equal(compare(a,b).counts.changed,2);
});
test('two identical originals and one copy retain both paths and show a shortfall',()=>{
  const a=[row('folder/a'),row('folder/b')], b=[row('folder/c')];
  const r=locate(a,b);
  assert.equal(r.counts.fewer,2);
  assert(r.results.every(x=>x.sourceCount===2&&x.copyCount===1&&x.b.path==='folder/c'));
  const pathReport=compare(a,b);
  assert.equal(pathReport.counts.missing,2);assert.equal(pathReport.counts.extra,1);
});
test('prefer same path and otherwise use a stable example from repeated content',()=>{
  const src=[row('photos/day'),row('photos/night')], copy=[row('photos/night'),row('old/b'),row('old/a')];
  const r=locate(src,copy);
  assert.equal(r.results[0].b.path,'old/a');
  assert.equal(r.results[1].b.path,'photos/night');
  assert.deepEqual(r,locate(src.slice().reverse(),copy.slice().reverse()));
});
test('absent, unknown, empty and different byte counts stay distinct',()=>{
  const src=[row('failed',null),row('zero','a',0),row('name','b',1),row('same')];
  const r=locate(src,[row('name','b',7),row('other','a',0),row('ok')]);
  assert.deepEqual(r.counts,{absent:1,unknown:1,fewer:0,empty:1,found:1});
  assert.equal(r.results[0].path,'name');
});
test('an unreadable destination prevents a claim of absence or fewer matching paths',()=>{
  const a=[row('dup1'),row('dup2'),row('another','b'),row('ok','c')];
  const r=locate(a,[row('bad',null),row('dup1'),row('ok','c')]);
  assert.equal(r.unreadable,1);
  assert.deepEqual(r.counts,{absent:0,unknown:3,fewer:0,empty:0,found:1});
  assert.equal(r.results.find(s=>s.path==='dup2').b.path,'dup1');
});
test('the content CSV labels saved records, neutralizes formulas, and keeps only the example path',()=>{
  const a=[row('=draft,"x".jpg')], b=[row('+snapshot'),row('z')];
  const r=locate(a,b);
  const s=csv(r.results,['manifest','folder'],true);
  assert(s.startsWith('\uFEFF"status","source","copy_example","source_bytes"'));
  assert(s.includes('"found","\'=draft,""x"".jpg","\'+snapshot"'));
  assert(s.endsWith('"1","2","manifest","folder"\r\n'));
});
test('100,000 identical entries on each side stay linear in output size',()=>{
  const s=Array.from({length:100000},(_,i)=>row('s/'+i));
  const t=s.map((a,i)=>row('c/'+i));
  const r=locate(s,t);
  assert.equal(r.results.length,100000);
  assert.equal(r.counts.found,100000);
  assert(r.results.every(x=>x.sourceCount===100000&&x.copyCount===100000));
});
