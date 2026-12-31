"""将历史清单复核页打成可在断网桌面浏览器打开的单文件。"""
# 仅需 Python 标准库，不拉取外部字体、代码或构建依赖。
import argparse
import base64
import json
from pathlib import Path

# 依据脚本位置定位仓库原有的只读文件读取器，避免依赖当前工作目录。
HERE = Path(__file__).resolve().parent
WEB = HERE.parent / 'web'


# 每个占位符恰好出现一次。模板结构变化时立即停止，避免产出残缺页面。
def insert(template, key, value):
    # 不允许重复注入脚本或漏掉内嵌资源。
    if template.count(key) != 1:
        raise ValueError(f'Expected one marker: {key}')
    return template.replace(key, value)


# 全部按 UTF-8 读取，并把不同系统的换行符统一为 LF。
def read(path):
    return path.read_text(encoding='utf-8')


# 沿用已发布版本的 SHA-256、目录与快照解析逻辑，不引入脚本服务器。
def build():
    # 把工作线程所需依赖按执行顺序打进同一个 Blob，离线打开时不再导入相邻文件。
    loader = "if (!self.Sha256) importScripts('digest.js');"
    worker = read(WEB / 'digest.js') + '\n' + insert(read(WEB / 'worker.js'), loader, '')
    worker_def = ('// 内嵌原版分片读取线程，使用时才构造临时地址。\n'
                  'const workerSource = ' + json.dumps(worker) + ';\n')
    # 脚本顺序须先提供基础解析器与比对函数，最后挂接页面操作。
    scripts = ["'use strict';", worker_def, read(WEB / 'compare.js')]
    # 按依赖顺序拼接本工具自己的四份脚本，入口文件最后运行。
    for name in ('audit.js', 'copy.js', 'inputs.js', 'view.js'):
        # 文件缺失时让构建失败，避免发布一个只能显示示例的页面。
        scripts.append(read(HERE / name))
    code = '\n'.join(scripts)
    css = read(HERE / 'style.css')
    # 拒绝可能截断内联标签的内容；所有相对路径必须预先内嵌。
    if '</script' in code.lower() or '</style' in css.lower():
        raise ValueError('Unexpected closing tag in an asset')
    icon = base64.b64encode((WEB / 'icon.svg').read_bytes()).decode('ascii')
    html = insert(read(HERE / 'page.html'), '__ICON__', 'data:image/svg+xml;base64,' + icon)
    html = insert(html, '/*__CSS__*/', css)
    return insert(html, '/*__SCRIPT__*/', code)


# 只输出独立的 baseline.html，防止操作失误覆盖已有的两目录核对页。
if __name__ == '__main__':
    # 路径由调用者显式指定，构建中不下载或上传内容。
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    target = parser.parse_args().output
    # 防止误写现有首页或将产物指向符号链接。
    if target.name != 'baseline.html' or target.is_symlink():
        parser.error('Use a local file named baseline.html')
    content = build().encode('utf-8')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
