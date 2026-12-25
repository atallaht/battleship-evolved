"""Exercise HTTP, not just the imported rules."""
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import demo


class LocalDemo(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(demo.server, 'SESSIONS_DIR', Path(temp)))
        self.httpd = self.enterContext(demo.make_server())
        worker = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join, 3)
        self.addCleanup(self.httpd.shutdown)

    def fetch(self, path, data=None, **headers):
        client = http.client.HTTPConnection(*self.httpd.server_address, timeout=3)
        self.addCleanup(client.close)
        body = None if data is None else json.dumps(data)
        client.request('GET' if body is None else 'POST', '/battleship/' + path, body, headers)
        response = client.getresponse()
        return response.status, response.read()

    def test_allowlist_and_origin(self):
        self.assertEqual(self.httpd.server_address[0], '127.0.0.1')
        self.assertIn(b'Battleship: Evolved', self.fetch('')[1])
        self.assertEqual(self.fetch('style.css?v=1')[0], 200)
        for path in ['server.py', '.git/config', 'sessions/test.json', 'art/../server.py', 'tests/']:
            self.assertEqual(self.fetch(path)[0], 404)
        self.assertEqual(self.fetch('api/games', {}, Origin='https://example.org')[0], 403)
        self.assertEqual(self.fetch('', Host='example.org')[0], 403)

    def test_save_and_reload(self):
        status, payload = self.fetch('api/games', {'mode': 'solo', 'board_size': 16})
        self.assertEqual(status, 200)
        game = json.loads(payload)['game']
        path = 'api/games/' + game['id']
        self.assertEqual(self.fetch(path + '/action', dict(action='basic', x=2, y=3))[0], 200)
        self.assertTrue(json.loads(self.fetch(path)[1])['game']['enemy_board'][3][2]['hit'])
        self.assertEqual(self.fetch('sessions/' + game['id'] + '.json')[0], 404)
