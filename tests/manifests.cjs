'use strict';
// STANDALONE=photo-check.html BROWSER=chrome node tests/manifests.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pw = require(process.env.PW_CORE || 'playwright');
const channel = process.env.BROWSER || 'chrome';
const address = pathToFileURL(path.resolve(process.env.STANDALONE || 'photo-check.html')).href;
const mock = {
  A:{'photo.JPG':'picture','photo.MOV':'video','x.XMP':'1234','old/name.jpg':'move'},
  B:{'photo.JPG':'picture','NOTES.txt':'note','x.XMP':'1235','new.jpg':'move'}
};

const inputA='#manifest',inputB='#manifestB';
async function run(browser,dir) {
  const errors=[];
  async function page(){
    const p=await browser.newPage({locale:'en-US',acceptDownloads:true});
    p.setDefaultTimeout(9000);
    await p.route(/^https?:/i,r=>{errors.push('network');return r.abort();});
    p.on('pageerror',e=>errors.push(e.message));
    p.on('download',d=>{if(!/^(photo-(source|copy)\.json|photo-(check-records|content)\.csv)$/.test(d.suggestedFilename()))errors.push('file name');});
    await p.goto(address);
    // Collect generated blobs before the browser's native download UI.
    await p.evaluate(()=>{
      const create=URL.createObjectURL.bind(URL);
      window.captures=[];
      URL.createObjectURL=blob=>{
        if(blob.type.startsWith('application/json')||blob.type.startsWith('text/csv'))captures.push(blob);
        return create(blob);
      };
      const native=window.Worker;
      window.workers=0;
      window.Worker=class extends native {
        constructor(...args){super(...args);workers++;}
      };
    });
    return p;
  }
  async function capture(p,btn,name){
    const prev=await p.evaluate(()=>captures.length);
    const actual=channel==='webkit'?null:p.waitForEvent('download');
    await p.click(btn);
    await p.waitForFunction(n=>captures.length===n+1,prev);
    const text=await p.evaluate(()=>captures.at(-1).text());
    if(actual){
      const item=await actual;
      assert.equal(item.suggestedFilename(),name);
      assert.equal((await fs.readFile(await item.path(),'utf8')).replace(/^\uFEFF/,''),text);
    }
    return text;
  }
  const json={};
  for(const id of ['A','B']){
    const folder=path.join(dir,id);
    for(const [rel,bytes] of Object.entries(mock[id])){
      const f=path.join(folder,rel);
      await fs.mkdir(path.dirname(f),{recursive:true});
      await fs.writeFile(f,bytes);
    }
    const p=await page();
    await p.setInputFiles('#folder'+id,folder);
    const file='photo-'+(id==='A'?'source':'copy')+'.json';
    const text=await capture(p,'#start',file);
    assert.equal(text,await capture(p,'#again',file));
    const list=JSON.parse(text);
    assert.equal(list.files.length,4);
    assert.equal(list.name,id);
    for(const r of list.files) {
      const data=mock[id][r.path];
      assert.equal(r.size,data.length);
      assert.equal(r.hash,crypto.createHash('sha256').update(data).digest('hex'));
    }
    assert(!text.includes(dir));
    json[id]=path.join(dir,file);
    await fs.writeFile(json[id],text);
    await p.close();
  }
  // Both live / manifest directions should agree on the same four differences.
  for(const id of ['A','B']){
    const p=await page();
    const other=id==='A'?'B':'A';
    await p.setInputFiles(id==='A'?inputA:inputB,json[id]);
    await p.waitForFunction(id=>document.querySelector('#name'+id).textContent.includes('Manifest'),id);
    assert(await p.isDisabled('#start'));
    await p.setInputFiles('#folder'+other,path.join(dir,other));
    await p.click('#start');await p.waitForSelector('#report');
    assert.equal(await p.evaluate(()=>workers),1);
    assert.match(await p.innerText('#outcome'),/4 to review/);
    assert.equal(await p.isVisible('#save'),id==='B');
    assert.equal(await p.isVisible('#saveB'),id==='A');
    const csv=await capture(p,'#csv','photo-check-records.csv');
    const type=id==='A'?'"manifest","folder"':'"folder","manifest"';
    assert(csv.trim().split('\n').slice(1).every(line=>line.trimEnd().endsWith(type)));
    await p.close();
  }
  const p=await page();
  await p.setInputFiles(inputB,json.B);
  await p.waitForFunction(()=>document.querySelector('#nameB').textContent.includes('Manifest'));
  await p.setInputFiles(inputA,json.A);
  await p.waitForSelector('#start:enabled');await p.click('#start');
  await p.waitForSelector('#report');
  assert.equal(await p.evaluate(()=>workers),0);
  assert.match(await p.innerText('#reportnote'),/Neither drive was read/);
  for(const tag of ['missing','extra','changed','moved'])assert.equal(await p.locator('#rows .'+tag).count(),1);
  await p.fill('#search','name.jpg');
  assert.equal(await p.locator('#rows details').count(),1);
  const all=await capture(p,'#csv','photo-check-records.csv');
  const lines=all.trim().split(/\r?\n/);
  assert.equal(lines.length,6);
  assert(lines[0].endsWith('"source_basis","copy_basis"'));
  assert(lines.slice(1).every(line=>line.endsWith('"manifest","manifest"')));
  await p.click('#content');
  assert.match(await p.innerText('#outcome'),/Found 2 of 4/);
  assert.equal(await p.locator('#rows .absent').count(),2);
  assert.equal(await p.locator('#rows .found').count(),2);
  assert.equal(await p.inputValue('#search'),'');
  await p.click('[data-key=absent]');
  assert.equal(await p.locator('#rows details').count(),2);
  const details=(await capture(p,'#csv','photo-content.csv')).trim().split(/\r?\n/);
  assert.equal(details.length,5);
  assert(details[0].includes('copy_example'));
  assert(details.slice(1).every(line=>line.endsWith('"manifest","manifest"')));
  assert(details.some(line=>line.includes('"old/name.jpg","new.jpg"')));
  assert.equal(await p.evaluate(()=>workers),0);
  await p.click('#paths');
  assert.equal(await p.locator('#rows details').count(),4);
  await p.click('#lang');assert.match(await p.innerText('#reportnote'),/都没有重新读盘/);
  await p.click('#lang');
  await p.setInputFiles(inputB,{name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"bad":true}')});
  await p.waitForFunction(()=>document.querySelector('#message').innerText.includes('Invalid'));
  assert(await p.isHidden('#report'));assert(await p.isDisabled('#start'));
  await p.setInputFiles(inputB,json.A);
  await p.waitForSelector('#start:enabled');await p.click('#start');
  await p.waitForSelector('#report');
  assert.match(await p.innerText('#outcome'),/Records match/);
  assert.match(await p.innerText('#reportnote'),/independent folders/);
  assert.equal(await p.evaluate(()=>workers),0);
  await p.click('#clear');assert(await p.isHidden('#report'));assert(await p.isDisabled('#start'));
  assert.deepEqual(errors,[]);
  await p.close();console.log(channel,'two independent exports, mixed inputs, records-only, source flags, rejection and reset OK');
}
(async()=>{
 const root=await fs.realpath(os.tmpdir());
 const dir=await fs.mkdtemp(path.join(root,'ptc-records-'));
 let browser;
 try{
   browser=channel==='webkit'?await pw.webkit.launch():await pw.chromium.launch({channel});
   await run(browser,dir);
 }finally{
   if(browser)await browser.close();
   const actual=await fs.realpath(dir);
   assert.equal(path.dirname(actual),root);
   assert(/^ptc-records-[A-Za-z0-9]+$/.test(path.basename(actual)));
   await fs.rm(actual,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
