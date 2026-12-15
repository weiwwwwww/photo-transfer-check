"""Build or verify this project's TOS 7 packages offline. Python 3.10+ only."""
import argparse
import bz2
import gzip
import hashlib
import io
import json
import re
import tarfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
APP = 'phototransfercheck'
PREFIX = f'usr/local/{APP}/'
ARCHES = {'x86_64': 'amd64', 'aarch64': 'arm64'}
ASSETS = 'app.js compare.js digest.js icon.svg index.html style.css worker.js'.split()
HOOKS = 'preinst postinst prerm postrm'.split()
LOCALES = 'zh-cn zh-hk en-us fr-fr de-de it-it es-es hu-hu ja-jp ko-kr pl-pl ru-ru tr-tr pt-pt'.split()
EPOCH = 946684800  # Fixed UTC timestamp, independent of checkout time and timezone.
MAGIC = b'!<arch>\n'


def require(test, message):
    if not test:
        raise ValueError(message)


def source(path):
    require(not path.is_symlink() and path.resolve().is_relative_to(ROOT), f'Bad path: {path}')
    value = path.read_text(encoding='utf-8-sig')
    require(value.strip() and '\x00' not in value, f'Bad input: {path}')
    return value.encode('utf-8')  # read_text also normalizes CRLF.


def validate_release(repo, email):
    match = re.fullmatch(r'https://(?:github|gitee)\.com/([A-Za-z0-9][\w.-]*)/([A-Za-z0-9][\w.-]*)',
                         repo, re.ASCII)
    require(match and not repo.endswith('.git') and match[1].lower() not in
            {'yourname', 'your-org', 'yourusername', 'example', 'owner', 'username'},
            'Supply --repo https://github.com/OWNER/REPO or a Gitee URL with a real owner')
    match = re.fullmatch(r'([a-zA-Z0-9_+%-]+(?:\.[a-zA-Z0-9_+%-]+)*)@'
                         r'((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63})',
                         email)
    require(match and len(email) <= 254 and len(match[1]) <= 64 and
            not re.search(r'(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$',
                          match[2].lower()), 'Supply --email with a real public maintenance address')


def lang(publisher):
    rows = json.loads(source(HERE / 'locales.json'))
    require(set(rows) == set(LOCALES), 'Unexpected locale set')
    blocks = []
    for tag in LOCALES:
        name, desc, note = rows[tag]
        fields = {'name': name, 'auth': publisher, 'descript': desc, 'important': note}
        lines = [f'[{tag}]']
        for key, text in fields.items():
            limit = 64 if key in ('name', 'auth') else 512
            require(text.strip() and len(text) <= limit and not re.search(r'["\r\n]', text),
                    f'Invalid language value {tag}/{key}')
            lines.append(f'{key} = "{text}"')
        blocks.append('\n'.join(lines))
    return ('\n\n'.join(blocks) + '\n').encode()


def archive(files, executable=()):
    """USTAR, with explicit metadata so Windows and Linux permissions agree."""
    dirs = {'/'.join(name.split('/')[:i]) for name in files for i in range(1, name.count('/') + 1)}
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w', format=tarfile.USTAR_FORMAT) as tar:
        for name in sorted(dirs | files.keys()):
            entry = tarfile.TarInfo('./' + name)
            entry.mtime = EPOCH
            entry.uname = entry.gname = 'root'
            entry.mode = 0o755 if name in dirs or name in executable else 0o644
            if name in dirs:
                entry.type = tarfile.DIRTYPE
                tar.addfile(entry)
            else:
                entry.size = len(files[name])
                tar.addfile(entry, io.BytesIO(files[name]))
    return out.getvalue()


def compressed(raw):
    out = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=out, compresslevel=9, mtime=EPOCH) as gz:
        gz.write(raw)
    return out.getvalue()


def member(name, data):
    header = f'{name:<16}{EPOCH:<12}{0:<6}{0:<6}100644  {len(data):<10}' + "\x60\n"
    require(len(header) == 60, 'Invalid ar header size')
    return header.encode('ascii') + data + (b'\n' if len(data) % 2 else b'')


