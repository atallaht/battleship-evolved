#!/usr/bin/env python3
"""
Battleship: Evolved — authoritative backend.
Supports solo vs computer and two-player (symmetric) modes.
Serves via Unix socket. Stores games as JSON in ./sessions/.
"""

import json
import secrets
import re
import tempfile
from itertools import combinations
import os
import random
import socket
import sys
import time
import uuid
from pathlib import Path

BASE = Path(__file__).resolve().parent
SESSIONS_DIR = BASE / "sessions"
RUN_DIR = BASE / "run"
SOCKET_PATH = RUN_DIR / "battleship.sock"

BOARD_SIZE = 16

SHIP_TYPES = [
    {"name": "Carrier", "size": 5, "ability": "airstrike", "cooldown": 4},
    {"name": "Battleship", "size": 4, "ability": "broadside", "cooldown": 4},
    {"name": "Cruiser", "size": 3, "ability": "sonar", "cooldown": 3},
    {"name": "Submarine", "size": 3, "ability": "torpedo", "cooldown": 3},
    {"name": "Destroyer", "size": 2, "ability": "doubletap", "cooldown": 5},
    {"name": "Frigate", "size": 3, "ability": "seeker", "cooldown": 4},
    {"name": "Tender", "size": 2, "ability": "spy", "cooldown": 0},
    {"name": "Cutter", "size": 1, "ability": "range", "cooldown": 0},
    {"name": "Skiff", "size": 1, "ability": "flare", "cooldown": 0},
]

CAPACITY = {16: 18, 24: 24}
SHIP_BY_NAME = {s["name"]: s for s in SHIP_TYPES}


def load_game(game_id):
    path = SESSIONS_DIR / f"{game_id}.json"
    if not path.exists():
        return None
    with open(path, "r") as f:
        return json.load(f)


def save_game(game_id, state):
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    path = SESSIONS_DIR / f"{game_id}.json"
    # Snapshot atomically; new saves are owner-only, including during replacement.
    with tempfile.NamedTemporaryFile(dir=SESSIONS_DIR, mode="w", delete=False) as f:
        json.dump(state, f)
    os.replace(f.name, path)


def create_empty_board(size=BOARD_SIZE):
    return [[None for _ in range(size)] for _ in range(size)]


def in_bounds(x, y, size=BOARD_SIZE):
    return 0 <= x < size and 0 <= y < size


def ship_cells(start_x, start_y, size, orientation):
    cells = []
    for i in range(size):
        if orientation == "horizontal":
            cells.append([start_x + i, start_y])
        else:
            cells.append([start_x, start_y + i])
    return cells


def can_place_ship(board, size, x, y, orientation, ignore_ship=None, board_size=BOARD_SIZE):
    cells = ship_cells(x, y, size, orientation)
    for cx, cy in cells:
        if not in_bounds(cx, cy, board_size):
            return False
        existing = board[cy][cx]
        if existing and existing.get("ship") and existing["ship"] != ignore_ship:
            return False
        for dy in range(-1, 2):
            for dx in range(-1, 2):
                if dx == 0 and dy == 0:
                    continue
                nx, ny = cx + dx, cy + dy
                if in_bounds(nx, ny, board_size):
                    neighbor = board[ny][nx]
                    if neighbor and neighbor.get("ship") and neighbor["ship"] != ignore_ship:
                        return False
    return True


def valid_fleet(board, size):
    if not isinstance(board, list) or len(board) != size:
        return False
    clean = create_empty_board(size)
    for y, row in enumerate(board):
        if not isinstance(row, list) or len(row) != size:
            return False
        for x, cell in enumerate(row):
            if cell is None:
                continue
            if not isinstance(cell, dict) or cell.get("hit") or not isinstance(cell.get("ship"), str):
                return False
            if cell["ship"] not in SHIP_BY_NAME:
                return False
            row[x] = {"ship": cell["ship"], "hit": False}
    ships = extract_ships(board)
    if not ships or sum(t["size"] for t in ships) > CAPACITY[size]:
        return False
    for ship in ships:
        name, length = ship["name"], ship["size"]
        x, y = ship["cells"][0]
        if length != SHIP_BY_NAME[name]["size"]:
            return False
        if not any(
            ship_cells(x, y, length, axis) == ship["cells"]
            and can_place_ship(clean, length, x, y, axis, board_size=size)
            for axis in ("horizontal", "vertical")
        ):
            return False
        for i, j in ship["cells"]:
            clean[j][i] = {"ship": name}
    return True


def randomize_board(size=BOARD_SIZE, enemy=False):
    board = create_empty_board(size)
    ships = []
    roster = SHIP_TYPES
    if size == 16:
        # The default includes all legacy weapons. The computer can field other combinations.
        if enemy:
            roster = random.choice(
                [
                    group
                    for count in range(1, len(SHIP_TYPES) + 1)
                    for group in combinations(SHIP_TYPES, count)
                    if sum(t["size"] for t in group) == CAPACITY[size]
                ]
            )
        else:
            roster = SHIP_TYPES[:5] + [SHIP_BY_NAME["Cutter"]]
    for ship_type in roster:
        placed = False
        attempts = 0
        while not placed and attempts < 2000:
            attempts += 1
            x = random.randrange(size)
            y = random.randrange(size)
            orientation = "horizontal" if random.random() < 0.5 else "vertical"
            if not can_place_ship(board, ship_type["size"], x, y, orientation, board_size=size):
                continue
            cells = ship_cells(x, y, ship_type["size"], orientation)
            ship = {
                "name": ship_type["name"],
                "size": ship_type["size"],
                "ability": ship_type["ability"],
                "max_cooldown": ship_type["cooldown"],
                "cells": cells,
                "hits": 0,
                "sunk": False,
                "cooldown": 0,
            }
            for cx, cy in cells:
                board[cy][cx] = {"ship": ship["name"], "hit": False}
            ships.append(ship)
            placed = True
        if not placed:
            return randomize_board(size, enemy)
    return board, ships


