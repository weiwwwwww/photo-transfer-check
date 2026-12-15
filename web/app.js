'use strict';
const el = id => document.getElementById(id);
let en = !navigator.language.startsWith('zh');
const tr = (zh, english) => en ? english : zh;
const labels = {
  all:['全部','All'], same:['一致','Match'], changed:['内容不同','Changed'],
  failed:['读取失败','Read failed'], missing:['副本缺少','Missing'], extra:['副本多出','Extra'],
  moved:['可能改名','Possible move'], diff:['差异及未核实','Review'],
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
  failed:['部分原片无法读取，请检查权限、文件变动和共享目录连接。','Some originals could not be read. Check permissions, file changes and the share connection.'],
  imported:['清单已载入。请选择副本，清单代表保存时的原片状态。','Manifest loaded. Choose the copy to compare against the saved state.'],
  saved:['原片清单已生成。请保存好清单文件，避免外传文件名。','Manifest generated. Keep it private as it contains file names.'],
};
const state = { A:null,B:null,demo:false };
let job=null, report=null, tab='all', page=0, notice='', importing=false;
const LIMIT=30;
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
      tr('已连接的 NAS 共享目录或移动硬盘','Mounted NAS share or external drive');
    el('name'+id).textContent=d?(d.imported?tr('清单 ','Manifest '):'')+escapeName(d.name)+
      ' / '+d.rows.length+tr(' 个文件',' files')+' / '+sizes(volume(d)):tip;
    el('side'+id).classList.toggle('selected',!!d);
    el('select'+id).textContent=d?tr('更换文件夹','Change folder'):tr('选择文件夹','Select folder');
    el('select'+id).disabled=busy;
  }
  el('message').textContent=notice?tr(...errors[notice]):'';
  el('clear').hidden=busy||!(state.A||state.B);
  el('again').hidden=busy||!!state.B||notice!=='saved';
  el('import').disabled=busy;
  el('demo').disabled=busy;
  el('lang').disabled=busy;
  el('work').hidden=el('cancel').hidden=!job;
  el('start').hidden=!!job;
  el('start').disabled=busy||!state.A||(!state.B&&state.A.imported);
  el('start').textContent=state.A&&!state.B&&!state.A.imported?tr('生成原片清单','Create manifest'):tr('开始核对','Verify files');
  el('tips').hidden=!!report;
  el('report').hidden=!report;
  if (!report) return;
  el('save').hidden=state.A.imported||state.A.rows.some(r=>!r.hash);
  const issueCount=report.results.length-report.counts.same;
  const intro=state.demo?tr('示例文件  /  ','Demo files  /  '):'';
  el('outcome').textContent=intro+(issueCount?
    tr(issueCount+' 项需要查看',issueCount+' to review'):tr('所选文件全部一致','All selected files match'));
  el('reportnote').textContent=tr('相同路径且内容一致的文件有 '+report.counts.same+' 个。展开条目可看路径、字节数和 SHA-256。',report.counts.same+' identical files at matching paths. Expand a row for sizes and SHA-256.')+
    (state.A.imported?tr(' 本次使用原片清单。',' Compared to the saved manifest.'):'')+
    (report.counts.failed?tr(' 存在读取失败，未推测改名。',' Read errors disabled move detection.'):'')+
    (!issueCount?tr(' 仅覆盖浏览器列出的文件。清理原件前，请另行确认两边位置独立且副本可恢复。',' Only browser-visible files are covered. Verify that the backup is independent and restorable before removing originals.'):'')+
    tr(' 目录有改动请重新选择。',' Reselect folders after changes.');
  const tabs=el('tabs');
  tabs.replaceChildren();
  for (const t of ['all','diff',...Inventory.order]) {
    const n=t==='all'?report.results.length:t==='diff'?issueCount:report.counts[t];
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
  const keep=report.results.filter(r=>
    (tab==='all'||(tab==='diff'?r.status!=='same':r.status===tab))&&
    (!search||r.path.toLowerCase().includes(search)||r.b?.path.toLowerCase().includes(search)));
  const from=page*LIMIT, to=Math.min(keep.length,from+LIMIT);
  const box=el('rows');
  box.replaceChildren();
  if (!keep.length)box.append(node('p',tr('没有匹配的文件。','No matching files.')));
  for (const r of keep.slice(from,to)) {
    const line=node('details',''), title=node('summary',''), name=node('strong',escapeName(r.path));
    if(r.status==='moved')name.append(node('small','→ '+escapeName(r.b.path)));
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
  page=0; tab='all'; notice=''; report=null; el('search').value='';
  el('rows').replaceChildren(); el('working').textContent='';
}
function clear() {
  clearReport();
  Object.assign(state,{A:null,B:null,demo:false});
}
function selected(id,d) {
  if(state.demo)clear();
  clearReport();
  state[id]=d;
  if(d.imported)notice='imported';
  render();
}
function invalidSelection(id,err) {
  if (state.demo) clear();
  clearReport();
  state[id]=null;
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
function saveManifest() {
  try {
    exportFile('photo-source.json',Inventory.snapshot(state.A),'application/json');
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
function start() {
  if (job || !state.A || (state.A.imported&&!state.B))return;
  clearReport();
  const queue=[...(state.A.imported?[]:state.A.rows),...(state.B?state.B.rows:[])];
  const total=queue.reduce((n,r)=>n+r.size,0);
  let i=0,done=0,last=0,worker;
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
    if (i===queue.length) {
      try {
        if(state.B) {
          report=Inventory.compare(state.A.rows,state.B.rows);
          tab=report.results.length===report.counts.same?'all':'diff';
        } else saveManifest();
        end(notice);
      }catch { end('invalid'); }
      return;
    }
    update(0,i===0);
    try {worker.postMessage({id:i,file:queue[i].file})} catch {end('worker')}
  }
  worker.onmessage=({data})=>{
    if(job?.worker!==worker||data.id!==i)return;
    if (data.bytes!==undefined){update(data.bytes);return;}
    if(data.hash)queue[i].hash=data.hash;
    done+=queue[i].size;
    i++;step();
  };
  worker.onerror=worker.onmessageerror=()=>{if(job?.worker===worker)end('worker')};
  step();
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
el('import').onclick=()=>el('manifest').click();
el('manifest').onchange=async e=>{
  const f=e.target.files[0];
  if(!f)return;
  importing=true;clearReport();render();
  try {
    if(f.size>Inventory.MAX_MANIFEST)throw Error('count');
    selected('A',Inventory.parse(await f.text()));
  } catch(err) {invalidSelection('A',err);}
  finally { importing=false; e.target.value=''; render(); }
};
el('lang').onclick=()=>{en=!en;language()};
el('clear').onclick=()=>{clear();render()};
el('help').onclick=()=>el('instructions').showModal();
el('close').onclick=()=>el('instructions').close();
el('start').onclick=start;
el('cancel').onclick=()=>end('stopped');
el('save').onclick=()=>{saveManifest();render()};
el('again').onclick=el('save').onclick;
el('csv').onclick=()=>exportFile('photo-check.csv',Inventory.csv(report.results),'text/csv;charset=utf-8');
el('prev').onclick=()=>{page--;showRows()};
el('next').onclick=()=>{page++;showRows()};
el('search').oninput=()=>{page=0;showRows()};
el('demo').onclick=()=>{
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
  start();
};
language();
