'use strict';
// Optional browser smoke test. Needs Playwright, and Chrome or Chromium.
const { chromium } = require(process.env.PW_CORE || 'playwright');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const repo=process.env.APP_DIR||path.resolve(__dirname,'..');
const offline=process.env.STANDALONE ? pathToFileURL(process.env.STANDALONE).href : '';

async function audit() {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ptc-test-'));
  const app=offline ? null : spawn(process.env.PYTHON||'python3',['-B','server.py','--port','0'],
    {cwd:repo,windowsHide:true,stdio:['ignore','pipe','inherit']});
  let browser;
  const screenshot=async(p,name)=>{
    if(!process.env.SCREEN_DIR) return;
    await fs.mkdir(process.env.SCREEN_DIR,{recursive:true});
    await p.screenshot({path:path.join(process.env.SCREEN_DIR,name+'.png'),fullPage:true});
  };
  try {
    const [line]=app ? await once(app.stdout,'data') : [];
    const origin=offline||'http://127.0.0.1:'+line.toString().trim().split(' ').at(-1);
    browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||undefined});
    const ctx=await browser.newContext({locale:'zh-CN',viewport:{width:1240,height:800},acceptDownloads:true});
    if(offline) await ctx.setOffline(true);
    const errors=[],requests=[];
    await ctx.route('**/*',route=>{
      const {pathname,origin:host,href,protocol}=new URL(route.request().url());
      const method=route.request().method();
      requests.push([pathname,method]);
      const allowed=offline ? (href===offline || protocol==='blob:' || protocol==='data:') :
        (host===origin && /^\/(app\.js|style\.css|icon\.svg|compare\.js|worker\.js|digest\.js)?$/.test(pathname));
      if(!allowed || method!=='GET'){
        errors.push(method+' '+pathname);
        return route.abort();
      }
      return route.continue();
    });
    const p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    p.setDefaultTimeout(9000);
    const download=async button=>{
      const [f]=await Promise.all([p.waitForEvent('download'),p.click(button)]);
      return fs.readFile(await f.path(),'utf8');
    };
    const place=async(side,files)=>{
      const root=path.join(dir,side);
      for(const [n,contents] of Object.entries(files)){
        const f=path.join(root,n);await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,contents);
      }
      return root;
    };
    const source=await place('originals',{'旅行/IMG.HEIC':'pic','旅行/IMG.MOV':'video',
      '旅行/修改.XMP':'1234','日落.jpg':'moved','large.raw':Buffer.alloc(2300000,35),'=1+2.csv':''});
    const copy=await place('backup',{'旅行/IMG.HEIC':'pic','旅行/修改.XMP':'1235',
      '日落副本.jpg':'moved','large.raw':Buffer.alloc(2300000,35),'=1+2.csv':'','extra.jpg':'new'});
    await p.goto(origin);
    await screenshot(p,'01-start');
    await p.click('#help');await p.click('#close');
    await p.click('#demo');
    await p.waitForSelector('#report');
    assert.match(await p.innerText('#outcome'),/示例文件/);
    assert.equal(await p.locator('#rows details').count(),4);
    await screenshot(p,'02-report');
    await p.setInputFiles('#folderA',source);
    assert(await p.isHidden('#report'));
    const manifest=await download('#start');
    assert.equal(await download('#again'),manifest);
    const json=JSON.parse(manifest);
    assert.equal(json.files.length,6);
    for(const f of json.files){
      assert.equal(f.hash,createHash('sha256').update(await fs.readFile(path.join(source,f.path))).digest('hex'));
    }
    assert(!manifest.includes(dir));
    await p.setInputFiles('#folderB',copy);
    await p.click('#start');
    await p.waitForSelector('#report');
    assert.match(await p.innerText('#outcome'),/^4 /);
    for(const kind of ['moved','extra','changed','missing'])assert.equal(await p.locator('.'+kind).count(),1);
    await p.locator('details').first().click();
    await p.fill('#search','副本');
    assert.equal(await p.locator('#rows details').count(),1);
    const exported=await download('#csv');
    assert.equal(exported.trim().split('\r\n').length,8);
    assert(exported.includes("'=1+2.csv"));
    await p.click('#clear');
    await p.setInputFiles('#manifest',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
    await p.waitForFunction(()=>document.querySelector('#message').textContent.includes('无效'));
    await p.setInputFiles('#manifest',{name:'list.json',mimeType:'application/json',buffer:Buffer.from(manifest)});
    await p.waitForFunction(()=>document.querySelector('#nameA').textContent.includes('originals'));
    await p.setInputFiles('#folderB',copy);
    await p.click('#start');
    await p.waitForSelector('#report');
    const fromManifest=await download('#csv');
    const expected=exported.split('\r\n').map((line,i)=>line ? line+
      (i===0?',"source_basis","copy_basis"':',"manifest","folder"') : line).join('\r\n');
    assert.equal(fromManifest,expected);
    await p.click('#lang');
    await p.setViewportSize({width:375,height:770});
    assert.match(await p.innerText('#outcome'),/4 to review/);
    await screenshot(p,'03-mobile');
    for(const width of [320,375,768,1200]){
      await p.setViewportSize({width,height:800});
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
    }
    await p.click('#clear');
    const many = await place('batch',Object.fromEntries(Array.from({length:52},(_,i)=>['file'+i,String(i)])));
    await p.setInputFiles('#folderA',many);
    await p.setInputFiles('#folderB',copy);
    await p.evaluate(()=>{document.querySelector('#start').click();document.querySelector('#cancel').click()});
    assert(await p.isHidden('#report'));
    assert.match(await p.innerText('#message'),/Stopped/);
    await p.click('#start');
    await p.waitForSelector('#report');
    assert.equal(await p.locator('#rows details').count(),30);
    await p.click('#next');assert.equal(await p.locator('#rows details').count(),28);
    await p.click('#prev');await p.click('#clear');
    assert.equal(await p.locator('#rows details').count(),0);
    await p.setInputFiles('#folderA',source);
    await p.setInputFiles('#folderB',copy);
    await p.setInputFiles('#manifest',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from('[]')});
    await p.waitForSelector('#start:disabled');
    assert(!((await p.innerText('#nameA')).includes('originals')));
    await p.click('#clear');
    const transient=await place('transient',{'test.jpg':'content'});
    await p.setInputFiles('#folderA',transient);
    await p.setInputFiles('#folderB',transient);
    await p.click('#start');
    await p.waitForSelector('#report');
    assert.match(await p.innerText('#reportnote'),/independent and restorable/);
    await fs.unlink(path.join(transient,'test.jpg'));
    await p.click('#start');
    await p.waitForSelector('#rows .failed');
    assert(await p.isHidden('#save'));
    assert.match(await p.innerText('#outcome'),/1 to review/);
    assert.deepEqual(errors,[]);
    if (!offline) assert(requests.some(([p])=>p==='/worker.js'));
    console.log(process.env.CHROME_CHANNEL||'Chromium','passed actual folders, hashes, manifest, comparison, CSV, cancellation, pagination, responsive layout and static requests');
  } finally {
    if(browser)await browser.close();
    if(app && app.exitCode===null){app.kill();await once(app,'exit').catch(()=>{});}
    assert.equal(path.dirname(await fs.realpath(dir)),await fs.realpath(os.tmpdir()));
    assert(/^ptc-test-[A-Za-z0-9]+$/.test(path.basename(dir)));
    await fs.rm(dir,{recursive:true,force:true});
  }
}
audit().catch(e=>{console.error(e);process.exitCode=1});