PERKS = {
    "optics": (1, ()),
    "silent": (1, ("spy",)),
    "reserve": (1, ("range", "flare")),
    "last": (1, ()),
    "extended": (2, ("torpedo",)),
    "deep": (2, ("sonar",)),
    "smart": (2, ("seeker",)),
    "wolfpack": (2, ("spy",)),
    "rapid": (3, ("airstrike", "broadside", "torpedo", "seeker", "doubletap")),
    "hunter": (3, ()),
}


def valid_perks(perks, ships):
    if (
        not isinstance(perks, list)
        or len(perks) > 3
        or not all(isinstance(k, str) and k in PERKS for k in perks)
    ):
        return False
    available = {t["ability"] for t in ships}
    return (
        len(set(perks)) == len(perks)
        and sum(PERKS[k][0] for k in perks) <= 3
        and all(not PERKS[k][1] or available.intersection(PERKS[k][1]) for k in perks)
    )


def pick_perks(ships):
    return random.choice(
        [
            list(p)
            for n in (1, 2, 3)
            for p in combinations(PERKS, n)
            if sum(PERKS[k][0] for k in p) == 3 and valid_perks(list(p), ships)
        ]
    )


def equip(station, perks):
    station["perks"] = perks or []
    station["uses"] = {}
    station["bonus"] = False


def new_game(
    mode="solo", debug=False, board_size=BOARD_SIZE, player_board_input=None, perks=None, matched=False
):
    game_id = str(uuid.uuid4())[:8]
    while (SESSIONS_DIR / f"{game_id}.json").exists():
        game_id = str(uuid.uuid4())[:8]
    state = {
        "id": game_id,
        "mode": mode,
        "board_size": board_size,
        "debug": debug,
        "game_started": False,
        "winner": None,
        "status": "Waiting for opponent."
        if mode == "pvp"
        else "Your turn. Click the enemy board to fire, or select an ability.",
        "current_side": "host",
        "guest_accessed_at": None,
        "guest_ready": False,
        "players": {
            "host": {
                "board": player_board_input if player_board_input else None,
                "ships": None,
                "intel": {},
                "joined": player_board_input is not None,
            },
            "guest": {
                "board": None,
                "ships": None,
                "intel": {},
                "joined": False,
            },
        },
        # Solo-only fields (kept for compatibility)
        "player_turn": True,
        "action_mode": "basic",
        "double_tap_pending": 0,
        "target_mode": None,
        "computer_shots": [],
        "computer_target_queue": [],
    }

    if player_board_input:
        state["players"]["host"]["ships"] = extract_ships(player_board_input)

    if mode == "solo":
        if player_board_input:
            player_board = player_board_input
            player_ships = extract_ships(player_board)
        else:
            player_board, player_ships = randomize_board(board_size)
        enemy_board, enemy_ships = randomize_board(board_size, enemy=True)
        state["player_board"] = player_board
        state["player_ships"] = player_ships
        state["enemy_board"] = enemy_board
        state["enemy_ships"] = enemy_ships
        state["player_intel"] = {}
        state["enemy_intel"] = {}
        state["game_started"] = True
        state["status"] = "Your turn. Click the enemy board to fire, or select an ability."

    actor = state if mode == "solo" else state["players"]["host"]
    if perks is not None and not valid_perks(
        perks, get_ships(state, "player" if mode == "solo" else "host") or []
    ):
        return None
    equip(actor, perks)
    if mode == "solo":
        state["cpu"] = {}
        equip(state["cpu"], pick_perks(enemy_ships))
    elif perks is not None:
        actor["key"] = secrets.token_urlsafe(32)
    if not matched:
        save_game(game_id, state)
    return state


def extract_ships(board):
    ships = {}
    for y, row in enumerate(board):
        for x, cell in enumerate(row):
            if cell and cell.get("ship"):
                name = cell["ship"] if isinstance(cell["ship"], str) else cell["ship"].get("name")
                if name not in ships:
                    ships[name] = {"cells": [], "name": name}
                ships[name]["cells"].append([x, y])
    out = []
    for name, data in ships.items():
        size = len(data["cells"])
        spec = SHIP_BY_NAME.get(name, {})
        out.append(
            {
                "name": name,
                "size": size,
                "ability": spec.get("ability"),
                "max_cooldown": spec.get("cooldown", 0),
                "cells": sorted(data["cells"]),
                "hits": 0,
                "sunk": False,
                "cooldown": 0,
            }
        )
    return out


def find_ship(ships, name):
    for ship in ships:
        if ship["name"] == name:
            return ship
    return None


def board_at(board, x, y):
    if not (0 <= y < len(board) and 0 <= x < len(board[y])):
        return None
    return board[y][x]


def set_board(board, x, y, value):
    if not (0 <= y < len(board) and 0 <= x < len(board[y])):
        return
    board[y][x] = value


def strike_cell(board, ships, x, y):
    cell = board_at(board, x, y)
    if cell is None:
        set_board(board, x, y, {"hit": True})
        return "miss"
    if cell.get("hit"):
        return None
    cell["hit"] = True
    if cell.get("ship"):
        ship = find_ship(ships, cell["ship"])
        if ship:
            ship["hits"] += 1
            if ship["hits"] >= ship["size"]:
                ship["sunk"] = True
                for cx, cy in ship["cells"]:
                    c = board_at(board, cx, cy)
                    if c:
                        c["hit"] = True
                return "sunk"
        return "hit"
    return "miss"


def basic_strike(state, side, x, y):
    opponent = "guest" if side == "host" else "host"
    board = state["players"][opponent]["board"]
    ships = state["players"][opponent]["ships"]
    return strike_cell(board, ships, x, y)


def airstrike(state, side, x, y):
    _, board, ships, _ = stations(state, side)
    return area_strike(board, ships, x, y)


