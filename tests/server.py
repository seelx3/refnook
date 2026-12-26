"""検証用のローカルサーバー(標準ライブラリのみ)。127.0.0.1だけで待ち受ける。

python tests/server.py <pur-2-file-formatのフォルダ> <出力フォルダ> [ポート]

/samples.json      サンプル一覧
/samples/<パス>    サンプル本体(読み取りのみ)
POST /out/<名前>   ブラウザが書き出した.purを出力フォルダに置く
それ以外           このプロジェクトのファイル
"""
import json
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
REFERENCE = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
PORT = int(sys.argv[3]) if len(sys.argv) > 3 else 8765
SAMPLES = {p.relative_to(REFERENCE).as_posix(): p for p in sorted(REFERENCE.rglob('*.pur'))}


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def reply(self, body, content_type='application/octet-stream', status=200):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/samples.json':
            return self.reply(json.dumps(list(SAMPLES)).encode(), 'application/json')
        if self.path.startswith('/probes/'):
            probe = REFERENCE.parent / 'probes' / Path(self.path).name
            return self.reply(probe.read_bytes()) if probe.is_file() else self.send_error(404)
        if self.path.startswith('/samples/'):
            sample = SAMPLES.get(self.path[len('/samples/'):])
            return self.reply(sample.read_bytes()) if sample else self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        name = self.path.removeprefix('/out/')
        if not re.fullmatch(r'[\w.-]+\.pur', name, re.ASCII):
            return self.send_error(400)
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / name).write_bytes(self.rfile.read(int(self.headers['Content-Length'])))
        self.reply(b'ok', 'text/plain')


ThreadingHTTPServer(('127.0.0.1', PORT), partial(Handler, directory=str(PROJECT))).serve_forever()
