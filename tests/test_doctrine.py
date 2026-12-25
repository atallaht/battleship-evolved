import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import server as s


class Doctrine(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(s.TICKETS, clear=True))
        self.enterContext(patch.object(s, "SESSIONS_DIR", Path(self.enterContext(TemporaryDirectory()))))
        self.board = s.create_empty_board(24)
        for j, item in enumerate(s.SHIP_TYPES):
            for x in range(4, 4 + item["size"]):
                self.board[2 * j][x] = {"ship": item["name"], "hit": False}

    def call(self, path="", body=None, key="", code=200):
        args = ["GET" if body is None else "POST", "/api/games" + path, json.dumps(body).encode()]
        status, r = s.route(*args, **({"seat": key} if key else {}))
        self.assertEqual(status, code, r.get("error"))
        return r

    def match(self, host, guest=()):
        r = self.call("", dict(mode="pvp", board_size=24, player_board=self.board, perks=host))
        self.path = "/" + r["game"]["id"]
        self.keys = {"host": r["seat"]}
        self.keys["guest"] = self.call(self.path + "/join", dict(player_board=self.board, perks=guest))[
            "seat"
        ]

    def act(self, a, x, y, side="host", **extra):
        return self.call(
            self.path + "/action?side=" + side, dict(action=a, x=x, y=y, **extra), self.keys[side]
        )["game"]

    def test_validation_and_privacy(self):
        for bad in (["hunter", "optics"], ["silent", "silent"], ["fake"], 1, [[]], ["wolfpack"]):
            self.call("", dict(player_board=self.small(), perks=bad), code=400)
        self.match(["smart", "silent"], ["hunter"])
        for side, other in [("host", "guest"), ("guest", "host")]:
            for path in ["", "/action", "/access", "/direction"]:
                self.call(self.path + path + "?side=" + side, {} if path else None, self.keys[other], 403)
            r = self.call(self.path + "?side=" + side, key=self.keys[side])
            self.assertNotIn("seat", r)
            self.assertNotIn("hunter" if side == "host" else "smart", json.dumps(r))
        self.assertEqual((s.SESSIONS_DIR / (self.path[1:] + ".json")).stat().st_mode & 0o077, 0)
        self.assertNotIn("perks", self.call(self.path)["game"])

    def small(self):
        b = s.create_empty_board(16)
        b[0][0] = {"ship": "Skiff"}
        return b

    def search(self, ch, size=24, **kwargs):
        return self.call("/match", dict(ticket=ch * 48, name="Captain " + ch, board_size=size, **kwargs))

    def test_lobby_chat_and_lock(self):
        self.assertEqual(self.search("a")["phase"], "search")
        self.assertEqual(self.search("b", 16)["phase"], "search")
        self.assertEqual(self.search("a")["phase"], "search")
        self.assertEqual(self.search("b", 16, cancel=True)["phase"], "cancelled")
        b = self.search("c")
        a = self.search("a")
        self.assertEqual(a["game"]["id"], b["game"]["id"])
        path = "/" + a["game"]["id"]
        self.assertNotEqual(a["seat"], b["seat"])
        self.assertEqual(a["game"]["names"], {"host": "Captain a", "guest": "Captain c"})
        self.call(path, code=403)
        self.call(path + "/join", {}, code=403)
        self.call(path + "/chat?side=host", {"text": "hello"}, b["seat"], 403)
        self.call(path + "/chat?side=host", {"text": "x" * 241}, a["seat"], 400)
        self.call(path + "/chat?side=host", {"text": "Hello <b>friend</b>", "side": "guest"}, a["seat"])
        self.call(path + "/chat?side=host", {"text": "too fast"}, a["seat"], 429)
        one = self.call(path + "/ready?side=host", dict(player_board=self.board, perks=["smart"]), a["seat"])[
            "game"
        ]
        self.assertFalse(one["game_started"])
        self.call(path + "/ready?side=host", dict(player_board=self.board), a["seat"], 409)
        waiting = self.call(path + "?side=guest", key=b["seat"])["game"]
        self.assertEqual(waiting["chat"][0]["side"], "host")
        self.assertFalse(waiting["enemy_ships"])
        self.assertNotIn("smart", json.dumps(waiting))
        self.assertTrue(waiting["players_ready"]["host"])
        self.call(
            path + "/ready?side=guest",
            dict(player_board=self.board, perks=["rapid", "optics"]),
            b["seat"],
            400,
        )
        game = self.call(
            path + "/ready?side=guest", dict(player_board=self.board, perks=["wolfpack"]), b["seat"]
        )["game"]
        self.assertTrue(game["game_started"])
        self.assertEqual(game["perks"], ["wolfpack"])
        self.assertNotIn("smart", json.dumps(game))
        self.call(path + "/leave?side=host", {}, a["seat"], 409)
        self.call(path + "/chat?side=guest", {"text": "good luck"}, b["seat"])
        self.assertEqual(len(self.call(path + "?side=host", key=a["seat"])["game"]["chat"]), 2)

    def test_cancel_and_expiry(self):
        self.call("/match", dict(ticket="a" * 48, name=" ", board_size=16), code=400)
        self.search("d", 16)
        with patch.object(s.time, "monotonic", return_value=s.time.monotonic() + 100):
            self.assertEqual(self.search("e", 16)["phase"], "search")
            g = self.search("f", 16)
            p = "/" + g["game"]["id"]
            self.call(p + "/leave?side=guest", {}, g["seat"])
            self.assertTrue(self.call(p + "?side=guest", key=g["seat"])["game"]["closed"])
            self.call(p + "/ready?side=guest", dict(player_board=self.small()), g["seat"], 409)

    def test_attack_perks(self):
        self.match(["optics", "reserve", "last"], ["rapid"])
        for i in range(4):
            self.act("spy", 20, 20 - i)
            a = self.act("basic", 1, 2 * i)
            self.assertEqual(a["uses"]["optics"], min(i + 1, 3))
            self.assertEqual(len(a["your_intel"]), min(i + 1, 3) + int(i > 0))
            if i == 0:
                g = self.act("seeker", 4, 14, "guest")
                self.assertEqual(s.find_ship(g["your_ships"], "Frigate")["cooldown"], 2)
                a = self.call(self.path + "?side=host", key=self.keys["host"])["game"]
                self.assertEqual(a["uses"]["last"], 1)
                self.assertEqual(list(a["your_intel"].values()).count("ship"), 1)
            else:
                self.act("basic", 0, i, "guest")
        for i in range(2):
            a = self.act("flare", 10, 10 + i * 3)
            self.assertEqual(s.find_ship(a["your_ships"], "Skiff").get("spent", False), bool(i))
            self.act("basic", 1, i, "guest")
        self.assertTrue(self.act("flare", 12, 5)["is_your_turn"])

    def test_wolfpack_diagonal(self):
        self.match(["wolfpack", "silent"])
        self.act("spy", 3, 1)
        a = self.act("spy", 10, 10, unit=1)
        self.assertTrue(a["wing"]["moved"])
        self.assertTrue(a["spy"]["moved"])
        self.act("basic", 0, 0)
        self.act("basic", 4, 12, "guest")
        a = self.act("spy", 4, 0)
        self.assertEqual(a["your_intel"]["4,0"], "ship")
        self.assertEqual(self.act("spy", 9, 9, unit=1)["wing"]["x"], 9)
        self.act("basic", 1, 0)
        self.act("basic", 5, 12, "guest")
        a = self.act("spy", 8, 8, unit=1)
        self.assertIsNone(a["wing"])
        self.assertIsNone(a["spy"])

    def test_extra_range(self):
        self.match(["deep"], ["extended"])
        self.act("spy", 18, 18)
        a = self.act("sonar", 10, 10)
        self.assertEqual(len(a["your_intel"]), 13)
        self.assertIn("10,8", a["your_intel"])
        self.act("torpedo", 0, 1, "guest")
        g = self.call(self.path + "/direction?side=guest", dict(direction="right"), self.keys["guest"])[
            "game"
        ]
        self.assertEqual(sum(bool(cell) for cell in g["enemy_board"][1]), 6)
        self.match(["smart"], ["hunter"])
        a = self.act("seeker", 2, 0)
        self.assertEqual(a["enemy_board"][0][4]["ship"], "Carrier")
        a = self.act("basic", 4, 0, "guest")
        self.assertTrue(a["bonus"] and a["is_your_turn"])
        self.assertTrue(self.act("basic", 4, 0, "guest")["bonus"])
        self.assertTrue(self.act("sonar", 1, 2, "guest")["bonus"])
        a = self.act("basic", 5, 0, "guest")
        self.assertFalse(a["bonus"] or a["is_your_turn"])

    def test_priority_and_no_reveal(self):
        self.match(["smart"], ["hunter"])
        a = self.act("seeker", 4, 0)
        self.assertNotIn("6,0", a["your_intel"])
        self.assertIn("5,0", a["your_intel"])
        self.assertNotIn("hunter", json.dumps(a))
        state = s.load_game(a["id"])
        state["winner"] = "guest"
        state["game_started"] = False
        self.assertNotIn("smart", json.dumps(s.sanitize_state(state, "guest")))
        self.assertFalse(any("cooldown" in ship for ship in s.sanitize_state(state, "guest")["enemy_ships"]))

    def test_computer(self):
        for choices in [
            ["wolfpack", "silent"],
            ["optics", "last", "reserve"],
            ["rapid"],
            ["smart"],
            ["deep"],
            ["extended"],
            ["hunter"],
        ]:
            state = s.new_game(board_size=24, player_board_input=json.loads(json.dumps(self.board)))
            self.assertEqual(sum(s.PERKS[p][0] for p in state["cpu"]["perks"]), 3)
            s.equip(state["cpu"], choices)
            state["computer_target_queue"] = [[4, 0] if choices == ["hunter"] else [0, 0]]
            s.computer_turn(state)
            if "hunter" in choices:
                self.assertEqual(len(state["computer_shots"]), 2)
            elif "wolfpack" in choices:
                self.assertIn("wing", state["cpu"])
            elif "optics" in choices:
                self.assertEqual(state["cpu"]["uses"]["optics"], 1)
            for _ in range(5):
                s.computer_turn(state)
            if "reserve" in choices:
                self.assertEqual(state["cpu"]["uses"]["range"], 2)
            if "deep" in choices:
                self.assertTrue("empty" in state["enemy_intel"].values())
            if "rapid" in choices:
                self.assertTrue(any(t["cooldown"] for t in state["enemy_ships"]))
            if "smart" in choices:
                self.assertTrue(s.ship_by_ability(state, "enemy", "seeker")["cooldown"])
            self.assertNotIn("cpu", s.sanitize_state(state))
            self.assertEqual(s.sanitize_state(state)["perks"], [])

    def test_only_one_match_resource(self):
        public = self.call("", dict(player_board=self.small()))["game"]["id"]
        self.search("a")
        pair = self.search("b")
        path = "/" + pair["game"]["id"]
        self.call("/" + public + path + "?side=guest", code=404)
        self.call("/" + public + "/bogus", code=404)

    def test_live_match_to_victory(self):
        self.search("a", 16)
        guest = self.search("b", 16)
        host = self.search("a", 16)
        self.path = "/" + host["game"]["id"]
        self.keys = {"host": host["seat"], "guest": guest["seat"]}
        for side, perks in [("host", ["hunter"]), ("guest", ["last"])]:
            self.call(
                self.path + "/ready?side=" + side,
                dict(player_board=self.small(), perks=perks),
                self.keys[side],
            )
        for y, row in enumerate(self.small()):
            for x, item in enumerate(row):
                if item:
                    final = self.act("basic", x, y)
                    if not final["is_your_turn"] and not final["winner"]:
                        self.act("basic", x, y, "guest")
        self.assertEqual(final["winner"], "host")
        for side, hidden in [("host", "last"), ("guest", "hunter")]:
            game = self.call(self.path + "?side=" + side, key=self.keys[side])["game"]
            self.assertEqual(game["winner"], "host")
            self.assertNotIn(hidden, game["perks"])
            self.assertNotIn("cooldown", game["enemy_ships"][0])
            self.assertNotIn("key", game)