def broadside(state, side, x, y, direction):
    opponent = "guest" if side == "host" else "host"
    board = state["players"][opponent]["board"]
    ships = state["players"][opponent]["ships"]
    dx, dy = direction["x"], direction["y"]
    for i in range(3):
        nx, ny = x + dx * i, y + dy * i
        if not in_bounds(nx, ny, state["board_size"]):
            return False
    for i in range(3):
        nx, ny = x + dx * i, y + dy * i
        strike_cell(board, ships, nx, ny)
    return True


def torpedo_run(board, ships, x, y, direction, board_size, length=4):
    # A run tests every cell it crosses. strike_cell records misses, ignores
    # previously tested cells and damages only the first fresh hull segment.
    for i in range(length):
        nx, ny = x + direction["x"] * i, y + direction["y"] * i
        if not in_bounds(nx, ny, board_size):
            break
        if strike_cell(board, ships, nx, ny) in ("hit", "sunk"):
            break


def sonar(state, side, x, y):
    actor, board, _, intel = stations(state, side)
    deep = "deep" in actor.get("perks", [])
    radius = 2 if deep else 1
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if abs(dx) + abs(dy) <= 2:
                observe(board, intel, x + dx, y + dy, True)


def stations(state, side):
    if side == "enemy":
        return state.setdefault("cpu", {}), state["player_board"], state["player_ships"], state["enemy_intel"]
    if state["mode"] == "solo":
        return state, state["enemy_board"], state["enemy_ships"], state["player_intel"]
    actor = state["players"][side]
    foe = state["players"]["guest" if side == "host" else "host"]
    return actor, foe["board"], foe["ships"], actor["intel"]


def observe(board, intel, x, y, water=False):
    if not in_bounds(x, y, len(board)):
        return
    cell = board[y][x] or {}
    if not cell.get("hit") and (water or cell.get("ship")):
        intel[f"{x},{y}"] = "ship" if cell.get("ship") else "empty"


def move_spy(station, board, intel, x, y, unit="spy"):
    sub = station.get(unit)
    distance = max if "silent" in station.get("perks", []) else sum
    if sub and (sub["moved"] or distance([abs(x - sub["x"]), abs(y - sub["y"])]) != 1):
        return
    station[unit] = {"x": x, "y": y, "moved": True}
    observe(board, intel, x, y)


def finish_patrol(state, side):
    tender = ship_by_ability(state, side, "spy")
    if not tender or tender["sunk"]:
        return
    station, board, _, intel = stations(state, side)
    patrol(station, board, intel, "spy", tender["cells"][0])
    if "wolfpack" in station.get("perks", []):
        patrol(station, board, intel, "wing", tender["cells"][-1])


def patrol(station, board, intel, unit, origin):
    sub = station.get(unit)
    if not sub:
        move_spy(station, board, intel, *origin, unit)
    elif not sub["moved"]:
        # Sweep alternate rows, reserving column zero for the return leg.
        x, y = sub["x"], sub["y"]
        if x == 0:
            x, y = (0, y - 1) if y else (1, 0)
        elif y % 2 == 0:
            x, y = (x + 1, y) if x < len(board) - 1 else (x, y + 1)
        elif x > 1 or y == len(board) - 1:
            x -= 1
        else:
            y += 1
        move_spy(station, board, intel, x, y, unit)
    station[unit]["moved"] = False


def opposing(side):
    return {"host": "guest", "guest": "host", "player": "enemy", "enemy": "player"}[side]


def report_loss(state, side):
    station, board, _, intel = stations(state, side)
    if (
        "last" not in station.get("perks", [])
        or station["uses"].get("last")
        or not any(t["sunk"] for t in get_ships(state, side))
    ):
        return
    station["uses"]["last"] = 1
    contacts = [
        (x, y)
        for y, row in enumerate(board)
        for x, c in enumerate(row)
        if c and c.get("ship") and not c["hit"] and f"{x},{y}" not in intel
    ]
    if contacts:
        observe(board, intel, *random.choice(contacts))


def fire_basic(state, side, x, y):
    actor, board, fleet, intel = stations(state, side)
    result = strike_cell(board, fleet, x, y)
    if not result:
        return None
    perks = actor.get("perks", [])
    actor["bonus"] = (
        "hunter" in perks and not actor.get("bonus") and result in ("hit", "sunk") and not all_sunk(fleet)
    )
    if "optics" in perks and result == "miss" and actor["uses"].get("optics", 0) < 3:
        actor["uses"]["optics"] = actor["uses"].get("optics", 0) + 1
        choices = [
            (i, j)
            for i, j in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)]
            if in_bounds(i, j, len(board)) and not (board[j][i] or {}).get("hit") and f"{i},{j}" not in intel
        ]
        if choices:
            observe(board, intel, *random.choice(choices), water=True)
    return result


def special(state, side, action, x, y, unit=0):
    station, board, ships, intel = stations(state, side)
    if action == "spy":
        if type(unit) == int and (unit == 0 or (unit == 1 and "wolfpack" in station.get("perks", []))):
            move_spy(station, board, intel, x, y, "wing" if unit else "spy")
        return  # Free move; the ordinary attack still belongs to this player.
    if action == "seeker":
        cross = [(x, y), (x, y - 1), (x + 1, y), (x, y + 1), (x - 1, y)]
        contacts = [
            (i, j)
            for i, j in cross
            if in_bounds(i, j, len(board))
            and board[j][i]
            and board[j][i].get("ship")
            and not board[j][i].get("hit")
        ]
        if not contacts and "smart" in station.get("perks", []):
            contacts = [
                (i, j)
                for i, j in [(x, y - 2), (x + 2, y), (x, y + 2), (x - 2, y)]
                if in_bounds(i, j, len(board))
                and board[j][i]
                and board[j][i].get("ship")
                and not board[j][i]["hit"]
            ]
        strike_cell(board, ships, *(contacts[0] if contacts else (x, y)))
        for i, j in contacts[1:]:
            observe(board, intel, i, j)
        put_on_cooldown(state, side, action)
    else:
        if action == "range":
            if strike_cell(board, ships, x, y) is None:
                return
            observe(board, intel, x, y - 1, water=True)
        elif action == "flare":
            for i in (x, x + 1):
                for j in (y, y + 1):
                    observe(board, intel, i, j, water=True)
        uses = station.setdefault("uses", {})
        uses[action] = uses.get(action, 0) + 1
        ship_by_ability(state, side, action)["spent"] = uses[action] >= (
            2 if "reserve" in station.get("perks", []) else 1
        )
    if side == "enemy":
        return
    if state["mode"] == "solo":
        end_solo_action(state)
    else:
        end_player_action(state, side)