def package(platform, repo='', email='', publisher=None):
    config = json.loads(source(HERE / 'config.ini'))
    config.update(platform=platform)
    if publisher is not None:
        require(publisher == publisher.strip() and 0 < len(publisher) <= 64 and
                not re.search(r'[<>@"\x00-\x1f\x7f]', publisher),
                'Supply a public project display name, up to 64 characters')
        config['publisher'] = publisher
    publisher = config['publisher']
    if repo:
        config.update(official=repo, help=repo + '#readme')
    require(all(config[k] == APP for k in ('id', 'package', 'user', 'system_id')) and
            config['icon'] == f'/images/icons/{APP}.svg' and 'type' not in config and
            config['open_path'] is True and config['path'] == 'http://${ip}:18739' and
            config['application_type'] == 'deb' and config['recommend'] is False and
            not config.get('share_folders'), 'Unexpected app identity, route or privileges')
    web = {name: source(ROOT / 'web' / name) for name in ASSETS}
    svg = ET.fromstring(web['icon.svg'])
    require(svg.tag == '{http://www.w3.org/2000/svg}svg' and
            len(svg.get('viewBox', '').split()) == 4, 'Invalid SVG or missing viewBox')
    server = source(ROOT / 'server.py')
    compile(server, 'server.py', 'exec')  # Syntax only. Never import or run application code.
    if not server.startswith(b'#!'):
        server = b'#!/usr/bin/python3\n' + server
    data = {
        'bin/server.py': server,
        'config.ini': (json.dumps(config, indent=2, ensure_ascii=False) + '\n').encode(),
        f'{APP}.lang': lang(publisher),
        config['icon'][1:]: web['icon.svg'],
        'webui.bz2': bz2.compress(archive(web)),
        **{'bin/web/' + name: content for name, content in web.items()}
    }
    for name in (f'init.d/{APP}.service', f'nginx/{APP}.conf'):
        data[name] = source(HERE / name)
    if (ROOT / 'LICENSE').is_file():
        data['LICENSE'] = source(ROOT / 'LICENSE')
    data = {PREFIX + path: body for path, body in data.items()}
    maintainer = publisher + (f' <{email}>' if email else '')
    headers = [
        f'Package: {APP}', 'Version: ' + config['version'], 'Architecture: ' + ARCHES[platform],
        'Section: utils', 'Priority: optional', 'Maintainer: ' + maintainer,
        'Depends: python3 (>= 3.10), systemd',
        'Homepage: ' + repo if repo else 'X-Local-Build: CANDIDATE',
        'Description: browser-based SHA-256 check for photo transfers',
        ' Compare two mounted folders locally in a desktop browser.',
        ' The server only serves the static interface.'
    ]
    control = {name: source(HERE / 'DEBIAN' / name) for name in HOOKS}
    require(all(h.startswith(b'#!/bin/bash\nset -e\n') and h.rstrip().endswith(b'exit 0')
                for h in control.values()), 'Invalid maintainer script')
    control['control'] = ('\n'.join(headers) + '\n').encode()
    control['md5sums'] = ''.join(
        f'{hashlib.md5(body, usedforsecurity=False).hexdigest()}  {name}\n'
        for name, body in sorted(data.items())).encode()
    return (MAGIC + member('debian-binary', b'2.0\n') +
            member('control.tar.gz', compressed(archive(control, HOOKS))) +
            member('data.tar.gz', compressed(archive(data, [PREFIX + 'bin/server.py']))))


def members(blob):
    """Parse the three ar members without touching the installation target."""
    f = io.BytesIO(blob)
    require(f.read(8) == MAGIC, 'Missing ar signature')
    parts = []
    for expected in (b'debian-binary', b'control.tar.gz', b'data.tar.gz'):
        header = f.read(60)
        require(header[:16].rstrip() == expected and header[58:] == b'\x60\n', 'Invalid ar member')
        size = int(header[48:58])
        payload = f.read(size)
        require(len(payload) == size and (size % 2 == 0 or f.read(1) == b'\n'), 'Bad ar size')
        parts.append(payload)
    require(not f.read(1) and parts[0] == b'2.0\n', 'Invalid Deb format')
    return parts[1:]


