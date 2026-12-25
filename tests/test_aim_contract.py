"""Lock the server contract the tactical targeting client must preserve.

Run with python3 -m unittest discover -s tests -p 'test_aim_contract.py'.
Only temporary sessions are created; no HTTP server or live service is used.
"""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class DirectionalAimContract(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='battleship-aim-contract-')
        self.addCleanup(directory.cleanup)
        self.enterContext(patch.object(server, 'SESSIONS_DIR', Path(directory.name)))

    def game(self, mode):
        board, _ = server.randomize_board(16)
        result = self.call('POST', '/api/games', {
            'mode': mode, 'board_size': 16, 'player_board': board,
        })
        path = f'/api/games/{result["id"]}'
        if mode == 'pvp':
            self.call('POST', path + '/join', {'player_board': board})
        return path, '?side=host' if mode == 'pvp' else ''

    def call(self, method, path, payload=None):
        status, result = server.route(method, path, json.dumps(payload).encode() if payload else b'')
        self.assertEqual(status, 200, result)
        return result['game']

    def test_second_origin_is_ignored_and_pending_origin_is_returned_by_get(self):
        for mode in ('solo', 'pvp'):
            for ability in ('broadside', 'torpedo'):
                with self.subTest(mode=mode, ability=ability):
                    path, side = self.game(mode)
                    expected = {'ability': ability, 'x': 4, 'y': 4}
                    first = self.call('POST', path + '/action' + side, {'action': ability, 'x': 4, 'y': 4})
                    self.assertEqual(first['target_mode'], expected)
                    self.assertFalse(any(cell and cell.get('hit') for row in first['enemy_board'] for cell in row))
                    second = self.call('POST', path + '/action' + side, {'action': ability, 'x': 9, 'y': 9})
                    self.assertEqual(second['target_mode'], expected)
                    self.assertEqual(self.call('GET', path + side)['target_mode'], expected)

    def test_direction_resolves_held_aim_and_clears_pending_state(self):
        for mode in ('solo', 'pvp'):
            for ability in ('broadside', 'torpedo'):
                with self.subTest(mode=mode, ability=ability):
                    path, side = self.game(mode)
                    self.call('POST', path + '/action' + side, {'action': ability, 'x': 4, 'y': 4})
                    resolved = self.call('POST', path + '/direction' + side, {'direction': 'right'})
                    self.assertIsNone(resolved['target_mode'])
                    hit_cells = {(x, y) for y, row in enumerate(resolved['enemy_board']) for x, cell in enumerate(row) if cell and cell.get('hit')}
                    if ability == 'broadside':
                        self.assertEqual(hit_cells, {(4, 4), (5, 4), (6, 4)})
                    else:
                        # Every tested cell up to and including first new contact is marked.
                        expected = set()
                        for x in range(4, 8):
                            expected.add((x, 4))
                            if (resolved['enemy_board'][4][x] or {}).get('ship'):
                                break
                        self.assertEqual(hit_cells, expected)

    def test_torpedo_marks_water_until_contact_in_saved_boards(self):
        for mode, side in [('solo', ''), ('pvp', '?side=host'), ('pvp', '?side=guest')]:
            for start, end in [(0, 3), (2, 4), (4, 4), (14, 15)]:
                with self.subTest(mode=mode, side=side, start=start):
                    path, _ = self.game(mode)
                    game_id = path.split('/')[-1]
                    state = server.load_game(game_id)
                    board = server.create_empty_board(16)
                    for x in (4, 5):
                        board[3][x] = {'ship': 'Destroyer', 'hit': False}
                    ships = server.extract_ships(board)
                    if mode == 'solo':
                        state.update(enemy_board=board, enemy_ships=ships)
                    else:
                        actor = side.split('=')[1]
                        opponent = 'guest' if actor == 'host' else 'host'
                        state['current_side'] = actor
                        state['players'][opponent].update(board=board, ships=ships)
                    server.save_game(game_id, state)
                    self.call('POST', path + '/action' + side, {'action':'torpedo','x':start,'y':3})
                    self.call('POST', path + '/direction' + side, {'direction':'right'})
                    saved = self.call('GET', path + side)
                    row = saved['enemy_board'][3]
                    self.assertEqual([x for x,c in enumerate(row) if c and c['hit']], list(range(start, end+1)))
                    self.assertEqual([x for x,c in enumerate(row) if c and c.get('ship')], [4] if end == 4 else [])
                    self.assertEqual(saved['enemy_ships'][0]['hits'], int(end == 4))
                    if mode == 'pvp':
                        seen = self.call('GET', path+'?side='+opponent)['your_board']
                        self.assertEqual(server.scrub_board(seen),saved['enemy_board'])

    def test_torpedo_passes_old_markers_without_overwriting_or_damaging_twice(self):
        path, _ = self.game('solo')
        state = server.load_game(path.split('/')[-1])
        board = server.create_empty_board(16)
        for x in (2, 3, 4):
            board[3][x] = {'ship':'Cruiser','hit':False}
        ships = server.extract_ships(board)
        server.strike_cell(board, ships, 1, 3)
        server.strike_cell(board, ships, 2, 3)
        state.update(enemy_board=board,enemy_ships=ships)
        server.save_game(state['id'],state)
        self.call('POST',path+'/action',{'action':'torpedo','x':0,'y':3})
        final = self.call('POST',path+'/direction',{'direction':'right'})
        self.assertEqual(final['enemy_board'][3][:5], [{'hit':True}]*2 + [{'hit':True,'ship':'Cruiser'}]*2 + [None])
        self.assertEqual(final['enemy_ships'][0]['hits'],2)
