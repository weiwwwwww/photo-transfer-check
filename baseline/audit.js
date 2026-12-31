'use strict';

// 把原有的双目录核对扩展为「历史基准 + 两份现状」。输入必须先经过旧版清单解析器或完整扫描。
const BaselineAudit = (() => {
  // 缺失风险排在前面。空文件单列，不能用空摘要判断照片本身是否曾经存在。
  const order = ['neither', 'onlyA', 'onlyB', 'fewer', 'empty', 'relocated', 'same'];

  // 路径只用于解释位置。实际内容按字节数和标准摘要一起匹配，不根据扩展名配对。
  function identity(row) {
    // 没有完整读完的数据必须阻止整轮分析，以免把读取失败误算成缺失。
    if (!Number.isSafeInteger(row.size) || row.size < 0 || typeof row.hash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(row.hash)) {
      throw new Error('incomplete');
    }
    return row.size + ':' + row.hash;
  }

  // 单次遍历构造路径和内容索引，重复副本只累计次数和一个代表路径，不展开两两组合。
  function index(rows) {
    // 复用应用原有十万条上限，拒绝空输入或超限的快照。
    if (!Array.isArray(rows) || !rows.length || rows.length > 100000) {
      throw new Error('count');
    }
    const paths = new Map();
    const hashes = new Map();
    // 逐行建立两类索引。重复文件在内容索引里只占一个键。
    for (const row of rows) {
      // 防止重复路径掩盖读取错误。文件名按原字符和大小写处理。
      if (!row || !row.path || typeof row.path !== 'string' || paths.has(row.path)) {
        throw new Error('duplicate');
      }
      const key = identity(row);
      paths.set(row.path, key);
      // 空文件没有可据以定位的有效内容，不能把一个空文件匹配到所有空路径。
      if (!row.size) continue;
      const info = hashes.get(key);
      // 已出现的内容只更新数量与代表路径，新内容建立独立记录。
      if (info) {
        // 固定选择字典序第一条路径，避免浏览器返回顺序影响报告。
        info.count++;
        // 路径采用 JavaScript 的固定字符串顺序，不依赖当前语言。
        if (row.path < info.first) info.first = row.path;
      }
      // 每种内容只需维护计数和一个可供人工复核的候选位置。
      else {
        hashes.set(key, { count: 1, first: row.path });
      }
    }
    return { paths, hashes };
  }

  // 记录指定内容是否存在、在哪个位置，以及完整目录中的出现次数。
  function placement(idx, ref, key) {
    const exact = idx.paths.get(ref.path) === key;
    // 空文件只核对原路径，不宣称能跨目录识别它。
    const actual = ref.size ? idx.hashes.get(key) : undefined;
    return {
      count: ref.size ? (actual?.count || 0) : Number(exact),
      path: exact ? ref.path : (actual?.first || ''),
      exact, replaced: !exact && idx.paths.has(ref.path)
    };
  }

  // 使用互斥分类给每条历史路径一个结论。若副本数量变少，避免猜出具体消失的那一条。
  function classify(ref, expected, a, b) {
    // 空内容独立提示人工查看。
    if (!ref.size) return 'empty';
    // 先判断是否至少还有一份记录保留了原字节。
    if (!a.count && !b.count) return 'neither';
    // 已排除两份都没有，因此此处可以确定仅在 A 中找得到。
    if (!b.count) return 'onlyA';
    // B 有匹配、A 没有时，提示用户保留 B。
    if (!a.count) return 'onlyB';
    // 两边都能匹配时才区分重复条目减少和纯路径变化。
    if (a.count < expected || b.count < expected) return 'fewer';
    // 数量足够时再区分改名移动和原位置保留两种情况。
    if (!a.exact || !b.exact) return 'relocated';
    return 'same';
  }

  // 只从基准向后追查历史记录。备份中新增加的照片不会抵消缺项，也不会被判为错误。
  function compare(base, left, right) {
    const history = index(base);
    const a = index(left);
    const b = index(right);
    const buckets = Object.fromEntries(order.map(id => [id, []]));
    const lostKeys = new Set();
    // 以历史为准遍历，不能让两个副本新增的相同路径抵消旧内容的丢失。
    for (const ref of base) {
      // 逐条检查同内容的现存位置和总数，输出行数严格等于基准路径数量。
      const key = identity(ref);
      const expected = history.hashes.get(key)?.count || 1;
      const first = placement(a, ref, key);
      const second = placement(b, ref, key);
      const status = classify(ref, expected, first, second);
      // 同一内容曾有多条历史路径，计数时同时展示去重后的缺失内容数。
      if (status === 'neither') lostKeys.add(key);
      buckets[status].push({ path: ref.path, bytes: ref.size, status, expected, a: first, b: second });
    }
    // 检查两份现状是否完全相同；它们仍然可能同时缺少历史文件。
    let equal = a.paths.size === b.paths.size;
    // 条目数一致仍需逐个比较路径与内容标记。
    if (equal) {
      // 只要一条路径或字节指纹不同，就不再宣称两个输入完全相同。
      for (const [name, key] of a.paths) {
        // 找到一个差异即可结束一致性检查。
        if (b.paths.get(name) !== key) {
          equal = false;
          break;
        }
      }
    }
    // 分别统计每种状态，明确「路径数」和「不同内容数」的区别。
    const counts = Object.fromEntries(order.map(id => [id, buckets[id].length]));
    const rows = order.flatMap(id => buckets[id]);
    return { equal, counts, rows, lostContents: lostKeys.size };
  }

  // 提供固定的可复现样本。摘要对应五段简单文本，不包含真实照片、个人目录或可播放的影片。
  function demo() {
    // 历史清单有五个文件，两个现状都跳过了大小为四字节的 MOV 文件。
    const records = [
      ['IMG_0381.HEIC', 8, 'a52a165a297d54aa3a93149f7ba66f00b6a200b599da12ca9b8cfc8a8954bdbf'],
      ['IMG_0381.MOV', 4, '67905ad3cc2dd52b1f5f6a6d2814de0396618b29b4238b9af5207aeb69936e6d'],
      ['IMG_0420.JPG', 8, '9f7b12aebcf0a3b504fc2912261643af1e3238760b98c1c6018ac45b791284ab'],
      ['IMG_0420.XMP', 4, '165940940a02a187e4463ff467090930038c5af8fc26107bf301e714f599a1da'],
      ['IMG_0478.JPG', 6, '0829103205fbe7963996bfacbaeaab326bb8eded5bd97e9b677f7c05fbe44b5b']
    ];
    const rows = records.map(([name, size, hash]) => ({ path: 'DCIM/' + name, size, hash }));
    const now = rows.filter((_, i) => i !== 1);
    return [rows, now, now.map(item => ({ ...item }))];
  }

  // 报告默认不导出摘要。CSV 中的文件路径需要防止表格软件将它们当成公式。
  function csv(report) {
    // 对可能触发表格公式的路径加文本前缀，同时转义双引号和跨行内容。
    function cell(value) {
      const text = String(value);
      const prefix = /^(?:[\s\uFEFF]*[=+@\-＝＋－＠]|[\t\r\n])/.test(text) ? "'" : '';
      return '"' + prefix + text.replaceAll('"', '""') + '"';
    }
    const lines = ['status,baseline_path,bytes,baseline_count,a_count,b_count,a_example,b_example,a_path_changed_content,b_path_changed_content'];
    let bytes = 3 + lines[0].length + 2;
    const encoder = new TextEncoder();
    // 逐行计算编码后大小，避免一次拼接超过本地清单大小限制。
    for (const row of report.rows) {
      // 两边都在同一路径且同内容的记录无需进入问题清单。
      if (row.status === 'same') continue;
      const line = [row.status, row.path, row.bytes, row.expected, row.a.count, row.b.count,
        row.a.path, row.b.path, row.a.replaced, row.b.replaced].map(cell).join(',');
      bytes += encoder.encode(line).length + 2;
      // 超过 48 MiB 就停止导出，不生成漏行的文件。
      if (bytes > 48 * 1024 * 1024) throw new Error('tooLarge');
      lines.push(line);
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  // 同一套运算供页面和本机回归测试使用。
  return { compare, demo, order, csv };
})();

// 使用标准 CommonJS 环境时仅导出函数，不在 Node 中启动浏览器界面。
if (typeof module !== 'undefined') module.exports = BaselineAudit;