def unpack(payload, executable=()):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(payload), mode='r:*') as tar:
        for entry in tar:
            name = entry.name.removeprefix('./')
            mode = 0o755 if entry.isdir() or name in executable else 0o644
            require(entry.mode == mode and entry.uid == entry.gid == 0, 'Incorrect mode or ownership')
            require(not set(name.split('/')) & {'', '.', '..'}, 'Unexpected path')
            if not entry.isdir():
                require(entry.isfile() and name not in files, 'Duplicate or non-file entry')
                files[name] = tar.extractfile(entry).read()
    return files


def inspect(blob, platform):
    ctl_archive, data_archive = members(blob)
    ctl = unpack(ctl_archive, HOOKS)
    data = unpack(data_archive, {PREFIX + 'bin/server.py'})
    require(ctl.keys() == {*HOOKS, 'control', 'md5sums'}, 'Unexpected control entries')
    require(all(path.startswith(PREFIX) for path in data), 'Out-of-tree installation')
    for line in ctl['md5sums'].decode().splitlines():
        digest, name = line.split('  ')
        require(hashlib.md5(data[name], usedforsecurity=False).hexdigest() == digest, name)
    cfg = json.loads(data[PREFIX + 'config.ini'])
    require(cfg['platform'] == platform and
            ('Architecture: ' + ARCHES[platform]) in ctl['control'].decode().splitlines(),
            'Architecture mismatch')
    locales = data[PREFIX + APP + '.lang']
    require(b'\r' not in locales and not locales.startswith(b'\xef\xbb\xbf') and
            re.findall(r'^\[(.+)\]$', locales.decode(), re.M) == LOCALES, 'Invalid locale file')
    web = unpack(data[PREFIX + 'webui.bz2'])
    require(web == {name: data[PREFIX + 'bin/web/' + name] for name in ASSETS},
            'WebUI archive and runtime files differ')
    service = data[PREFIX + f'init.d/{APP}.service'].decode().splitlines()
    require({f'User={APP}', f'Group={APP}', 'NoNewPrivileges=true',
             'ProtectSystem=strict', 'ProtectHome=true'} <= set(service), 'Unexpected service')
    require(any(line.startswith('ExecStart=') and
                line.endswith('bin/server.py --host 0.0.0.0 --port 18739') for line in service),
            'Unexpected server entry point')
    nginx = data[PREFIX + f'nginx/{APP}.conf'].decode()
    require(nginx.startswith(f'location /{APP}/ {{') and
            'proxy_pass http://127.0.0.1:18739/;' in nginx, 'Unexpected Nginx route')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true', help='Read existing outputs without writing')
    parser.add_argument('--release', action='store_true', help='Include public project details')
    parser.add_argument('--repo', default='', help='Public GitHub or Gitee repository URL')
    parser.add_argument('--email', default='', help='Public package maintenance email')
    parser.add_argument('--publisher', help='Public display name for config, locale and Maintainer')
    parser.add_argument('--platform', choices=ARCHES, help='Build or verify one platform (default: both)')
    args = parser.parse_args()
    if args.release:
        validate_release(args.repo, args.email)
        mode = 'RELEASE'
    else:
        require(not args.repo and not args.email and args.publisher is None,
                'Use --release to include public project details')
        mode = 'CANDIDATE'
        print('CANDIDATE: missing public contact and repository. Do not submit.')
    out = HERE / 'dist' / mode
    require(out.resolve().is_relative_to(HERE), 'Refusing external output directory')
    if not args.verify:
        out.mkdir(exist_ok=True, parents=True)
    for platform in (args.platform,) if args.platform else ARCHES:
        expected = package(platform, args.repo, args.email, args.publisher)
        path = out / f'{APP}_{platform}.deb'
        sidecar = path.with_suffix('.deb.sha256')
        require(not path.is_symlink() and not sidecar.is_symlink(), 'Unexpected output link')
        digest = hashlib.sha256(expected).hexdigest()
        checksum = f'{digest}  {path.name}\n'.encode('ascii')
        if not args.verify:
            path.write_bytes(expected)
            sidecar.write_bytes(checksum)
        blob = path.read_bytes()
        require(blob == expected, f'{path.name} is not reproducible from these sources and arguments')
        require(sidecar.read_bytes() == checksum, f'SHA-256 mismatch for {path.name}')
        inspect(blob, platform)
        print(f'OK {digest}  {path.relative_to(ROOT)}')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, ET.ParseError, tarfile.TarError) as exc:
        raise SystemExit(f'ERROR: {exc}')