def get_ships(state, side):
    if state["mode"] == "pvp":
        return state["players"][side]["ships"]
    if side == "enemy":
        return state["enemy_ships"]
    return state["player_ships"]


def ship_by_ability(state, side, ability):
    ships = get_ships(state, side)
    if not ships:
        return None
    for ship in ships:
        if ship.get("ability") == ability:
            return ship
    return None


def can_use_ability(state, side, ability):
    ship = ship_by_ability(state, side, ability)
    return (
        ship
        and not ship["sunk"]
        and not ship.get("spent")
        and (state["debug"] or ship.get("cooldown", 0) <= 0)
    )


def put_on_cooldown(state, side, ability):
    if state["debug"]:
        return
    ship = ship_by_ability(state, side, ability)
    if ship:
        ship["cooldown"] = ship.get("max_cooldown", 0)
        if ability in PERKS["rapid"][1] and "rapid" in stations(state, side)[0].get("perks", []):
            ship["cooldown"] = max(2, ship["cooldown"] - 1)


def decrement_cooldowns(state, side):
    if state["debug"]:
        return
    ships = get_ships(state, side)
    if not ships:
        return
    for ship in ships:
        if not ship["sunk"] and ship.get("cooldown", 0) > 0:
            ship["cooldown"] -= 1


def all_sunk(ships):
    return all(ship["sunk"] for ship in ships)


def switch_turn(state):
    state["current_side"] = "guest" if state["current_side"] == "host" else "host"
    other = "Guest" if state["current_side"] == "guest" else "Host"
    state["status"] = f"{other}'s turn."


def end_player_action(state, side):
    if state["winner"]:
        return

    finish_patrol(state, side)
    state["players"][side]["double_tap_pending"] = 0
    decrement_cooldowns(state, side)
    state["action_mode"] = "basic"
    state["double_tap_pending"] = 0
    state["target_mode"] = None

    opponent = "guest" if side == "host" else "host"
    if all_sunk(state["players"][opponent]["ships"]):
        state["winner"] = side
        state["game_started"] = False
        winner_label = "Host" if side == "host" else "Guest"
        state["status"] = f"{winner_label} wins!"
        return

    switch_turn(state)


def cpu_target(state):
    # Aim only from confirmed shots and private intel. No access to hidden hulls.
    intel = state["enemy_intel"]
    n = state["board_size"]
    shots = set(state["computer_shots"])
    known = [tuple(map(int, k.split(","))) for k, v in intel.items() if v == "ship" and k not in shots]
    if known:
        return random.choice(known)
    queue = state["computer_target_queue"]
    while queue:
        x, y = queue.pop()
        key = f"{x},{y}"
        if key not in shots and intel.get(key) != "empty":
            return x, y
    free = [(x, y) for y in range(n) for x in range(n) if f"{x},{y}" not in shots]
    return random.choice([(x, y) for x, y in free if intel.get(f"{x},{y}") != "empty"] or free)


