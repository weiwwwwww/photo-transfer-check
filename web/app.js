'use strict';
const el = id => document.getElementById(id);
let en = !navigator.language.startsWith('zh');
const tr = (zh, english) => en ? english : zh;
const labels = {
  all:['全部','All'], same:['一致','Match'], changed:['内容不同','Changed'],
  failed:['读取失败','Read failed'], missing:['副本缺少','Missing'], extra:['副本多出','Extra'],
  moved:['可能改名','Possible move'], diff:['差异及未核实','Review'],
  absent:['没找到','Not found'],fewer:['副本较少','Fewer copies'],found:['找到内容','Found'],
  unknown:['未核实','Uncertain'],empty:['空文件','Empty file'],
};
const escapeName = s => s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,
  c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
const sizes = n => {
  const k = Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024)));
  return (n/1024**k).toFixed(k?1:0)+' '+['B','KiB','MiB','GiB','TiB'][k];
};
const volume = list => list.rows.reduce((n,r)=>n+r.size,0);
const node = (tag,text,cls='') => {
  const tagNode=document.createElement(tag);
  tagNode.textContent=text;
  tagNode.className=cls;
  return tagNode;
};
const errors = {
  invalid:['清单或目录无效。请检查文件名是否重复，或重新从原片生成清单。','Invalid folder or manifest. Check for repeated paths or make a fresh manifest.'],
  count:['目录为空或超过上限。每次最多核对每边 10 万个文件，清单不超过 48 MiB。','Empty folder or limit exceeded. Use up to 100,000 files per side and a manifest up to 48 MiB.'],
  worker:['文件读取组件未能启动，请刷新后用桌面版 Chrome 或 Edge 重试。','The file reader failed. Refresh and use desktop Chrome or Edge.'],
  stopped:['已停止。没有生成未完成的核对结果。','Stopped. No partial report was created.'],
  failed:['部分文件无法读取，请检查权限、文件变动和共享目录连接。','Some files could not be read. Check permissions, file changes and the share connection.'],
  imported:['清单已载入。另一边可以选文件夹，也可以导入另一份清单。','Manifest loaded. Select a folder or a second manifest on the other side.'],
  saved:['清单已生成。请保存在所选文件夹之外，避免外传文件名。','Manifest generated. Save it outside the selected folders and keep the names private.'],
};
const state = { A:null,B:null,demo:false };
let job=null, report=null, tab='all', page=0, notice='', importing=false;
let invalidSide=null, locations=null, anywhere=false;
const LIMIT=30;
function singleSide() {
  if(invalidSide||!!state.A===!!state.B)return null;
  const id=state.A?'A':'B';
  return state[id].imported?null:id;
}
const canSave=id=>!state[id].imported&&state[id].rows.every(r=>!!r.hash);
function language() {
  document.documentElement.lang=en?'en':'zh-CN';
  for (const d of document.querySelectorAll('[data-en]')) {
    if (!d.dataset.zh) d.dataset.zh=d.textContent;
    d.textContent=tr(d.dataset.zh,d.dataset.en);
  }
  document.title=tr('相册迁移核对','Photo Transfer Check');
  el('lang').textContent=tr('EN','中文');
  el('search').placeholder=tr('查找文件名或路径','Find a file or path');
  render();
}
function render() {
  const busy=!!job||importing;
  for (const id of ['A','B']) {
    const d=state[id];
    const tip=id==='A'?tr('相机卡、电脑或之前保存的清单','Camera card, computer or saved manifest'):
      tr('NAS 共享目录、移动硬盘或清单','NAS share, external drive or saved manifest');
    el('name'+id).textContent=d?(d.imported?tr('清单 ','Manifest '):'')+escapeName(d.name)+
      ' / '+d.rows.length+tr(' 个文件',' files')+' / '+sizes(volume(d)):tip;
    el('side'+id).classList.toggle('selected',!!d);
    el('select'+id).textContent=d?tr('更换文件夹','Change folder'):tr('选择文件夹','Select folder');
    el('select'+id).disabled=busy;
  }
  el('message').textContent=notice?tr(...errors[notice]):'';
  el('clear').hidden=busy||!(state.A||state.B);
  const side=singleSide(),pair=!!(state.A&&state.B);
  const bothSaved=!!(state.A?.imported&&state.B?.imported);
  el('again').hidden=busy||!side||notice!=='saved';
  el('import').disabled=el('importB').disabled=busy;
  el('demo').disabled=busy;
  el('lang').disabled=busy;
  el('work').hidden=el('cancel').hidden=!job;
  el('start').hidden=!!job;
  el('start').disabled=busy||(!side&&!pair);
  el('start').textContent=side==='A'?tr('生成原片清单','Create source manifest'):
    side==='B'?tr('生成副本清单','Create copy manifest'):
    bothSaved?tr('对比两份清单','Compare manifests'):tr('开始核对','Verify files');
  el('tips').hidden=!!report;
  el('report').hidden=!report;
  if (!report) return;
  el('save').hidden=!canSave('A');
  el('saveB').hidden=!canSave('B');
  const issueCount=report.results.length-report.counts.same;
  const current=anywhere?locations:report;
  el('paths').setAttribute('aria-pressed',String(!anywhere));
  el('content').setAttribute('aria-pressed',String(anywhere));
  el('csv').textContent=anywhere?tr('导出查找表','Export search CSV'):tr('导出核对表','Export CSV');
  el('matchnote').hidden=!anywhere;
  const intro=state.demo?tr('示例文件  /  ','Demo files  /  '):
    bothSaved?tr('两份历史清单  /  ','Two manifests  /  '):
    state.A.imported?tr('原片来自清单  /  ','Source manifest  /  '):
    state.B.imported?tr('副本来自清单  /  ','Copy manifest  /  '):'';
  const saved=state.A.imported||state.B.imported;
  el('outcome').textContent=intro+(issueCount?
    tr(issueCount+' 项需要查看',issueCount+' to review'):
    saved?tr('记录一致','Records match'):tr('所选文件全部一致','All selected files match'));
  el('reportnote').textContent=tr('相同路径且内容一致的文件有 '+report.counts.same+' 个。展开条目可看路径、字节数和 SHA-256。',report.counts.same+' identical files at matching paths. Expand a row for sizes and SHA-256.')+
    (bothSaved?tr(' 两边都没有重新读盘。请确认清单来自两个独立目录。',' Neither drive was read. Check that the manifests came from independent folders.'):
      state.A.imported?tr(' 原片只按清单记录核对。',' Originals were compared using the saved manifest.'):
      state.B.imported?tr(' 副本只按清单记录核对。',' The copy was compared using the saved manifest.'):'')+
    (report.counts.failed?tr(' 存在读取失败，未推测改名。',' Read errors disabled move detection.'):'')+
    (!issueCount?tr(' 仅覆盖浏览器列出的文件。清理原件前，请另行确认两边位置独立且副本可恢复。',' Only browser-visible files are covered. Verify that the backup is independent and restorable before removing originals.'):'')+
    (saved?tr(' 清单只代表生成时的状态，目录有改动请重新生成。',' A manifest records one point in time. Rebuild it after changes.'):
      tr(' 目录有改动请重新选择。',' Reselect folders after changes.'));
  if(anywhere){
    const c=current.counts;
    const observed=c.found+c.fewer;
    const warning=c.unknown?tr(c.unknown+' 条原片路径未核实',c.unknown+' source paths uncertain'):
      c.fewer?tr(c.fewer+' 条原片路径的副本较少','Fewer copies for '+c.fewer+' source paths'):
      tr('按内容找到 '+observed+' / '+current.results.length+' 项','Found '+observed+' of '+current.results.length+' by content');
    el('outcome').textContent=intro+warning;
    el('matchnote').textContent=tr('每条原片路径列出一个匹配位置，按大小和 SHA-256 查找，忽略文件名。跳过空文件。','Each source path shows one location with matching size and SHA-256. Names can differ. Empty files are skipped.')+
      (c.fewer?tr(' 副本较少表示找到了相同内容，但存放它的路径更少。',' Fewer copies means those bytes occur at fewer paths in the backup.'):'');
    el('reportnote').textContent=(saved?tr('清单只代表保存时的状态。','Saved manifests represent the time of the scan. '):'')+
      (current.unreadable?tr('副本有 '+current.unreadable+' 项无法读取。数量不足时标记未核实。',current.unreadable+' unreadable copy files. Shortfalls remain uncertain. '):'')+
      tr('按内容找到不能证明目录结构完整或备份可恢复。','Check paths and restore a sample before relying on a backup.');
  }
  const tabs=el('tabs');
  tabs.replaceChildren();
  const options=anywhere?['all',...Inventory.locationOrder]:['all','diff',...Inventory.order];
  for (const t of options) {
    const n=t==='all'?current.results.length:t==='diff'?issueCount:current.counts[t];
    if (!n) continue;
    const btn=node('button',tr(...labels[t])+' '+n);
    btn.dataset.key=t;
    btn.setAttribute('aria-pressed',String(tab===t));
    btn.onclick=()=>{tab=t;page=0;render();el('tabs').querySelector('[aria-pressed=true]').focus()};
    tabs.append(btn);
  }
  showRows();
}
function showRows() {
  if(!report)return;
  const search=el('search').value.toLowerCase();
  const keep=(anywhere?locations:report).results.filter(r=>
    (tab==='all'||(tab==='diff'?r.status!=='same':r.status===tab))&&
    (!search||r.path.toLowerCase().includes(search)||r.b?.path.toLowerCase().includes(search)));
  const from=page*LIMIT, to=Math.min(keep.length,from+LIMIT);
  const box=el('rows');
  box.replaceChildren();
  if (!keep.length)box.append(node('p',tr('没有匹配的文件。','No matching files.')));
  for (const r of keep.slice(from,to)) {
    const line=node('details',''), title=node('summary',''), name=node('strong',escapeName(r.path));
    if(r.status==='moved'||(anywhere&&r.b&&r.b.path!==r.path))name.append(node('small','→ '+escapeName(r.b.path)));
    if(anywhere&&r.sourceCount!==null&&(r.sourceCount>1||r.copyCount>1||r.status==='unknown')){
      name.append(node('small',tr('已读到同内容路径　原片 '+r.sourceCount+'　副本 '+r.copyCount,
        'Observed paths with these bytes · source '+r.sourceCount+' · copy '+r.copyCount)));
    }
    if(r.siblings)name.append(node('small',tr('原片中同名的其他格式 ','Other source extensions ')+r.siblings));
    title.append(node('span',tr(...labels[r.status]),'status '+r.status),name,
      node('span',r.a&&r.b&&r.a.size!==r.b.size?sizes(r.a.size)+' → '+sizes(r.b.size):sizes((r.a||r.b).size),'size'));
    const detail=node('div','','details');
    for(const [label,f] of [[tr('原片','Source'),r.a],[tr('副本','Copy'),r.b]]) {
      if (f)detail.append(node('code',label+' / '+escapeName(f.path)+' / '+f.size+' B / '+(f.hash||tr('未读完','Incomplete'))));
    }
    line.append(title,detail);
    box.append(line);
  }
  el('page').textContent=keep.length?(from+1)+'–'+to+' / '+keep.length:'0';
  el('prev').disabled=page===0;
  el('next').disabled=to>=keep.length;
}
function clearReport() {
  anywhere=false;locations=null;
  page=0; tab='all'; notice=''; report=null; el('search').value='';
  el('rows').replaceChildren(); el('working').textContent='';
}
function clear() {
  clearReport();
  invalidSide=null;
  Object.assign(state,{A:null,B:null,demo:false});
}
function selected(id,d) {
  if(state.demo)clear();
  clearReport();
  state[id]=d;
  if(invalidSide===id)invalidSide=null;
  if(invalidSide)notice='invalid';
  else if(d.imported&&!state[id==='A'?'B':'A'])notice='imported';
  render();
}
function invalidSelection(id,err) {
  if (state.demo) clear();
  clearReport();
  state[id]=null;
  invalidSide=id;
  notice=err.message==='count'?'count':'invalid';
  render();
}
function exportFile(name,data,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const a=node('a','');
  a.href=url;
  a.download=name;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function saveManifest(id) {
  try {
    exportFile(id==='B'?'photo-copy.json':'photo-source.json',Inventory.snapshot(state[id]),'application/json');
    notice='saved';
  } catch(e) { notice=errors[e.message]?e.message:'invalid'; }
}
function end(reason='') {
  if (job) job.worker.terminate();
  job=null;
  el('working').textContent='';
  notice=reason;
  render();
}
function start(findContent=false) {
  const side=singleSide();
  if (job || importing || (!side&&(!state.A||!state.B)))return;
  clearReport();
  const queue=[state.A,state.B].filter(x=>x&&!x.imported).flatMap(x=>x.rows);
  function finish() {
    try {
      if(side)saveManifest(side);
      else {
        report=Inventory.compare(state.A.rows,state.B.rows);
        tab=report.results.length===report.counts.same?'all':'diff';
      }
      end(notice);
      if(report) {
        if(findContent===true)viewByContent(true);
        const result=el('report');
        if(result.getBoundingClientRect().top>innerHeight*.50)result.scrollIntoView({block:'start'});
        if(state.demo)el(anywhere?'content':'paths').focus({preventScroll:true});
      }
    }catch { end('invalid'); }
  }
  if(!queue.length){finish();return;}
  const total=queue.reduce((n,r)=>n+r.size,0);
  let i=0,done=0,last=0,worker;
  let pageReads=false;
  for (const r of queue)delete r.hash;
  try { worker = new Worker('worker.js'); } catch { end('worker');return; }
  job={worker};
  render();
  function update(offset,force=false) {
    const now=performance.now();
    if(!force&&now-last<100)return;
    last=now;
    const fraction=total?(done+offset)/total:i/queue.length;
    el('progress').value=fraction;
    el('percent').textContent=Math.floor(100*fraction)+'%';
    el('position').textContent=tr('正在读取 ','Reading ')+(i+1)+' / '+queue.length;
    el('working').textContent=escapeName(queue[i].path);
  }
  function step() {
    if (i===queue.length) {finish();return;}
    update(0,i===0);
    try {
      const row=queue[i];
      worker.postMessage(pageReads?{id:i,readFromPage:true,size:row.size}:{id:i,file:row.file});
    } catch { end('worker'); }
  }
  async function sendPart({id,start,end:limit}) {
    const row=queue[id];
    if(!pageReads||!Number.isSafeInteger(start)||!Number.isSafeInteger(limit)||
       start<0||limit<start||limit>row.size||limit-start>2*1024*1024){end('worker');return;}
    let buffer;
    try {
      buffer=await row.file.slice(start,limit).arrayBuffer();
      if(buffer.byteLength!==limit-start)buffer=null;
    } catch { buffer=null; }
    if(job?.worker!==worker||id!==i)return;
    try {
      worker.postMessage({id,start,part:true,buffer},buffer?[buffer]:[]);
    } catch { end('worker'); }
  }
  worker.onmessage=({data})=>{
    if(job?.worker!==worker)return;
    if(data.id===-1){
      pageReads=!data.hash;
      step();return;
    }
    if(data.id!==i)return;
    if(data.request){sendPart(data);return;}
    if (data.bytes!==undefined){update(data.bytes);return;}
    if(data.hash)queue[i].hash=data.hash;
    done+=queue[i].size;
    i++;step();
  };
  worker.onerror=worker.onmessageerror=()=>{if(job?.worker===worker)end('worker')};
  // Some engines accept a cloned File but cannot read its bytes in a worker.
  // Check one in-memory byte before touching either directory. Real read errors
  // still fail that file, without silently reading it again.
  try { worker.postMessage({id:-1,file:new File(['x'],'probe')}); }
  catch { pageReads=true;step(); }
}
for (const id of ['A','B']) {
  const file=el('folder'+id);
  el('select'+id).onclick=()=>file.click();
  file.onchange=()=>{
    try { selected(id,Inventory.directory(file.files)); }
    catch(e) {invalidSelection(id,e);}
    finally { file.value=''; }
  };
}
for(const id of ['A','B']) {
  const suffix=id==='A'?'':'B';
  const input=el('manifest'+suffix);
  el('import'+suffix).onclick=()=>input.click();
  input.onchange=async e=>{
    const f=e.target.files[0];
    if(!f||importing||job)return;
    importing=true;clearReport();render();
    try {
      if(f.size>Inventory.MAX_MANIFEST)throw Error('count');
      selected(id,Inventory.parse(await f.text()));
    } catch(err) {invalidSelection(id,err);}
    finally { importing=false; e.target.value=''; render(); }
  };
}
el('lang').onclick=()=>{en=!en;language()};
el('clear').onclick=()=>{clear();render()};
el('help').onclick=()=>el('instructions').showModal();
el('close').onclick=()=>el('instructions').close();
el('start').onclick=()=>start();
el('cancel').onclick=()=>end('stopped');
el('save').onclick=()=>{saveManifest('A');render()};
el('saveB').onclick=()=>{saveManifest('B');render()};
el('again').onclick=()=>{const side=singleSide();if(side)saveManifest(side);render()};
function viewByContent(enabled) {
  if(!report||enabled===anywhere)return;
  if(enabled&&!locations)locations=Inventory.locate(state.A.rows,state.B.rows);
  anywhere=enabled;
  tab=enabled||report.results.length===report.counts.same?'all':'diff';
  page=0;el('search').value='';
  render();
}
el('paths').onclick=()=>viewByContent(false);
el('content').onclick=()=>viewByContent(true);
el('csv').onclick=()=>{
  const basis=state.A.imported||state.B.imported?[state.A,state.B].map(d=>d.imported?'manifest':'folder'):null;
  const results=anywhere?locations.results:report.results;
  exportFile(anywhere?'photo-content.csv':basis?'photo-check-records.csv':'photo-check.csv',
    Inventory.csv(results,basis,anywhere),'text/csv;charset=utf-8');
};
el('prev').onclick=()=>{page--;showRows()};
el('next').onclick=()=>{page++;showRows()};
el('search').oninput=()=>{page=0;showRows()};
function openDemo(content=false) {
  clear();
  state.demo=true;
  const make=(path,data)=>{
    const file = new File([data],path.split('/').pop());
    return {path,file,size:file.size};
  };
  const shared=()=>[make('2026/IMG_0381.HEIC','sample-a'),make('2026/IMG_0420.JPG','sample-b')];
  state.A={name:tr('相机卡示例','Camera demo'),rows:[...shared(),make('2026/IMG_0381.MOV','clip'),
    make('2026/IMG_0420.XMP','1012'),make('2026/IMG_0478.JPG','sunset')]};
  state.B={name:tr('共享目录示例','NAS demo'),rows:[...shared(),make('2026/IMG_0420.XMP','1013'),
    make('2026/Sunset.JPG','sunset'),make('2026/NOTES.txt','note')]};
  start(content);
}
el('demo').onclick=()=>openDemo();
language();
if(location.hash==='#sample'||location.hash==='#content')openDemo(location.hash==='#content');
