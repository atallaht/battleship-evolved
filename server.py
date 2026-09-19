#!/usr/bin/env python3
"""
Battleship: Evolved — authoritative backend.
Supports solo vs computer and two-player (symmetric) modes.
Serves via Unix socket. Stores games as JSON in ./sessions/.
"""

import json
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
]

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
    with open(path, "w") as f:
        json.dump(state, f)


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


def randomize_board(size=BOARD_SIZE):
    board = create_empty_board(size)
    ships = []
    for ship_type in SHIP_TYPES:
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
            return randomize_board(size)
    return board, ships


def new_game(mode="solo", debug=False, board_size=BOARD_SIZE, player_board_input=None):
    game_id = str(uuid.uuid4())[:8]
    state = {
        "id": game_id,
        "mode": mode,
        "board_size": board_size,
        "debug": debug,
        "game_started": False,
        "winner": None,
        "status": "Waiting for opponent." if mode == "pvp" else "Your turn. Click the enemy board to fire, or select an ability.",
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
        enemy_board, enemy_ships = randomize_board(board_size)
        state["player_board"] = player_board
        state["player_ships"] = player_ships
        state["enemy_board"] = enemy_board
        state["enemy_ships"] = enemy_ships
        state["player_intel"] = {}
        state["enemy_intel"] = {}
        state["game_started"] = True
        state["status"] = "Your turn. Click the enemy board to fire, or select an ability."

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
        out.append({
            "name": name,
            "size": size,
            "ability": spec.get("ability"),
            "max_cooldown": spec.get("cooldown", 0),
            "cells": sorted(data["cells"]),
            "hits": 0,
            "sunk": False,
            "cooldown": 0,
        })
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
    opponent = "guest" if side == "host" else "host"
    board = state["players"][opponent]["board"]
    ships = state["players"][opponent]["ships"]
    results = []
    results.append(strike_cell(board, ships, x, y))
    neighbors = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
    random.shuffle(neighbors)
    picked = 0
    for nx, ny in neighbors:
        if picked >= 2:
            break
        if not in_bounds(nx, ny, state["board_size"]):
            continue
        cell = board_at(board, nx, ny)
        if cell and cell.get("hit"):
            continue
        results.append(strike_cell(board, ships, nx, ny))
        picked += 1
    return results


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


def torpedo_run(state, side, x, y, direction):
    opponent = "guest" if side == "host" else "host"
    board = state["players"][opponent]["board"]
    ships = state["players"][opponent]["ships"]
    dx, dy = direction["x"], direction["y"]
    for i in range(4):
        nx, ny = x + dx * i, y + dy * i
        if not in_bounds(nx, ny, state["board_size"]):
            if i > 0:
                px, py = x + dx * (i - 1), y + dy * (i - 1)
                cell = board_at(board, px, py)
                if cell is None:
                    set_board(board, px, py, {"hit": True})
            return
        cell = board_at(board, nx, ny)
        if cell and cell.get("ship") and not cell.get("hit"):
            strike_cell(board, ships, nx, ny)
            return
    ex, ey = x + dx * 3, y + dy * 3
    if in_bounds(ex, ey, state["board_size"]):
        cell = board_at(board, ex, ey)
        if cell is None:
            set_board(board, ex, ey, {"hit": True})


def sonar(state, side, x, y):
    if state["mode"] == "pvp":
        opponent = "guest" if side == "host" else "host"
        target_board = state["players"][opponent]["board"]
        intel = state["players"][side]["intel"]
    else:
        target_board = state["enemy_board"]
        intel = state["player_intel"]
    for dy in range(-1, 2):
        for dx in range(-1, 2):
            nx, ny = x + dx, y + dy
            if not in_bounds(nx, ny, state["board_size"]):
                continue
            cell = board_at(target_board, nx, ny)
            key = f"{nx},{ny}"
            if cell and cell.get("ship") and not cell.get("hit"):
                intel[key] = "ship"
            elif cell is None or (cell and not cell.get("ship") and not cell.get("hit")):
                intel[key] = "empty"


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
    return ship and not ship["sunk"] and (state["debug"] or ship.get("cooldown", 0) <= 0)


def put_on_cooldown(state, side, ability):
    if state["debug"]:
        return
    ship = ship_by_ability(state, side, ability)
    if ship:
        ship["cooldown"] = ship.get("max_cooldown", 0)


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


def computer_turn(state):
    if state["winner"]:
        return

    shots = state["computer_shots"]
    queue = state["computer_target_queue"]

    x, y = None, None
    while queue:
        candidate = queue.pop()
        key = f"{candidate[0]},{candidate[1]}"
        if key not in shots:
            x, y = candidate
            break

    if x is None:
        while True:
            x, y = random.randrange(state["board_size"]), random.randrange(state["board_size"])
            key = f"{x},{y}"
            if key not in shots:
                break

    shots.append(f"{x},{y}")
    result = strike_cell(state["player_board"], state["player_ships"], x, y)

    if result == "hit":
        for d in [(0, -1), (0, 1), (-1, 0), (1, 0)]:
            nx, ny = x + d[0], y + d[1]
            key = f"{nx},{ny}"
            if in_bounds(nx, ny, state["board_size"]) and key not in shots:
                queue.append([nx, ny])

    if result == "sunk":
        state["computer_target_queue"] = []

    decrement_cooldowns(state, "enemy")

    if all_sunk(state["player_ships"]):
        state["winner"] = "computer"
        state["status"] = "Computer wins! Your fleet is destroyed."
        state["game_started"] = False
        return

    if result == "miss":
        state["player_turn"] = True
        state["status"] = "Computer missed. Your turn."
    else:
        state["status"] = f"Computer {result} your ship. Your turn."
        state["player_turn"] = True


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

    if not isinstance(x, int) or not isinstance(y, int) or not in_bounds(x, y, state["board_size"]):
        state["status"] = "Coordinates out of bounds."
        return state

    if state["mode"] == "solo" and state["target_mode"]:
        return state
    if state["mode"] == "pvp" and state["players"][side].get("target_mode"):
        return state

    if action == "basic":
        if state["mode"] == "pvp":
            result = basic_strike(state, side, x, y)
        else:
            result = strike_cell(state["enemy_board"], state["enemy_ships"], x, y)
        if result is None:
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
            state["players"][side]["double_tap_pending"] = state["players"][side].get("double_tap_pending", 0) + 1
            if state["players"][side]["double_tap_pending"] >= 2:
                put_on_cooldown(state, side, "doubletap")
                end_player_action(state, side)
            else:
                state["status"] = f"Double Tap: shot {state['players'][side]['double_tap_pending']}/2. Fire again."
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

    if state["mode"] == "solo" and not state["player_turn"] and state["game_started"] and not state["target_mode"]:
        computer_turn(state)

    save_game(state["id"], state)
    return state


# Solo compatibility wrappers
def airstrike_solo(state, x, y):
    results = []
    results.append(strike_cell(state["enemy_board"], state["enemy_ships"], x, y))
    neighbors = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
    random.shuffle(neighbors)
    picked = 0
    for nx, ny in neighbors:
        if picked >= 2:
            break
        if not in_bounds(nx, ny, state["board_size"]):
            continue
        cell = board_at(state["enemy_board"], nx, ny)
        if cell and cell.get("hit"):
            continue
        results.append(strike_cell(state["enemy_board"], state["enemy_ships"], nx, ny))
        picked += 1
    return results


def put_on_cooldown_solo(state, ability):
    put_on_cooldown(state, "player", ability)


def end_solo_action(state):
    if state["winner"]:
        return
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
            torpedo_run(state, side, x, y, direction)
            put_on_cooldown(state, side, "torpedo")
        else:
            torpedo_run_solo(state, x, y, direction)
            put_on_cooldown_solo(state, "torpedo")

    if state["mode"] == "pvp":
        state["players"][side]["target_mode"] = None
        end_player_action(state, side)
    else:
        state["target_mode"] = None
        end_solo_action(state)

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


def torpedo_run_solo(state, x, y, direction):
    dx, dy = direction["x"], direction["y"]
    for i in range(4):
        nx, ny = x + dx * i, y + dy * i
        if not in_bounds(nx, ny, state["board_size"]):
            if i > 0:
                px, py = x + dx * (i - 1), y + dy * (i - 1)
                cell = board_at(state["enemy_board"], px, py)
                if cell is None:
                    set_board(state["enemy_board"], px, py, {"hit": True})
            return
        cell = board_at(state["enemy_board"], nx, ny)
        if cell and cell.get("ship") and not cell.get("hit"):
            strike_cell(state["enemy_board"], state["enemy_ships"], nx, ny)
            return
    ex, ey = x + dx * 3, y + dy * 3
    if in_bounds(ex, ey, state["board_size"]):
        cell = board_at(state["enemy_board"], ex, ey)
        if cell is None:
            set_board(state["enemy_board"], ex, ey, {"hit": True})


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
        out["enemy_board"] = (opponent_board if state["debug"] else scrub_board(opponent_board)) if opponent_board else create_empty_board(state["board_size"])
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

    return out


def scrub_board(board):
    """Return board with unhit ship cells hidden (set to None)."""
    return [[None if (cell and cell.get("ship") and not cell.get("hit")) else cell for cell in row] for row in board]


def send_json(conn, status_code, data):
    body = json.dumps(data).encode()
    headers = (
        f"HTTP/1.1 {status_code}\r\n"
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
        return None, None, None
    header_lines = data.split(b"\r\n")
    first = header_lines[0].decode().split()
    if len(first) < 3:
        return None, None, None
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

    return method, path, body


def route(method, path, body):
    side = None
    if "?" in path:
        path, query = path.split("?", 1)
        params = {k: v for k, v in (p.split("=") for p in query.split("&") if "=" in p)}
        side = params.get("side")

    if method == "POST" and path == "/api/games":
        try:
            payload = json.loads(body or "{}")
        except json.JSONDecodeError:
            payload = {}
        mode = payload.get("mode", "solo")
        if mode not in ("solo", "pvp"):
            return 400, {"error": "Invalid mode"}
        if mode == "pvp" and payload.get("debug"):
            return 400, {"error": "Debug mode is not available in PvP."}
        if mode == "pvp" and not side:
            side = "host"
        state = new_game(
            mode=mode,
            debug=payload.get("debug", False),
            board_size=payload.get("board_size", BOARD_SIZE),
            player_board_input=payload.get("player_board"),
        )
        return 200, {"game": sanitize_state(state, side)}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/join"):
        game_id = path.split("/")[-2]
        state = load_game(game_id)
        if not state:
            return 404, {"error": "Game not found"}
        if state["mode"] != "pvp":
            return 400, {"error": "Not a PvP game"}
        if state["players"]["guest"]["joined"]:
            return 400, {"error": "Guest already joined"}
        try:
            payload = json.loads(body or "{}")
        except json.JSONDecodeError:
            return 400, {"error": "Invalid JSON"}
        guest_board = payload.get("player_board")
        if not guest_board:
            return 400, {"error": "Missing guest board"}
        state["players"]["guest"]["board"] = guest_board
        state["players"]["guest"]["ships"] = extract_ships(guest_board)
        state["players"]["guest"]["joined"] = True
        state["guest_ready"] = True
        if state["players"]["host"]["joined"]:
            state["game_started"] = True
            state["status"] = "Host's turn."
        save_game(game_id, state)
        return 200, {"game": sanitize_state(state, "guest")}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/access"):
        game_id = path.split("/")[-2]
        state = load_game(game_id)
        if not state:
            return 404, {"error": "Game not found"}
        if state["mode"] != "pvp":
            return 400, {"error": "Not a PvP game"}
        if not state.get("guest_accessed_at"):
            state["guest_accessed_at"] = time.time()
            save_game(game_id, state)
        return 200, {"game": sanitize_state(state, side)}

    if method == "GET" and path.startswith("/api/games/"):
        game_id = path.split("/")[-1]
        state = load_game(game_id)
        if not state:
            return 404, {"error": "Game not found"}
        return 200, {"game": sanitize_state(state, side)}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/action"):
        game_id = path.split("/")[-2]
        state = load_game(game_id)
        if not state:
            return 404, {"error": "Game not found"}
        try:
            payload = json.loads(body or "{}")
        except json.JSONDecodeError:
            return 400, {"error": "Invalid JSON"}
        state = handle_action(state, payload, side)
        return 200, {"game": sanitize_state(state, side)}

    if method == "POST" and path.startswith("/api/games/") and path.endswith("/direction"):
        game_id = path.split("/")[-2]
        state = load_game(game_id)
        if not state:
            return 404, {"error": "Game not found"}
        try:
            payload = json.loads(body or "{}")
        except json.JSONDecodeError:
            return 400, {"error": "Invalid JSON"}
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
                method, path, body = parse_request(conn)
                if method is None:
                    continue
                status, response = route(method, path, body)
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
