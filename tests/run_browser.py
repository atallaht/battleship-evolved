"""Run the Chromium checks in order against a disposable server and queue."""
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import demo

SUITES = ('breakwater', 'cinema', 'gates', 'resilience', 'taskforce', 'impact', 'doctrine')


def main():
    with tempfile.TemporaryDirectory() as saves, demo.make_server() as httpd:
        demo.server.SESSIONS_DIR = Path(saves)
        url = f'http://127.0.0.1:{httpd.server_port}{demo.PREFIX}'
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            for suite in SUITES:
                print(f'Checking {suite}', flush=True)
                subprocess.run(['node', f'tests/{suite}.mjs', url], cwd=ROOT,
                               check=True, timeout=120)
        finally:
            httpd.shutdown()
            worker.join()


if __name__ == '__main__':
    main()