def cpu_attack(state, action, x, y):
    actor, board, ships, intel = stations(state, "enemy")
    size = len(board)
    if action == "basic":
        fire_basic(state, "enemy", x, y)
    elif action == "torpedo":
        direction = random.choice(
            [{"x": 1 if x < size // 2 else -1, "y": 0}, {"x": 0, "y": 1 if y < size // 2 else -1}]
        )
        torpedo_run(board, ships, x, y, direction, size, 6 if "extended" in actor.get("perks", []) else 4)
        put_on_cooldown(state, "enemy", action)
    elif action == "sonar":
        sonar(state, "enemy", x, y)
        put_on_cooldown(state, "enemy", action)
    elif action == "airstrike":
        area_strike(board, ships, x, y)
        put_on_cooldown(state, "enemy", action)
    elif action == "broadside":
        for i in range(3):
            strike_cell(board, ships, x + i * (1 if x < size // 2 else -1), y)
        put_on_cooldown(state, "enemy", action)
    elif action == "doubletap":
        strike_cell(board, ships, x, y)
        if not all_sunk(ships):
            state["computer_shots"].append(f"{x},{y}")
            tx, ty = cpu_target(state)
            state["computer_shots"].pop()
            strike_cell(board, ships, tx, ty)
        put_on_cooldown(state, "enemy", action)
    else:
        special(state, "enemy", action, x, y)
    shots = set(state["computer_shots"])
    hit = False
    for j, row in enumerate(board):
        for i, cell in enumerate(row):
            key = f"{i},{j}"
            if not cell or not cell.get("hit") or key in shots:
                continue
            state["computer_shots"].append(key)
            if cell.get("ship"):
                hit = True
                for a, b in [(i, j - 1), (i, j + 1), (i + 1, j), (i - 1, j)]:
                    if in_bounds(a, b, size):
                        state["computer_target_queue"].append([a, b])
    return hit


def computer_turn(state):
    if state["winner"]:
        return
    actor = state.setdefault("cpu", {})
    perks = actor.get("perks", [])
    turn = actor["turn"] = actor.get("turn", 0) + 1
    choices = []
    if turn > 1:
        for perk, abilities in [
            ("smart", ["seeker"]),
            ("extended", ["torpedo"]),
            ("reserve", ["range", "flare"]),
            ("rapid", PERKS["rapid"][1]),
            ("deep", ["sonar"]),
        ]:
            if perk in perks:
                choices.extend(abilities)
    action = next((a for a in choices if can_use_ability(state, "enemy", a)), "basic")
    hit = cpu_attack(state, action, *cpu_target(state))
    if actor.get("bonus"):
        cpu_attack(state, "basic", *cpu_target(state))
    tender = ship_by_ability(state, "enemy", "spy")
    if tender and not tender["sunk"] and "silent" in perks:
        for unit in ("spy", "wing"):
            sub = actor.get(unit)
            if not sub:
                continue
            x, y = sub["x"], sub["y"]
            n = state["board_size"]
            move_spy(
                actor,
                state["player_board"],
                state["enemy_intel"],
                x + (1 if x < n - 1 else -1),
                y + (1 if y < n - 1 else -1),
                unit,
            )
    finish_patrol(state, "enemy")
    report_loss(state, "player")
    decrement_cooldowns(state, "enemy")
    if all_sunk(state["player_ships"]):
        state.update(winner="computer", status="Computer wins! Your fleet is destroyed.", game_started=False)
        return
    state.update(player_turn=True, status="Computer hit your ship. Your turn." if hit else "Your turn.")


def handle_action(state, payload, side):
    if state["winner"]:
        return state

    if state["mode"] == "pvp":
        if not side:
            state["status"] = "Missing side parameter."
            return state
        if not state["game_started"]:
            state["status"] = "Waiting for opponent to join."
            return state
        if state["current_side"] != side:
            state["status"] = "Not your turn."
            return state
    else:
        if not state["game_started"]:
            return state
        if not state["player_turn"]:
            state["status"] = "Not your turn."
            return state

    action = payload.get("action", "basic")
    x = payload.get("x")
    y = payload.get("y")

    if type(x) is not int or type(y) is not int or not in_bounds(x, y, state["board_size"]):
        state["status"] = "Coordinates out of bounds."
        return state

    if state["mode"] == "solo" and state["target_mode"]:
        return state
    if state["mode"] == "pvp" and state["players"][side].get("target_mode"):
        return state

    actor = side if state["mode"] == "pvp" else "player"
    station = state["players"][side] if state["mode"] == "pvp" else state
    if station.get("bonus") and action != "basic":
        return state
    if station.get("double_tap_pending") == 1 and action != "doubletap":
        return state
    if action in ("seeker", "spy", "flare", "range"):
        if not can_use_ability(state, actor, action):
            return state
        special(state, actor, action, x, y, payload.get("unit", 0))
    elif action == "basic":
        result = fire_basic(state, actor, x, y)
        if result is None:
            return state
        if station["bonus"]:
            report_loss(state, opposing(actor))
            save_game(state["id"], state)
            return state
        if state["mode"] == "pvp":
            end_player_action(state, side)
        else:
            end_solo_action(state)

    elif action == "airstrike":
        if not can_use_ability(state, side if state["mode"] == "pvp" else "player", "airstrike"):
            return state
        if state["mode"] == "pvp":
            airstrike(state, side, x, y)
            put_on_cooldown(state, side, "airstrike")
            end_player_action(state, side)
        else:
            airstrike_solo(state, x, y)
            put_on_cooldown_solo(state, "airstrike")
            end_solo_action(state)

    elif action == "broadside":
        if not can_use_ability(state, side if state["mode"] == "pvp" else "player", "broadside"):
            return state
        if state["mode"] == "pvp":
            state["players"][side]["target_mode"] = {"ability": "broadside", "x": x, "y": y}
        else:
            state["target_mode"] = {"ability": "broadside", "x": x, "y": y}

    elif action == "sonar":
        if not can_use_ability(state, side if state["mode"] == "pvp" else "player", "sonar"):
            return state
        if state["mode"] == "pvp":
            sonar(state, side, x, y)
            put_on_cooldown(state, side, "sonar")
            end_player_action(state, side)
        else:
            sonar(state, "player", x, y)
            put_on_cooldown_solo(state, "sonar")
            end_solo_action(state)

    elif action == "torpedo":
        if not can_use_ability(state, side if state["mode"] == "pvp" else "player", "torpedo"):
            return state
        if state["mode"] == "pvp":
            state["players"][side]["target_mode"] = {"ability": "torpedo", "x": x, "y": y}
        else:
            state["target_mode"] = {"ability": "torpedo", "x": x, "y": y}

    elif action == "doubletap":
        if not can_use_ability(state, side if state["mode"] == "pvp" else "player", "doubletap"):
            return state
        if state["mode"] == "pvp":
            result = basic_strike(state, side, x, y)
            if result is None:
                return state
            state["players"][side]["double_tap_pending"] = (
                state["players"][side].get("double_tap_pending", 0) + 1
            )
            if state["players"][side]["double_tap_pending"] >= 2:
                put_on_cooldown(state, side, "doubletap")
                end_player_action(state, side)
            else:
                state["status"] = (
                    f"Double Tap: shot {state['players'][side]['double_tap_pending']}/2. Fire again."
                )
                if all_sunk(state["players"]["guest" if side == "host" else "host"]["ships"]):
                    state["winner"] = side
                    state["game_started"] = False
                    winner_label = "Host" if side == "host" else "Guest"
                    state["status"] = f"{winner_label} wins!"
        else:
            result = strike_cell(state["enemy_board"], state["enemy_ships"], x, y)
            if result is None:
                return state
            state["double_tap_pending"] += 1
            if state["double_tap_pending"] >= 2:
                put_on_cooldown_solo(state, "doubletap")
                end_solo_action(state)
            else:
                state["status"] = f"Double Tap: shot {state['double_tap_pending']}/2. Fire again."
                if all_sunk(state["enemy_ships"]):
                    state["winner"] = "player"
                    state["status"] = "You win! All enemy ships destroyed."
                    state["game_started"] = False

    report_loss(state, opposing(side if state["mode"] == "pvp" else "player"))
    if (
        state["mode"] == "solo"
        and not state["player_turn"]
        and state["game_started"]
        and not state["target_mode"]
    ):
        computer_turn(state)

    save_game(state["id"], state)
    return state


# Solo compatibility wrappers
def airstrike_solo(state, x, y):
    return airstrike(state, "player", x, y)


def area_strike(board, ships, x, y):
    results = [strike_cell(board, ships, x, y)]
    neighbors = [
        (a, b)
        for a, b in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
        if in_bounds(a, b, len(board)) and not (board[b][a] or {}).get("hit")
    ]
    for a, b in random.sample(neighbors, min(2, len(neighbors))):
        results.append(strike_cell(board, ships, a, b))
    return results


def put_on_cooldown_solo(state, ability):
    put_on_cooldown(state, "player", ability)


def end_solo_action(state):
    if state["winner"]:
        return
    finish_patrol(state, "player")
    decrement_cooldowns(state, "player")
    state["action_mode"] = "basic"
    state["double_tap_pending"] = 0
    state["target_mode"] = None

    if all_sunk(state["enemy_ships"]):
        state["winner"] = "player"
        state["status"] = "You win! All enemy ships destroyed."
        state["game_started"] = False
        return

    state["player_turn"] = False
    state["status"] = "Computer is thinking..."


def handle_direction(state, payload, side):
    if state["winner"]:
        return state

    if state["mode"] == "pvp":
        if not side:
            return state
        if not state["game_started"]:
            return state
        if state["current_side"] != side:
            return state
        target_mode = state["players"][side].get("target_mode")
        if not target_mode:
            return state
    else:
        if not state["game_started"] or not state["target_mode"]:
            return state
        target_mode = state["target_mode"]

    direction_name = payload.get("direction")
    directions = {
        "up": {"x": 0, "y": -1},
        "down": {"x": 0, "y": 1},
        "left": {"x": -1, "y": 0},
        "right": {"x": 1, "y": 0},
    }
    direction = directions.get(direction_name)
    if not direction:
        return state

    ability = target_mode["ability"]
    x, y = target_mode["x"], target_mode["y"]

    if ability == "broadside":
        if state["mode"] == "pvp":
            if not broadside(state, side, x, y, direction):
                state["status"] = "Broadside would leave the board. Choose another direction or target."
                save_game(state["id"], state)
                return state
            put_on_cooldown(state, side, "broadside")
        else:
            if not broadside_solo(state, x, y, direction):
                state["status"] = "Broadside would leave the board. Choose another direction or target."
                save_game(state["id"], state)
                return state
            put_on_cooldown_solo(state, "broadside")
    elif ability == "torpedo":
        if state["mode"] == "pvp":
            target = state["players"]["guest" if side == "host" else "host"]
            board, ships = target["board"], target["ships"]
        else:
            board, ships = state["enemy_board"], state["enemy_ships"]
        actor = stations(state, side or "player")[0]
        torpedo_run(
            board,
            ships,
            x,
            y,
            direction,
            state["board_size"],
            6 if "extended" in actor.get("perks", []) else 4,
        )
        put_on_cooldown(state, side if state["mode"] == "pvp" else "player", "torpedo")

    if state["mode"] == "pvp":
        state["players"][side]["target_mode"] = None
        end_player_action(state, side)
    else:
        state["target_mode"] = None
        end_solo_action(state)

    report_loss(state, opposing(side if state["mode"] == "pvp" else "player"))
    if state["mode"] == "solo" and not state["player_turn"] and state["game_started"]:
        computer_turn(state)

    save_game(state["id"], state)
    return state


def broadside_solo(state, x, y, direction):
    dx, dy = direction["x"], direction["y"]
    for i in range(3):
        nx, ny = x + dx * i, y + dy * i
        if not in_bounds(nx, ny, state["board_size"]):
            return False
    for i in range(3):
        nx, ny = x + dx * i, y + dy * i
        strike_cell(state["enemy_board"], state["enemy_ships"], nx, ny)
    return True


def sanitize_state(state, side=None):
    """Return a clean copy for the frontend. Hides enemy ship positions."""
    out = {
        "id": state["id"],
        "mode": state["mode"],
        "board_size": state["board_size"],
        "debug": state["debug"],
        "game_started": state["game_started"],
        "winner": state["winner"],
        "status": state["status"],
    }

    if state["mode"] == "pvp":
        if state.get("matched"):
            out.update(
                matched=True,
                closed=state["closed"],
                names={k: v["name"] for k, v in state["players"].items()},
                chat=state["chat"],
            )
        out["current_side"] = state["current_side"]
        out["your_side"] = side
        out["guest_accessed_at"] = state.get("guest_accessed_at")
        out["guest_ready"] = state.get("guest_ready", False)
        out["players_ready"] = {
            "host": state["players"]["host"]["joined"],
            "guest": state["players"]["guest"]["joined"],
        }
        if not side:
            return out

        opponent = "guest" if side == "host" else "host"
        out["your_board"] = state["players"][side]["board"] or create_empty_board(state["board_size"])
        out["your_ships"] = state["players"][side]["ships"] or []
        out["your_intel"] = state["players"][side]["intel"]
        opponent_board = state["players"][opponent]["board"]
        out["enemy_board"] = (
            (opponent_board if state["debug"] else scrub_board(opponent_board))
            if opponent_board
            else create_empty_board(state["board_size"])
        )
        out["enemy_ships"] = state["players"][opponent]["ships"] or []
        out["target_mode"] = state["players"][side].get("target_mode")
        out["double_tap_pending"] = state["players"][side].get("double_tap_pending", 0)
        out["is_your_turn"] = state["current_side"] == side and state["game_started"]
    else:
        out["game_started"] = state["game_started"]
        out["player_turn"] = state["player_turn"]
        out["action_mode"] = state["action_mode"]
        out["double_tap_pending"] = state["double_tap_pending"]
        out["target_mode"] = state["target_mode"]
        out["player_board"] = state["player_board"]
        out["enemy_board"] = scrub_board(state["enemy_board"]) if not state["debug"] else state["enemy_board"]
        out["player_ships"] = state["player_ships"]
        out["enemy_ships"] = state["enemy_ships"]
        out["player_intel"] = state["player_intel"]

    station = state["players"][side] if state["mode"] == "pvp" else state
    tender = ship_by_ability(state, side or "player", "spy")
    out["spy"] = station.get("spy") if tender and not tender["sunk"] else None
    if state.get("matched") and not state["game_started"] and not state["winner"]:
        out["enemy_ships"] = []
    out["perks"] = station.get("perks", [])
    out["uses"] = station.get("uses", {})
    out["bonus"] = station.get("bonus", False)
    out["wing"] = station.get("wing") if tender and not tender["sunk"] else None
    if not state["debug"] and not state["winner"]:
        # No coordinates, class list, cooldowns or private reconnaissance under fog.
        out["enemy_ships"] = [{"hits": t["hits"], "sunk": t["sunk"]} for t in out["enemy_ships"]]
    elif state.get("matched") or state.get("cpu") or any("key" in p for p in state["players"].values()):
        out["enemy_ships"] = [
            {k: t[k] for k in ("name", "size", "cells", "hits", "sunk")} for t in out["enemy_ships"]
        ]
    return out


def scrub_board(board):
    """Return board with unhit ship cells hidden (set to None)."""
    return [
        [None if (cell and cell.get("ship") and not cell.get("hit")) else cell for cell in row]
        for row in board
    ]


def send_json(conn, status_code, data):
    body = json.dumps(data).encode()
    headers = (
        f"HTTP/1.1 {status_code}\r\n"
        "Cache-Control: private, no-store\r\n"
        "Content-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode()
    conn.sendall(headers + body)


def send_error(conn, status_code, message):
    send_json(conn, status_code, {"error": message})


def parse_request(conn):
    data = b""
    while True:
        chunk = conn.recv(4096)
        if not chunk:
            break
        data += chunk
        if b"\r\n\r\n" in data:
            break
    if not data:
        return None, None, None, None
    header_lines = data.split(b"\r\n")
    first = header_lines[0].decode().split()
    if len(first) < 3:
        return None, None, None, None
    method, path, _ = first[0], first[1], first[2]

    headers = {}
    for line in header_lines[1:]:
        if line == b"":
            break
        try:
            k, v = line.decode().split(":", 1)
            headers[k.strip().lower()] = v.strip()
        except ValueError:
            continue

    body = b""
    content_length = int(headers.get("content-length", "0"))
    if content_length > 0:
        body = data.split(b"\r\n\r\n", 1)[1]
        while len(body) < content_length:
            chunk = conn.recv(4096)
            if not chunk:
                break
            body += chunk

    return method, path, body, headers.get("x-seat", "")


# Single socket worker serializes pairing and fleet commits. Tickets are private
# bearer values, never in the URL. Only paired games are written to disk.
TICKETS = {}


def clean_text(value, limit):
    if not isinstance(value, str) or not value.isprintable():
        return ""
    value = value.strip()
    return value if len(value) <= limit else ""


def search_match(data):
    ticket = data.get("ticket")
    size = data.get("board_size")
    name = clean_text(data.get("name"), 20)
    if (
        not isinstance(ticket, str)
        or not re.fullmatch("[a-f0-9]{48}", ticket)
        or type(size) != int
        or size not in CAPACITY
        or not name
    ):
        return 400, {"error": "Enter a name (1–20 characters) and choose a chart."}
    now = time.monotonic()
    for k in list(TICKETS):
        if now > TICKETS[k]["expires"]:
            del TICKETS[k]
    entry = TICKETS.get(ticket)
    if not entry and len(TICKETS) >= 500:
        return 429, {"error": "Queue full. Please retry shortly."}
    if data.get("cancel"):
        if entry and entry.get("game"):
            state = load_game(entry["game"])
            if state and not state["game_started"] and not state["winner"]:
                state["closed"] = True
                save_game(state["id"], state)
        TICKETS[ticket] = {"cancelled": True, "expires": now + 25}
        return 200, {"phase": "cancelled"}
    if entry and entry.get("cancelled"):
        return 200, {"phase": "cancelled"}
    if not entry:
        entry = TICKETS[ticket] = {"name": name, "size": size}
    if not entry.get("game"):
        entry["expires"] = now + 18
        rival = next(
            (
                v
                for v in TICKETS.values()
                if v is not entry and v.get("size") == entry["size"] and not v.get("game")
            ),
            None,
        )
        if not rival:
            return 200, {"phase": "search"}
        state = new_game("pvp", board_size=entry["size"], matched=True)
        state.update(matched=True, chat=[], closed=False, status="Build your fleet.")
        for side, slot in [("host", rival), ("guest", entry)]:
            state["players"][side].update(key=secrets.token_urlsafe(32), name=slot["name"])
            slot.update(game=state["id"], side=side, expires=now + 120)
        save_game(state["id"], state)
    state = load_game(entry["game"])
    side = entry["side"]
    if not state or state.get("closed"):
        return 200, {"phase": "cancelled"}
    return 200, {
        "phase": "paired",
        "seat": state["players"][side]["key"],
        "game": sanitize_state(state, side),
    }


def match_update(state, side, op, data):
    actor = state["players"][side]
    if state.get("closed") or state["winner"]:
        return 409, {"error": "Match closed."}
    if op == "chat":
        text = clean_text(data.get("text"), 240)
        if not text:
            return 400, {"error": "Enter a message of up to 240 characters."}
        now = time.time()
        if now - actor.get("said", 0) < 0.6:
            return 429, {"error": "Pause a moment before sending."}
        actor["said"] = now
        seq = state["chat"][-1]["seq"] + 1 if state["chat"] else 1
        state["chat"] = (state["chat"] + [dict(seq=seq, side=side, text=text)])[-60:]
    elif state["game_started"]:
        return 409, {"error": "Battle underway."}
    elif op == "leave":
        state["closed"] = True
    elif op == "ready":
        if actor["joined"]:
            return 409, {"error": "Fleet already locked."}
        board = data.get("player_board")
        perks = data.get("perks", [])
        if not valid_fleet(board, state["board_size"]):
            return 400, {"error": "Check fleet and spacing."}
        ships = extract_ships(board)
        if not valid_perks(perks, ships):
            return 400, {"error": "Check doctrine and hull requirements."}
        actor.update(board=board, ships=ships, joined=True)
        equip(actor, perks)
        if all(p["joined"] for p in state["players"].values()):
            state.update(game_started=True, guest_ready=True, status="Battle stations.")
    save_game(state["id"], state)
    if op == "chat":
        return 200, {"chat": state["chat"]}
    return 200, {"game": sanitize_state(state, side)}


def route(method, path, body, seat=""):
    side = None
    if "?" in path:
        path, query = path.split("?", 1)
        params = {k: v for k, v in (p.split("=", 1) for p in query.split("&") if "=" in p)}
        side = params.get("side")

    if side not in (None, "host", "guest"):
        return 400, {"error": "Invalid side"}
    if method == "POST":
        try:
            data = json.loads(body or "{}")
        except (UnicodeError, ValueError):
            return 400, {"error": "Invalid body"}
        if not isinstance(data, dict):
            return 400, {"error": "Invalid body"}
        if path == "/api/games/match":
            return search_match(data)
    # Authenticate the same game object that the route will read or mutate.
    if path.startswith("/api/games/"):
        parts = path.split("/")
        if len(parts) != (4 if method == "GET" else 5) or not re.fullmatch("[a-f0-9]{8}", parts[3]):
            return 404, {"error": "Game not found"}
        game = load_game(parts[3])
        if not game:
            return 404, {"error": "Game not found"}
        if game["mode"] == "pvp":
            if game.get("matched") and not side:
                return 403, {"error": "Seat required"}
            key = game["players"].get(side, {}).get("key")
            if key and (not seat.isascii() or not secrets.compare_digest(key, seat)):
                return 403, {"error": "Use your original browser"}
            if game.get("matched") and method == "POST" and parts[-1] in ("leave", "ready", "chat"):
                return match_update(game, side, parts[-1], data)
            if game.get("matched") and parts[-1] in ("join", "access"):
                return 403, {"error": "Match reserved"}
    if method == "POST" and path == "/api/games":
        payload = data
        if not isinstance(payload, dict):
            return 400, {"error": "Invalid match"}
        size = payload.get("board_size", BOARD_SIZE)
        if type(size) is not int or size not in CAPACITY:
            return 400, {"error": "Choose a 16 or 24 square board."}
        if ("player_board" in payload or payload.get("mode") == "pvp") and not valid_fleet(
            payload.get("player_board"), size
        ):
            return 400, {"error": "Invalid fleet. Check tile budget and spacing."}
        mode = payload.get("mode", "solo")
        if mode not in ("solo", "pvp"):
            return 400, {"error": "Invalid mode"}
        if mode == "pvp" and payload.get("debug"):
            return 400, {"error": "Debug mode is not available in PvP."}
        if mode == "pvp":
            side = "host"
        if "perks" in payload and not isinstance(payload["perks"], list):
            return 400, {"error": "Invalid doctrine"}
        state = new_game(
            mode=mode,
            debug=payload.get("debug", False),
            board_size=payload.get("board_size", BOARD_SIZE),
            player_board_input=payload.get("player_board"),
            perks=payload.get("perks"),
        )
        if not state:
            return 400, {"error": "Invalid doctrine"}
        return 200, {"game": sanitize_state(state, side), "seat": state["players"]["host"].get("key")}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/join"):
        state = game
        if state["mode"] != "pvp":
            return 400, {"error": "Not a PvP game"}
        if state["players"]["guest"]["joined"]:
            return 400, {"error": "Guest already joined"}
        payload = data
        guest_board = payload.get("player_board") if isinstance(payload, dict) else None
        if not valid_fleet(guest_board, state["board_size"]):
            return 400, {"error": "Invalid guest fleet. Check tile budget and spacing."}
        state["players"]["guest"]["board"] = guest_board
        state["players"]["guest"]["ships"] = extract_ships(guest_board)
        guest = state["players"]["guest"]
        if not valid_perks(payload.get("perks", []), guest["ships"]):
            return 400, {"error": "Invalid doctrine"}
        equip(guest, payload.get("perks"))
        if "perks" in payload:
            guest["key"] = secrets.token_urlsafe(32)
        state["players"]["guest"]["joined"] = True
        state["guest_ready"] = True
        if state["players"]["host"]["joined"]:
            state["game_started"] = True
            state["status"] = "Host's turn."
        save_game(state["id"], state)
        return 200, {"game": sanitize_state(state, "guest"), "seat": guest.get("key")}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/access"):
        state = game
        if state["mode"] != "pvp":
            return 400, {"error": "Not a PvP game"}
        if not state.get("guest_accessed_at"):
            state["guest_accessed_at"] = time.time()
            save_game(state["id"], state)
        return 200, {"game": sanitize_state(state, side)}

    if method == "GET" and path.startswith("/api/games/"):
        state = game
        return 200, {"game": sanitize_state(state, side)}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/action"):
        state = game
        payload = data
        state = handle_action(state, payload, side)
        return 200, {"game": sanitize_state(state, side)}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/direction"):
        state = game
        payload = data
        state = handle_direction(state, payload, side)
        return 200, {"game": sanitize_state(state, side)}

    return 404, {"error": "Not found"}


def main():
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    if SOCKET_PATH.exists():
        SOCKET_PATH.unlink()

    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(str(SOCKET_PATH))
    server.listen(128)
    os.chmod(SOCKET_PATH, 0o666)

    while True:
        conn = None
        try:
            conn, _ = server.accept()
            with conn:
                method, path, body, seat = parse_request(conn)
                if method is None:
                    continue
                status, response = route(method, path, body, seat)
                send_json(conn, status, response)
        except Exception as e:
            print(f"Error: {e}", file=sys.stderr)
            if conn is not None:
                try:
                    send_json(conn, 500, {"error": "Internal server error"})
                except Exception:
                    pass


if __name__ == "__main__":
    main()
