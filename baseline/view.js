'use strict';

// UI 状态只留在当前标签页内存。首次展示模拟数据，不自动要求用户打开文件。
(() => {
  const el = id => document.getElementById(id);
  const labels = ['history', 'a', 'b'];
  const pageSize = 20;
  const sources = [null, null, null];
  let english = location.hash === '#en' || (location.hash !== '#zh' && !navigator.language.toLowerCase().startsWith('zh'));
  let sample = true;
  let task = null;
  let report = BaselineAudit.compare(...BaselineAudit.demo());
  let entries = [];
  let filter = 'check';
  let page = 0;
  let message = '';

  // 翻译使用固定键，参数只替换文本中的占位符，不将用户文件名插入 HTML。
  function tr(key, values = {}) {
    return words[key][Number(english)].replace(/\{(\w+)\}/g, (_, k) => String(values[k]));
  }

  // 统一用 textContent 写入文本，隔离可能带有尖括号、引号或特定方向的文件名。
  function make(tag, className, value = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    return node;
  }

  // 提供真正的可聚焦按钮，每个动作由用户单独触发。
  function control(key, fn, className = '') {
    const node = make('button', className, tr(key));
    node.type = 'button';
    node.addEventListener('click', fn);
    return node;
  }

  // 只传达可恢复的错误类型。取消时不会展示旧报错。
  function problem(key = '') {
    message = key;
    el('error').hidden = !key;
    // 非预期内部错误统一提醒重读，不展示原始异常文本。
    if (key) {
      const code = key === 'count' ? 'countError' : key;
      el('error').textContent = tr(['countError', 'tooLarge', 'invalid', 'noFolder'].includes(code) ? code : 'failed');
    }
    // 清空提示文字，避免读屏软件仍读出上一项问题。
    else {
      el('error').textContent = '';
    }
  }

  // 当任一来源发生变化时，必须释放上一轮匹配的路径与报告。
  function invalidate() {
    report = null;
    entries = [];
    page = 0;
    filter = 'check';
    el('report').hidden = true;
    el('list').replaceChildren();
    el('filters').replaceChildren();
    el('note').textContent = '';
    el('headline').textContent = '';
    el('explain').textContent = '';
    el('tag').textContent = '';
    problem();
  }

  // 实时反映“未就绪、读取中、已完成”状态。取消只撤销正在读取的输入。
  function renderProgress() {
    const n = sources.filter(Boolean).length;
    el('compare').disabled = Boolean(task) || n !== 3;
    el('example').disabled = Boolean(task);
    el('reset').textContent = tr(task ? 'stop' : 'reset');
    // 读取中避免交叉覆盖，保留显式取消动作。
    if (task) {
      el('progress').textContent = task.kind === 'json' ? tr('reading') : tr('scanning', task);
    }
    // 只有三个来源全部就绪时才激活核对按钮。
    else {
      el('progress').textContent = tr('done', { n });
    }
  }

  // 重新选择来源之前即撤回旧报告。失败时不回落旧数据，防止误以为新数据已通过。
  async function readSource(i, kind, files) {
    // 用户在系统对话框选择取消时维持已选的结果。
    if (task || sample || !files.length) return;
    invalidate();
    sources[i] = null;
    const pending = { kind, abort: new AbortController(), i: 1, n: files.length };
    task = pending;
    renderInputs();
    // 分别检查 JSON 或真实目录，两类输入均产出相同的数据结构。
    try {
      const signal = pending.abort.signal;
      let source;
      // 只允许整份本工具的清单，或完整读取所有目录项。
      if (kind === 'json') {
        source = await LocalSources.manifest(files[0], signal);
      }
      // 大文件夹不必每次更新 DOM，首尾和每 25 项同步一次即可。
      else {
        source = await LocalSources.folder(files, (count, total) => {
          // 只更新当前任务的进度。
          if (pending === task && (count === 1 || count === total || count % 25 === 0)) {
            pending.i = count;
            renderProgress();
          }
        }, signal);
      }
      // 异步读取完成后再次确认这项工作没有被取消或替换。
      if (pending === task) sources[i] = source;
    }
    // 用户取消不应变成红色报错，其他失败保留空槽位供重选。
    catch (error) {
      // 仅当前读取失败时展示提示，撤销或换盘后忽略上一项的消息。
      if (pending === task && error.message !== 'cancelled') problem(error.message);
    }
    // 迟到的回调不能解除另一轮读取设置的按钮锁。
    finally {
      // 当前读取结束时恢复选择按钮，并用已经成功的来源重绘选择区。
      if (pending === task) {
        task = null;
        renderInputs();
      }
    }
  }

  // 每行独立处理本机文件和文件夹。使用动态输入，重复选择同一路径也会重新读取。
  function picker(i, kind) {
    const input = document.createElement('input');
    input.type = 'file';
    input.hidden = true;
    input.id = kind + i;
    // 浏览器不支持目录选取时仍可导入已生成的清单。
    if (kind === 'dir') {
      input.setAttribute('webkitdirectory', '');
      input.multiple = true;
    }
    // 文件扩展名仅作筛选，实际仍由解析器逐项校验。
    else {
      input.accept = '.json,application/json';
    }
    input.addEventListener('change', () => readSource(i, kind, input.files));
    const choose = control(kind === 'dir' ? 'pick' : 'import', () => {
      // 未实现目录 API 的浏览器不能把单个文件当成整个目录。
      if (kind === 'dir' && !('webkitdirectory' in input)) return problem('noFolder');
      input.click();
    });
    choose.disabled = Boolean(task);
    choose.setAttribute('aria-label', tr(labels[i]) + ' / ' + choose.textContent);
    return [input, choose];
  }

  // 导出与原版互通的 v1 文件，名称刻意不包含用户的文件夹名。
  function save(i) {
    // 切换来源或开始另一任务后不再接受旧按钮事件。
    if (!sources[i] || sample || task) return;
    problem();
    // 导出前重新校验名称、指纹和体积，保证旧版也能成功读回。
    try {
      const data = Inventory.snapshot(sources[i]);
      LocalSources.download(['photo-reference.json', 'photo-a.json', 'photo-b.json'][i], data, 'application/json');
    }
    // 快照导出依照旧版的 48 MiB 上限，太大时不分割或截断。
    catch (error) {
      problem(error.message === 'count' ? 'tooLarge' : error.message);
    }
  }

  // 按基准、A、B 顺序渲染选择区。每一行包含来源、类型、文件数和独立保存动作。
  function renderInputs() {
    el('inputs').replaceChildren();
    // 依次绘制历史、A、B 三个来源，分别保留自己的按钮和名称。
    for (const [i, key] of labels.entries()) {
      // 当前行没有读取前展示就地引导，读取后只显示经过校验的名称和条数。
      const data = sources[i];
      const row = make('section', 'source');
      const box = make('div', '');
      const text = data ? tr(data.imported ? 'fromList' : 'fromFolder') + ' · ' + data.name + ' · ' + data.rows.length + tr(data.rows.length === 1 ? 'oneFile' : 'fileCount')
        : tr(i ? 'needCopy' : 'needBase');
      box.append(make('h3', '', tr(key)), make('p', '', text));
      const actions = make('div', 'actions');
      actions.append(...picker(i, 'dir'), ...picker(i, 'json'));
      // 用户可单独生成任一来源的快照，用于换盘后继续复核。
      if (data) {
        const saveButton = control('save', () => save(i), 'link');
        saveButton.id = 'save' + i;
        saveButton.disabled = Boolean(task);
        saveButton.setAttribute('aria-label', tr(key) + ' / ' + tr('save'));
        actions.append(saveButton);
      }
      row.append(make('div', 'letter', ['01', 'A', 'B'][i]), box, actions);
      el('inputs').append(row);
    }
    renderProgress();
  }

  // 示例图直接读取模拟记录的路径，在两个输入缺失的格子处标虚线。
  function diagram() {
    const data = BaselineAudit.demo();
    el('diagram-lists').replaceChildren();
    // 分别绘制旧清单和两份模拟备份的卡片。
    for (const [i, key] of ['old', 'a', 'b'].entries()) {
      // 图中不使用真实文件，路径标签也始终为示例里的固定名称。
      const tile = make('div', 'tile');
      const header = make('div', 'tile-head');
      header.append(make('span', '', tr(key)), make('b', '', data[i].length));
      tile.append(header);
      // 按历史记录顺序对齐卡片中的条目，以便直观看出遗漏。
      for (const row of data[0]) {
        // 与旧清单相同的行在同一位置对齐，方便看出两处同时缺失。
        const exists = data[i].some(item => item.path === row.path);
        tile.append(make('span', exists ? 'strip' : 'strip miss'));
      }
      el('diagram-lists').append(tile);
    }
  }

  // 每一列都明确说明“未匹配”“原位”或“其他位置”，并列出可供用户核实的代表性路径。
  function describe(row, side) {
    const info = row[side];
    const box = make('div', '');
    box.append(make('span', 'mobile-label', tr(side)));
    const label = row.bytes ? (info.exact ? 'inPlace' : info.count ? 'moved' : 'missing')
      : (info.exact ? 'emptyYes' : 'emptyNo');
    box.append(make('b', info.count ? 'badge' : 'badge warn', tr(label)));
    // 同路径字节不同需要特别提示，即使原内容在另一个文件名下找得到。
    if (info.replaced) box.append(make('span', 'small', tr('replaced')));
    // 折叠与历史路径重复的文字，把非原位位置留给人工复核。
    if (info.path && !info.exact) box.append(make('bdi', 'path', info.path));
    // 只有副本数有实际解释价值时才显示计数。
    if (row.bytes && (row.expected > 1 || info.count > 1)) {
      box.append(make('span', 'small', tr('count', { n: info.count })));
    }
    return box;
  }

  // 只为当前可见的一页创建节点，即使选择十万条记录也不展开滚动长表。
  function renderList() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, entries.length);
    const head = make('div', 'table-head');
    // 桌面展示表头，手机改为在两份备份各自的内容前显示标签。
    for (const key of ['location', 'a', 'b']) head.append(make('span', '', tr(key)));
    el('list').replaceChildren(head);
    // 只显示当前页的记录，避免大目录创建过多元素。
    for (const row of entries.slice(start, end)) {
      // 历史文件名永远作为文本，禁止从导入内容构造脚本、链接和标记。
      const entry = make('article', 'entry');
      const left = make('div', '');
      const urgent = ['neither', 'onlyA', 'onlyB', 'fewer'].includes(row.status);
      left.append(make('span', urgent ? 'badge warn' : 'badge', tr(row.status)), make('bdi', 'path', row.path));
      // 只有历史上有多份相同内容时才补充原始数量。
      if (row.expected > 1) left.append(make('span', 'small', tr('count', { n: row.expected })));
      entry.append(left, describe(row, 'a'), describe(row, 'b'));
      el('list').append(entry);
    }
    el('pager').hidden = entries.length <= pageSize;
    el('range').textContent = (start + 1) + '–' + end + ' / ' + entries.length;
    el('prev').disabled = page === 0;
    el('next').disabled = end >= entries.length;
  }

  // “待核对”聚合多种不同情况；没有问题时直接显示原位匹配项。
  function chooseFilter(key) {
    filter = key;
    page = 0;
    // 复用全量数据，导出不会因分页或过滤漏掉其他差异。
    entries = key === 'all' ? report.rows : report.rows.filter(row =>
      key === 'check' ? row.status !== 'same' : row.status === key);
    // 同步所有筛选按钮的可访问性状态，保证只有当前类别被选中。
    for (const button of el('filters').children) {
      // 采用标准按下状态向读屏软件说明当前选择。
      button.setAttribute('aria-pressed', String(button.dataset.filter === key));
    }
    renderList();
  }

  // 只给实际存在的状态生成按钮。单种差异不重复显示“待核对”。
  function renderFilters() {
    const issues = report.rows.length - report.counts.same;
    const keys = BaselineAudit.order.filter(key => report.counts[key]);
    const multiple = keys.filter(key => key !== 'same').length > 1;
    const counts = { ...report.counts, check: issues, all: report.rows.length };
    // 同时有多类差异和正常项时提供一个汇总视图。
    if (multiple && report.counts.same) keys.unshift('check');
    // 多种不同分类才需要“全部”按钮，避免重复的入口。
    if (keys.length > 1) keys.push('all');
    el('filters').replaceChildren();
    el('filters').setAttribute('aria-label', tr('filters'));
    // 仅为有结果的分类建立按钮和计数标签。
    for (const key of keys) {
      // 每个筛选按钮均包含条数和键盘支持。
      const button = control(key, () => chooseFilter(key));
      button.textContent += ' · ' + counts[key];
      button.dataset.filter = key;
      el('filters').append(button);
    }
    chooseFilter(keys.includes(filter) ? filter : (multiple && !report.counts.same ? 'all' : keys[0]));
  }

  // 总结使用两种计数。完全没有匹配的内容按内容去重，其他提醒按历史路径展示。
  function renderReport() {
    // 未成功核对时永远不保留上一次的报告。
    if (!report) return;
    const n = report.rows.length;
    const issues = n - report.counts.same;
    el('report').hidden = false;
    el('notice').classList.toggle('warn', issues > 0);
    el('tag').textContent = tr(sample ? 'demo' : 'live') + ' · ' + tr(n === 1 ? 'onePath' : 'total', { n });
    // 示例中只给出这次演示能证明的事实。真实数据的建议按检测结果选择。
    if (sample) {
      el('headline').textContent = tr('headlineDemo');
      el('explain').textContent = tr('demoAdvice');
    }
    // 比对依据始终是历史内容，未匹配并不代表文件永久丢失。
    else {
      el('headline').textContent = report.lostContents ? tr(report.lostContents === 1 ? 'lostOne' : 'lost', { n: report.lostContents })
        : issues ? tr(issues === 1 ? 'reviewOne' : 'review', { n: issues }) : tr('clean');
      el('explain').textContent = tr(report.equal ? 'equal' : 'differs') + (issues ? ' ' + tr('decide') : '');
    }
    el('note').textContent = tr(sample ? 'sampleNote' : 'note');
    el('csv').hidden = sample || !issues;
    renderFilters();
  }

  // 语言、模式或来源改变时才重绘对应区块。切回示例后页面里不残留用户文件名。
  function paint() {
    document.documentElement.lang = english ? 'en' : 'zh-CN';
    document.title = tr('section') + ' · ' + tr('brand');
    el('lang').textContent = english ? '中文' : 'English';
    // 允许静态节点集中换语言，不使用动态 HTML。
    for (const node of document.querySelectorAll('[data-i]')) node.textContent = tr(node.dataset.i);
    el('desk').hidden = sample;
    el('intro').hidden = !sample;
    // 用户输入与示例共用布局，但两者不共用数据。
    if (sample) {
      el('inputs').replaceChildren();
      diagram();
    }
    // 正常操作只画出三行当前来源，无需重新选择文件。
    else {
      renderInputs();
    }
    problem(message);
    renderReport();
  }

  // 显式切换模式时彻底释放当前数据。只在用户选择示例时重建模拟清单。
  function mode(toExample) {
    // 读取中不接受不明确的模式切换，用户可显式取消。
    if (task) return;
    sample = toExample;
    invalidate();
    sources.fill(null);
    // 真实工作区和示例间不允许混用清单。
    if (sample) report = BaselineAudit.compare(...BaselineAudit.demo());
    paint();
    el(sample ? 'begin' : 'deskTitle').focus();
  }

  // 语言切换不接触选中的原文件，保留用户选择和计算结果。
  el('lang').addEventListener('click', () => {
    english = !english;
    paint();
  });
  // 用户主动要求帮助时展开就地说明，不跳出离线页面。
  el('how').addEventListener('click', () => {
    el('help').open = true;
    el('help').querySelector('summary').focus();
    el('help').scrollIntoView({ block: 'nearest' });
  });
  // 进入实际核对或明确清空后切回模拟样本。
  el('begin').addEventListener('click', () => mode(false));
  el('example').addEventListener('click', () => mode(true));
  // 读取时按钮仅取消本项，空闲时才清除所有来源。
  el('reset').addEventListener('click', () => {
    // 停止线程并使仍在等待系统文件读取的旧任务失效。
    if (task) {
      const pending = task;
      task = null;
      pending.abort.abort();
      renderInputs();
      return;
    }
    mode(false);
  });
  // 缺少任一项就不出具报告。用户主动点核对后执行三份清单的内容匹配。
  el('compare').addEventListener('click', () => {
    // 同时检查状态和控件，避免快速双击产生旧结果。
    if (task || sample || !sources.every(Boolean)) return;
    invalidate();
    // 仅在完整比对及报告绘制都成功时才把焦点移至结果。
    try {
      report = BaselineAudit.compare(...sources.map(s => s.rows));
      renderReport();
      el('headline').focus();
    }
    // 数据或内存异常时撤回潜在的不完整报告。
    catch (error) {
      invalidate();
      problem(error.message);
    }
  });
  // 分页按钮保留原有筛选，仅在可用范围内移动。
  el('prev').addEventListener('click', () => {
    // 首页和已清空场景不再向前。
    if (!report || page <= 0) return;
    page--;
    renderList();
    el('filters').scrollIntoView({ block: 'start' });
  });
  // 每页只绘制当前的二十条历史记录。
  el('next').addEventListener('click', () => {
    // 末页或报告无效时不继续。
    if (!report || (page + 1) * pageSize >= entries.length) return;
    page++;
    renderList();
    el('filters').scrollIntoView({ block: 'start' });
  });
  // 下载只发生在用户明确点击时，不把演示记录或清单原始摘要混入 CSV。
  el('csv').addEventListener('click', () => {
    // 禁止导出空报告、示例和旧报告。
    if (sample || task || !report || report.rows.length === report.counts.same) return;
    problem();
    // 生成全部差异后再发起本机下载，报告过大时不导出截断文件。
    try {
      LocalSources.download('photo-backup-review.csv', BaselineAudit.csv(report), 'text/csv;charset=utf-8');
    }
    // 体积过大或本地下载失败时保留可供查看的原报告。
    catch (error) {
      problem(error.message);
    }
  });

  // 首屏只运行已内嵌的五个文件示例，不打开选择框、不读磁盘、不发请求。
  paint();
})();
