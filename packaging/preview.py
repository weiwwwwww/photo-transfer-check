"""Create an offline HTML app from the same assets as the NAS package."""
import argparse
import base64
import json
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / 'web'


def read(name):
    return (WEB / name).read_text(encoding='utf-8')


def replace(text, key, value, count=1):
    if text.count(key) != count:
        raise ValueError(f'Unexpected template structure around {key!r}')
    return text.replace(key, value)


def build():
    html = read('index.html')
    policy = ("default-src 'none'; img-src data:; style-src 'unsafe-inline'; "
              "script-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; "
              "base-uri 'none'; form-action 'none'")
    html = replace(html, '<title>', f'<meta http-equiv="Content-Security-Policy" '
                   f'content="{policy}">\n  <title>')
    icon = base64.b64encode((WEB / 'icon.svg').read_bytes()).decode('ascii')
    html = replace(html, '"icon.svg"', f'"data:image/svg+xml;base64,{icon}"', 2)
    css = read('style.css')
    html = replace(html, '<link rel="stylesheet" href="style.css">',
                   f'<style>\n{css}\n</style>')
    for name in ('compare', 'app'):
        html = replace(html, f'<script defer src="{name}.js"></script>', '')
    worker = read('digest.js') + '\n' + replace(
        read('worker.js'), "if (!self.Sha256) importScripts('digest.js');", '')
    code = "\n'use strict';\nconst workerSource = " + json.dumps(worker) + ";\n"
    code += "const workerURL = URL.createObjectURL(new Blob([workerSource], " \
            "{type:'text/javascript'}));\n"
    code += read('compare.js') + '\n' + replace(read('app.js'),
                                              "new Worker('worker.js')",
                                              'new Worker(workerURL)')
    if '</script' in code.lower() or '</style' in css.lower():
        raise ValueError('An asset could terminate its enclosing tag')
    return replace(html, '</body>', f'<script>{code}\n</script>\n</body>')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    path = parser.parse_args().output
    if path.suffix.lower() != '.html':
        parser.error('Choose an .html output file')
    content = build()
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_bytes(content.encode('utf-8'))
