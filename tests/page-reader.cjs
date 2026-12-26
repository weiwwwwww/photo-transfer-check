'use strict';
// STANDALONE=photo-check.html BROWSER=webkit node tests/page-reader.cjs
// Only synthetic files in a fresh directory are used.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pw = require(process.env.PW_CORE || 'playwright');
const channel = process.env.BROWSER || 'chrome';
const source = path.resolve(process.env.STANDALONE || 'photo-check.html');
const limit = 2 * 1024 * 1024;

async function fixture(dir) {
  const values = {
    'blank.txt':Buffer.alloc(0),
    'afternoon.mov':Buffer.alloc(2 * limit + 103, 77),
    'sample.jpg':Buffer.from('a short synthetic file')
  };
  const out = {};
  for (const name of ['original','copy']) {
    const folder = path.join(dir, name);
    await fs.mkdir(folder);
    for (const [file,bytes] of Object.entries(values)) {
      await fs.writeFile(path.join(folder, file), bytes);
    }
    out[name] = folder;
  }
  out.hashes = Object.fromEntries(Object.entries(values).map(([file,bytes]) =>
    [file,crypto.createHash('sha256').update(bytes).digest('hex')]));
  return out;
}

async function run(browser, files, forced) {
  const ctx = await browser.newContext({ locale:'en-US', acceptDownloads:true });
  const errors = [];
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, route => {errors.push('network');return route.abort();});
    await page.addInitScript(force => {
      const WorkerBase = Worker;
      window.audit = { requests:[], hashes:[], posted:0, active:0, peak:0 };
      window.Worker = class extends WorkerBase {
        constructor(url) {
          super(url);
          this.addEventListener('message', ({data}) => {
            if (data.request) {
              audit.requests.push([data.start,data.end]);
              audit.peak = Math.max(audit.peak, ++audit.active);
            }
            if (data.id >= 0 && data.hash) audit.hashes.push(data.hash);
          });
        }
        postMessage(data, transfer) {
          if (data.id === -1 && force) throw new DOMException('Unavailable','DataCloneError');
          if (data.part) {audit.active--;audit.posted++;}
          return super.postMessage(data, transfer || []);
        }
      };
    },forced);
    await page.goto(pathToFileURL(source).href);
    await page.setInputFiles('#folderA',files.original);
    await page.setInputFiles('#folderB',files.copy);
    await page.click('#start');
    await page.waitForSelector('#report');
    assert.equal(await page.locator('#rows .same').count(),3);
    const trace = await page.evaluate(() => audit);
    assert.deepEqual(trace.hashes.sort(), [...Object.values(files.hashes),...Object.values(files.hashes)].sort());
    if (forced || trace.requests.length) {
      assert.equal(trace.requests.length,10);
      assert(trace.requests.every(([start,end]) => end >= start && end - start <= limit));
      assert.equal(trace.peak,1);
      assert.equal(trace.posted,10);
      assert.equal(trace.active,0);
      assert.equal(trace.requests.filter(([a,b]) => b - a === 103).length,2);
    }
    if (forced) {
      // Hold a real read in flight, then finish it after its job has been cancelled.
      await page.evaluate(() => {
        const read = Blob.prototype.arrayBuffer;
        window.originalRead = read;
        Blob.prototype.arrayBuffer = async function() {
          await new Promise(r => {window.releaseRead = r;});
          return read.call(this);
        };
      });
      await page.click('#start');
      await page.waitForFunction(() => !!window.releaseRead);
      await page.click('#cancel');
      await page.evaluate(() => {
        Blob.prototype.arrayBuffer = originalRead;
        audit.active = 0;
        releaseRead();
      });
      await page.click('#start');
      await page.waitForSelector('#report');
      assert.equal(await page.locator('#rows .same').count(),3);
      assert.equal(await page.evaluate(() => audit.posted),20);
      // A short read on one source file must never count as a match.
      await page.evaluate(() => {
        Blob.prototype.arrayBuffer = async function() {
          if (this.size === 103 && !window.badRead) {
            window.badRead = true;
            return new ArrayBuffer(66);
          }
          return originalRead.call(this);
        };
      });
      await page.click('#start');
      await page.waitForSelector('#rows .failed');
      assert.equal(await page.locator('#rows .failed').count(),1);
      assert(await page.isHidden('#save'));
      await page.evaluate(() => {Blob.prototype.arrayBuffer=originalRead;});
      await page.click('#start');
      await page.waitForSelector('#report');
      assert.equal(await page.locator('#rows .same').count(),3);
      assert(await page.isVisible('#save'));
    }
    assert.deepEqual(errors,[]);
    console.log(channel,forced?'forced fallback':'native negotiation',trace.requests.length,'page reads, verified 6 file hashes');
  } finally {
    await ctx.close();
  }
}
(async () => {
  const tmp=await fs.realpath(os.tmpdir());
  const dir=await fs.mkdtemp(path.join(tmp,'ptc-page-'));
  let browser;
  try {
    const files=await fixture(dir);
    browser=channel==='webkit'?await pw.webkit.launch():await pw.chromium.launch({channel});
    await run(browser,files,false);
    await run(browser,files,true);
  } finally {
    if(browser)await browser.close();
    const actual=await fs.realpath(dir);
    assert.equal(path.dirname(actual),tmp);
    assert(/^ptc-page-[A-Za-z0-9]+$/.test(path.basename(actual)));
    await fs.rm(actual,{recursive:true,force:true});
  }
})().catch(e => {console.error(e);process.exitCode=1;});
