import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import server as s


def fleet(size=16):
    board = s.create_empty_board(size)
    for i, (name, length) in enumerate(
        [
            ("Frigate", 3),
            ("Tender", 2),
            ("Skiff", 1),
            ("Cutter", 1),
            ("Destroyer", 2),
            ("Submarine", 3),
        ]
    ):
        for x in range(3, 3 + length):
            board[2 * i][x] = {"ship": name, "hit": False}
    return board


class Fleet(TestCase):
    def setUp(self):
        self.enterContext(
            patch.object(
                s, "SESSIONS_DIR", Path(self.enterContext(TemporaryDirectory()))
            )
        )

    def call(self, suffix="", data=None, status=200):
        code, reply = s.route(
            "GET" if data is None else "POST",
            "/api/games" + suffix,
            json.dumps(data).encode(),
        )
        self.assertEqual(code, status, reply.get("error"))
        return reply.get("game")

    def match(self, size=16):
        self.path = (
            "/"
            + self.call(
                "", {"mode": "pvp", "board_size": size, "player_board": fleet(size)}
            )["id"]
        )
        self.call(self.path + "/join", {"player_board": fleet(size)})

    def act(self, name, x, y, side="host"):
        return self.call(
            self.path + "/action?side=" + side, {"action": name, "x": x, "y": y}
        )

    def test_budgets(self):
        self.assertEqual(len(s.SHIP_TYPES), 9)
        for n, cap in [(16, 18), (24, 24)]:
            for _ in range(10):
                game = self.call("", {"board_size": n})
                self.assertEqual(sum(t["size"] for t in game["player_ships"]), cap)
                self.assertEqual(
                    sum(
                        bool(c)
                        for row in s.load_game(game["id"])["enemy_board"]
                        for c in row
                    ),
                    cap,
                )
                self.assertFalse(any(t.get("cells") for t in game["enemy_ships"]))
            if n == 24:
                self.assertEqual(len(game["player_ships"]), 9)

    def test_invalid_fleets(self):
        over = fleet()
        for y, name, n in [(12, "Carrier", 5), (14, "Battleship", 4)]:
            for x in range(n):
                over[y][x] = {"ship": name}
        host = self.call("", {"mode": "pvp", "player_board": fleet()})
        for kind in (
            "empty",
            "touch",
            "wrong",
            "bent",
            "prehit",
            "unknown",
            "budget",
            "badsize",
        ):
            b = fleet()
            if kind == "empty":
                b = s.create_empty_board(16)
            if kind == "touch":
                b[1][6] = b[4][3]
                b[4][3] = None
            if kind == "wrong":
                b[0][3] = None
            if kind == "bent":
                b[1][5] = b[0][4]
                b[0][4] = None
            if kind == "prehit":
                b[0][3]["hit"] = True
            if kind == "unknown":
                b[0][3]["ship"] = "Junk"
            if kind == "budget":
                b = over
            if kind == "badsize":
                b.pop()
            for path in ("", "/" + host["id"] + "/join"):
                self.call(path, {"player_board": b}, 400)
        self.call("", {"board_size": 23}, 400)

    def test_missile(self):
        for x, y, impact, extra in [
            (4, 0, (4, 0), {"3,0", "5,0"}),
            (4, 1, (4, 0), {"4,2"}),
            (6, 0, (5, 0), set()),
            (15, 15, (15, 15), set()),
        ]:
            self.match()
            self.act("spy", 10, 10)
            result = self.act("seeker", x, y)
            self.assertEqual(
                [
                    (i, j)
                    for j, row in enumerate(result["enemy_board"])
                    for i, c in enumerate(row)
                    if c
                ],
                [impact],
            )
            self.assertEqual(
                {k for k, v in result["your_intel"].items() if v == "ship"}, extra
            )
            self.assertEqual(
                s.find_ship(result["your_ships"], "Frigate")["cooldown"], 3
            )
            self.assertEqual(result["current_side"], "guest")
            guest = self.call(self.path + "?side=guest")
            self.assertEqual(guest["your_intel"], {})
            self.assertIsNone(guest["spy"])
            self.assertFalse(any(t.get("cells") for t in guest["enemy_ships"]))

    def test_spy(self):
        self.match(24)
        result = self.act("spy", 2, 0)
        self.assertEqual(result["spy"], {"x": 2, "y": 0, "moved": True})
        self.assertTrue(result["is_your_turn"])
        self.assertEqual(result["your_intel"], {})
        self.assertEqual(self.act("spy", 3, 0)["your_intel"], {})
        self.assertEqual(self.act("doubletap", 6, 1)["spy"], result["spy"])
        self.assertEqual(self.act("doubletap", 7, 1)["spy"]["x"], 2)
        self.act("basic", 3, 2, "guest")
        self.assertFalse(self.act("spy", 3, 1)["spy"]["moved"])
        self.assertFalse(self.act("spy", 4, 0)["spy"]["moved"])
        self.assertEqual(self.act("spy", 3, 0)["your_intel"], {"3,0": "ship"})
        self.act("basic", 8, 8)
        self.act("basic", 4, 2, "guest")
        after = self.act("spy", 4, 0)
        self.assertIsNone(after["spy"])
        self.assertEqual(self.act("basic", 9, 8)["your_intel"], {"3,0": "ship"})

    def test_patrol_and_small_boats(self):
        self.match()
        first = self.act("flare", 3, 0)
        self.assertTrue(s.find_ship(first["your_ships"], "Skiff")["spent"])
        self.assertEqual(first["your_intel"]["3,1"], "empty")
        self.assertEqual(first["spy"], {"x": 3, "y": 2, "moved": False})
        shot = self.act("range", 3, 1, "guest")
        self.assertEqual(shot["your_intel"]["3,0"], "ship")
        self.assertEqual(shot["enemy_board"][1][3], {"hit": True})
        self.assertTrue(self.act("flare", 3, 6)["is_your_turn"])
        self.assertEqual(self.act("torpedo", 0, 0)["spy"], first["spy"])
        final = self.call(self.path + "/direction?side=host", {"direction": "down"})
        self.assertEqual(final["spy"], {"x": 4, "y": 2, "moved": False})

    def test_solo(self):
        # Hunter Killer can legitimately reply twice. Pin this one-shot fixture.
        with patch.object(s, "pick_perks", return_value=["optics"]):
            game = self.call("", {"player_board": fleet()})
        self.path = "/" + game["id"]
        self.assertFalse(
            any(
                c
                for row in self.act("spy", 0, 0)["player_board"]
                for c in row
                if c and c.get("hit")
            )
        )
        result = self.act("seeker", 0, 0)
        for field in ("player_board", "enemy_board"):
            self.assertEqual(
                sum(1 for row in result[field] for c in row if c and c.get("hit")), 1
            )
        self.assertEqual(self.call(self.path)["spy"], {"x": 0, "y": 0, "moved": False})

    def test_full_patrol_cycle(self):
        for size in (16, 24):
            st = s.new_game(board_size=size, player_board_input=fleet(size))
            st["spy"] = {"x": 0, "y": 0, "moved": False}
            visited = set()
            for _ in range(size * size):
                x, y = st["spy"]["x"], st["spy"]["y"]
                self.assertTrue(s.in_bounds(x, y, size))
                visited.add((x, y))
                s.finish_patrol(st, "player")
                self.assertEqual(abs(x - st["spy"]["x"]) + abs(y - st["spy"]["y"]), 1)
            self.assertEqual(len(visited), size * size)
            self.assertEqual(st["spy"], {"x": 0, "y": 0, "moved": False})

    def test_all_nine_to_victory(self):
        board, ships = s.randomize_board(24)
        self.path = (
            "/"
            + self.call("", {"mode": "pvp", "board_size": 24, "player_board": board})[
                "id"
            ]
        )
        self.call(self.path + "/join", {"player_board": board})
        water = iter(
            (x, y) for y, row in enumerate(board) for x, c in enumerate(row) if not c
        )
        for ship in ships:
            for x, y in ship["cells"]:
                reply = self.act("basic", x, y)
                if not reply["winner"]:
                    self.act("basic", *next(water), side="guest")
        self.assertEqual(reply["winner"], "host")
        self.assertEqual(sum(t["sunk"] for t in reply["enemy_ships"]), 9)
        self.assertEqual(
            self.call(self.path + "?side=guest")["enemy_ships"], reply["your_ships"]
        )