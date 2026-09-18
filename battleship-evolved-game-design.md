# Battleship: Evolved — Full Game Design Document

A tactical reimagining of classic Battleship where every ship carries a unique weapon or skill. Same fleet, same core hit/sink logic, much bigger battlefield.

---

## 1. Overview

- **Players**: 2
- **Grid size**: 24x24 per player (each player has their own hidden grid)
- **Fleet**: Standard 5-ship fleet, unchanged sizes
- **Turn structure**: One action per turn, alternating players
- **Win condition**: Sink all 5 of the opponent's ships first

### Why 24x24

At 24x24 (576 cells), the largest ship (Carrier, 5 cells) covers less than 1% of the board. This makes pure guessing extremely inefficient and rewards players who use information abilities (Sonar Ping) and area weapons (Airstrike, Broadside) intelligently. It also gives misdirection abilities (Ghost Wake) real room to work, since a wasted turn on a big board is a much bigger tempo loss than on a 10x10 board.

---

## 2. Fleet

| Ship | Size (cells) | Count |
|---|---|---|
| Carrier | 5 | 1 |
| Battleship | 4 | 1 |
| Cruiser | 3 | 1 |
| Submarine | 3 | 1 |
| Destroyer | 2 | 1 |

**Placement rules**:
- Ships are placed horizontally or vertically (diagonal placement optional, see Section 7).
- Ships cannot overlap.
- Ships cannot touch each other (no shared edges), keeping the classic "clear water" rule between hulls — optional to relax for advanced play.

---

## 3. Turn Structure

Each turn, the active player chooses exactly one action:

1. **Basic Strike** — fire at a single cell. No cooldown, always available.
2. **Ability Strike** — use the unique weapon of one of your still-afloat ships, if that ship's ability is off cooldown.

After the action resolves (hit/miss/reveal/erase), the turn passes to the opponent. There is no "extra turn on hit" — this keeps pacing predictable despite the larger grid.

**Ability loss on sinking**: The moment a ship is sunk, its ability is permanently lost. This makes protecting your ability ships a real strategic layer, not just a race to sink cells.

---

## 4. Ship Abilities

| Ship | Weapon | Effect | Cooldown |
|---|---|---|---|
| Carrier (5) | **Airstrike** | Hit a chosen cell, then splash damage to 2 additional random cells orthogonally adjacent to it | 4 turns |
| Battleship (4) | **Broadside** | Hit 3 contiguous cells in a straight line (horizontal or vertical), chosen by the player | 4 turns |
| Cruiser (3) | **Sonar Ping** | Reveal the true hit/miss/empty status of every cell in a 3x3 area (no damage dealt) | 3 turns |
| Submarine (3) | **Torpedo Run** | Fire in a straight line up to 4 cells; the shot stops and deals damage on the first ship cell it contacts | 3 turns |
| Destroyer (2) | **Double Tap** | Fire two separate single-cell basic shots in the same turn | 5 turns |
| Any one ship (player's choice at setup) | **Ghost Wake** (replaces that ship's ability) | Erase a "miss" marker the enemy has already recorded on your board, hiding that cell's tested status | 3 turns |

### Notes on Ghost Wake

- **Best fit**: Submarine or Cruiser, thematically tied to stealth/misdirection rather than raw damage.
- **Restriction**: Can only erase confirmed **misses**, never hits — a hit can never be "un-revealed," since that would break the sinking logic.
- **Decay window**: Only misses recorded within the last 4 turns can be erased. This prevents late-game "board laundering" where a player quietly clears the entire miss history.
- **Tell**: When Ghost Wake is used, the opponent receives a vague notification ("enemy disturbance detected") with no location, so misdirection is a known risk but not a guaranteed win.
- **Sonar overrides it**: If the opponent later Sonar Pings a Ghost-Waked cell, it always reveals the true state (miss). Intel abilities beat misdirection abilities by design.

---

## 5. Cooldown System

- Cooldowns are tracked **per ship**, not globally. A player can only have one ability on cooldown per ship at a time.
- Cooldown counts down by 1 at the end of each of the player's own turns (not the opponent's), so a 3-turn cooldown means "wait 3 of your own turns before using it again."
- Sunk ships permanently lose their ability slot — the cooldown becomes irrelevant.

**Optional variant — Energy Charge instead of Cooldown**: Replace fixed cooldowns with an energy meter that fills by 1 per turn a player does *not* use that ability. Abilities cost a fixed energy amount (e.g., Airstrike costs 3). This adds a "save up vs. spend now" resource decision layer for more advanced play groups.

---

## 6. Damage & Sinking

- A cell hit by any weapon (basic or ability) is marked as **hit** if it contains a ship segment, or **miss** if empty.
- A ship is **sunk** once every one of its cells has been marked hit.
- Splash and line abilities (Airstrike, Broadside, Torpedo Run) can accidentally reveal or damage ships the player wasn't targeting — this is intentional and creates a bluffing layer, since defensive players may cluster ship placement near likely bait cells to intentionally absorb AoE waste.

---

## 7. Optional Advanced Rules

- **Diagonal Placement**: Allow ships to be placed diagonally on the 24x24 grid, increasing placement variety and forcing new search heuristics for area weapons.
- **Fog of War Display**: Only show confirmed hit/miss/sunk status to the opponent — never show "near miss" hints — so Sonar Ping's information becomes a genuinely valuable resource rather than a redundant convenience.
- **Ability Reassignment**: Before the match starts, each player may secretly reassign which ship carries which ability (keeping one ability per ship, no duplicates), adding a bluffing meta layer where players must scout which ship is which by behavior.
- **Last Ship Buff**: When a player is reduced to their final surviving ship, that ship's ability cooldown is halved, preventing slow, grindy end-games on the larger board.
- **Asymmetric Fleets**: For variety, allow players to draft their 5 abilities from a larger pool (e.g., 8-10 total designs) rather than a fixed 1-to-1 ship-to-ability mapping, so no two games play identically.

---

## 8. Suggested Build Scope for Hermes Agent

For an initial prototype, scope the build to:

1. Dual 24x24 grid state (per player), each cell tracked as `empty | ship | hit | miss`.
2. Standard fleet placement validation (no overlap, no touching, in-bounds).
3. Turn engine: single action per turn, alternating players.
4. Ability engine: per-ship ability definitions, cooldown counters, and effect resolution (single-cell, splash, line, area-reveal, erase).
5. Win-condition check: all 5 ships sunk.

Once that core loop is stable, layer in Fog of War, Ability Reassignment, and Energy Charge as follow-up milestones rather than building them into the first pass.
