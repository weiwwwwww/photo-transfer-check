"""Serve only the immutable application. No user directories are exposed."""

import argparse
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

WEB = Path(__file__).resolve().parent / 'web'
TYPES = {
    'index.html': 'text/html; charset=utf-8',
    'style.css': 'text/css; charset=utf-8',
    'icon.svg': 'image/svg+xml',
    **{s + '.js': 'text/javascript; charset=utf-8'
       for s in ('app', 'compare', 'digest', 'worker')},
}


class Site(BaseHTTPRequestHandler):
    timeout = 8
    server_version = 'PhotoTransferCheck/1.0'
    sys_version = ''

    def do_GET(self):
        self.serve(True)

    def do_HEAD(self):
        self.serve(False)

    def serve(self, send_body):
        try:
            name = urlsplit(self.path).path
        except ValueError:
            self.send_error(400)
            return
        name = 'index.html' if name == '/' else name.removeprefix('/')
        if name not in self.server.assets:
            self.send_error(404)
            return
        data = self.server.assets[name]
        self.send_response(200)
        self.send_header('Content-Type', TYPES[name])
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Content-Security-Policy',
                         "default-src 'none'; script-src 'self'; style-src 'self'; "
                         "img-src 'self'; worker-src 'self'; frame-ancestors 'none'; "
                         "form-action 'none'; base-uri 'none'; connect-src 'none'")
        self.end_headers()
        if send_body:
            self.wfile.write(data)

    def log_message(self, *args):
        # Avoid writing URL details, identifiers or client addresses to disk.
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 24

    def __init__(self, address):
        self.assets = {name: (WEB / name).read_bytes() for name in TYPES}
        super().__init__(address, Site)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=18739)
    args = parser.parse_args()
    with Server((args.host, args.port)) as httpd:
        print('Photo Transfer Check listening on port', httpd.server_port, flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            sys.exit(0)
