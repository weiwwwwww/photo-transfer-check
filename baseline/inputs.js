'use strict';

// 只处理用户用本页文件选择器提供的对象。文件内容逐块读取，计算结束后仅保留相对路径和指纹。
const LocalSources = (() => {
  // 在每次异步读取完成时检查取消信号，旧任务不可覆盖新选择。
  function active(signal) {
    // 取消是用户主动操作，界面不应把它作为文件损坏上报。
    if (signal.aborted) throw new Error('cancelled');
  }

  // 以严格 UTF-8 解码清单。拒绝过大或损坏的输入，避免错误替换符改变原始路径。
  async function manifest(file, signal) {
    // 先看文件长度，再分配读取清单所需的内存。
    if (file.size > Inventory.MAX_MANIFEST) throw new Error('tooLarge');
    active(signal);
    const data = await file.arrayBuffer();
    active(signal);
    // 部分读取不能进入清单解析。
    if (data.byteLength !== file.size) throw new Error('failed');
    let text;
    // JSON 可携带 UTF-8 文件头，但不允许无效字节序列。
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    }
    // 不向页面泄漏浏览器抛出的错误正文。
    catch {
      throw new Error('invalid');
    }
    return Inventory.parse(text);
  }

  // 复用原有 2 MiB 工作线程协议。同一时刻只存在一个活跃文件和一块待发送的文件内容。
  function folder(files, onProgress, signal) {
    // 先沿用原有目录校验，包括路径唯一性、文件数量和累计字节限制。
    active(signal);
    const selection = Inventory.directory(files);
    const rows = selection.rows;
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    let worker;
    // 工作线程初始化失败也要释放临时地址。
    try {
      worker = new Worker(url);
    }
    // 浏览器构造线程时已取得脚本引用，无需常驻临时地址。
    finally {
      URL.revokeObjectURL(url);
    }
    // 整个文件夹只创建一次线程。任何文件读取失败均不返回部分目录。
    return new Promise((resolve, reject) => {
      let i = 0;
      let ended = false;
      // 正常结束、错误和主动取消共用清理逻辑，保证只结算一次。
      function finish(reason) {
        // 忽略取消后到达的历史文件片段和重复错误。
        if (ended) return;
        ended = true;
        worker.terminate();
        signal.removeEventListener('abort', cancel);
        // 只有完成所有行时才交还目录，且行里已经没有原始 File 对象。
        if (reason) reject(new Error(reason));
        // 所有文件指纹都已生成后才返回完整目录。
        else resolve(selection);
      }

      // 取消后立即中止线程，不再等待下一个文件边界。
      function cancel() {
        finish('cancelled');
      }

      // 只在收到当前文件的完整指纹后进入下一条。
      function advance() {
        // 每个文件的原始顺序只在本轮有效，序号同时用于过滤迟到的消息。
        if (i === rows.length) return finish();
        onProgress(i + 1, rows.length);
        worker.postMessage({ id: i, readFromPage: true, size: rows[i].size });
      }

      // 处理请求的字节范围，避免跨线程传递整个目录或长时间保留文件引用。
      async function consume({ data }) {
        // 迟到或其他轮次的消息不得改变当前清单。
        if (ended || data.id !== i) return;
        // 线程内部发现的读取问题与浏览器本身的 IO 错误同等处理。
        if (data.error) return finish('failed');
        // 读取指定区间并将缓冲区所有权移交线程，保持内存占用稳定。
        if (data.request) {
          const { start, end } = data;
          const row = rows[i];
          // 检查边界、最大块大小及空文件请求。
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
              end < start || end > row.size || end - start > 2 * 1024 * 1024) {
            return finish('failed');
          }
          const buffer = await row.file.slice(start, end).arrayBuffer();
          // 异步读取期间可能已经按下取消。
          if (ended) return;
          // 文件在读取中途改变或只返回部分内容时直接停止。
          if (buffer.byteLength !== end - start) return finish('failed');
          worker.postMessage({ id: i, start, part: true, buffer }, [buffer]);
          return;
        }
        // 收到整份文件的指纹后丢弃原始文件句柄。中间进度消息不会推进文件序号。
        if (typeof data.hash === 'string') {
          // 指纹必须是原有 SHA-256 协议下的完整十六进制文本。
          if (!/^[a-f0-9]{64}$/.test(data.hash)) return finish('failed');
          const { path, size } = rows[i];
          rows[i] = { path, size, hash: data.hash };
          i++;
          advance();
        }
      }

      // 所有监听在发出首次读取之前注册，错误通过同一出口汇报。
      signal.addEventListener('abort', cancel, { once: true });
      worker.onerror = worker.onmessageerror = () => finish('failed');
      worker.onmessage = event => consume(event).catch(() => finish('failed'));
      // 发送首条线程消息失败时同样释放资源。
      try {
        advance();
      }
      // 线程不可用时，用户仍可改用已保存的清单。
      catch {
        finish('failed');
      }
    });
  }

  // 通过浏览器自身的下载选项保存文件，不覆盖、移动或删除任何输入。
  function download(filename, data, mime) {
    const address = URL.createObjectURL(new Blob([data], { type: mime }));
    const link = document.createElement('a');
    link.href = address;
    link.download = filename;
    // 临时挂载以兼容本地文件模式下的桌面浏览器。
    document.body.append(link);
    // 即使浏览器拒绝保存，也要释放为这次下载创建的临时资源。
    try {
      link.click();
    }
    // 浏览器取得下载数据后延迟 30 秒释放临时地址，避免打断保存对话框。
    finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(address), 30000);
    }
  }

  // 所有文件相关能力仅暴露给当前页面，不依赖服务器。
  return { folder, manifest, download };
})();
