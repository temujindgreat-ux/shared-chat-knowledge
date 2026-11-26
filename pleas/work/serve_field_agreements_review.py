"""Loopback-only visual review of the committed builder, with signing disabled."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WORK = Path(__file__).resolve().parent
TEXT = WORK / 'field-agreements-review'
IMAGES = WORK / 'field-agreements-source' / '.sites-checkout' / 'dist'

class Review(SimpleHTTPRequestHandler):
    def do_GET(self):
        name = self.path.removeprefix('/').split('?')[0] or 'index.html'
        if '..' in name or name.startswith('/'):
            self.send_error(404)
            return
        path = TEXT / name if name in {'index.html', 'model.js', 'app.js', 'style.css'} else IMAGES / name
        if not path.is_file():
            self.send_error(404)
            return
        data = path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        self.rfile.read(min(int(self.headers.get('Content-Length', '0')), 100000))
        self.send_response(200 if self.path.endswith('/config') else 503)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"configured":false,"error":"not_configured"}')

    def log_message(self, *args):
        pass

if __name__ == '__main__':
    print('Loopback review at http://127.0.0.1:43118/', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 43118), Review).serve_forever()
