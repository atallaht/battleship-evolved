"""Run the game on loopback with disposable saves. No install or Unix socket needed."""
import json
import mimetypes
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import server

ROOT = Path(__file__).resolve().parent
PREFIX = '/battleship/'
STATIC = {'index.html', 'style.css', 'game.js', 'ocean.js', 'ordnance.js',
          'design/redesign-2026/effects.css'}
for directory in ['art', 'design/redesign-2026/assets']:
    for asset in (ROOT / directory).rglob('*'):
        if asset.suffix in {'.webp', '.svg', '.woff2'} and asset.resolve().is_relative_to(ROOT / directory):
            STATIC.add(asset.relative_to(ROOT).as_posix())
# Match the single-worker server's ordering without holding a lock on network I/O.
TURN = threading.Lock()


class Demo(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep game URLs out of console logs.

    def respond(self, status, body, mime='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_game(self):
        host = f'127.0.0.1:{self.server.server_port}'
        origin = self.headers.get('Origin')
        if self.headers.get('Host') != host or origin not in (None, 'http://' + host):
            return self.respond(403, b'Use the printed local address.')
        url = urlsplit(self.path)
        if url.path.startswith(PREFIX + 'api/'):
            try:
                size = int(self.headers.get('Content-Length', '0'))
            except ValueError:
                return self.respond(400, b'Invalid body length')
            if not 0 <= size <= 131072:
                return self.respond(413, b'Body too large')
            data = self.rfile.read(size)
            with TURN:
                code, result = server.route(self.command, self.path[len(PREFIX)-1:], data,
                                            self.headers.get('X-Seat', ''))
                payload = json.dumps(result).encode()
            return self.respond(code, payload, 'application/json')
        name = url.path.removeprefix(PREFIX) or 'index.html'
        if self.command != 'GET' or not url.path.startswith(PREFIX) or name not in STATIC:
            return self.respond(404, b'Not found')
        mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
        if name.endswith('.js'):
            mime = 'text/javascript'
        return self.respond(200, (ROOT / name).read_bytes(), mime)

    do_GET = do_POST = handle_game


def make_server():
    return ThreadingHTTPServer(('127.0.0.1', 0), Demo)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='fleet-') as saves, make_server() as httpd:
        server.SESSIONS_DIR = Path(saves)
        print(f'http://127.0.0.1:{httpd.server_port}{PREFIX}', flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
