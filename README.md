# Battleship: Evolved

A turn-based naval strategy game for one or two players. Trade a carrier for a missile frigate and a spy sub, then hunt a hidden fleet. Play against the computer or match with another captain.

**Python standard library · JavaScript · Canvas 2D · SVG · Playwright**

**[Run locally](#run-locally) · [Code tour](#code-worth-a-look) · [Engineering walkthrough](docs/engineering.md) · [Game rules](battleship-evolved-game-design.md) · [Tests](#tests) · [Mobile view](docs/images/mobile.webp)**

![Mid-match: a damaged fleet on the left and an airstrike aimed at E3 on the right. Orange diamonds mark sonar contacts.](docs/images/battle.webp)

## Run locally

From the project directory with Python 3.11 or newer:

```sh
python3 demo.py
```

On Windows, use `py -3 demo.py`. Open the address printed in the terminal. No package install, account, database or build step. The demo runs on your computer and discards its saves when you stop it with Ctrl+C.

- **Solo:** Choose **Recon fleet → Start Game**. Launch **Spy Sub** on enemy waters, then fire **Seeker** on the same turn. Try aiming one square off a known contact.
- **Two players:** Open the same address in two browser profiles. Select **Multiplayer**, pick different names and the same board size, then search. Build in private after matching. Both captains must select **Ready**.

## Code worth a look

| Question | Implementation | Evidence |
| --- | --- | --- |
| What stops a player from inspecting the opponent’s fleet? | [Seat checks](server.py#L1310) and [per-player responses](server.py#L1042) | [Two players through victory](tests/test_doctrine.py#L225) · [Hull visibility](tests/hulls.test.cjs) |
| Why doesn’t a flame give away a hit before the missile lands? | [Canvas clock](ordnance.js#L3) and [per-cell reveals](game.js#L1606) | [Frame timing in Chromium](tests/impact.mjs) |
| How does the game handle reloads and repeat clicks? | [Atomic saves](server.py#L52) and [polling guards](game.js#L2260) | [Recovery tests](tests/resilience.mjs) · [Touch and turn handoff](tests/gates.mjs) |
| How do the same rules drive different fleets? | [Fleet budget](server.py#L99), [perk checks](server.py#L194) and [computer turns](server.py#L718) | [Fleet and weapon tests](tests/test_taskforce.py) |

| [Build a fleet](docs/images/fleet.webp) | [Spend three perk points](docs/images/perks.webp) |
| --- | --- |
| ![Seven ships deployed on a 16 by 16 chart](docs/images/fleet.webp) | ![Wolfpack and Silent Running selected in Fleet Doctrine](docs/images/perks.webp) |

## Tests

[GitHub Actions](.github/workflows/checks.yml) runs the Python and Node.js checks on pushes and pull requests. Run the same suites locally with Python 3.11+ and Node.js 22+:

```sh
python3 -m unittest discover -s tests -v
node --test tests/*.cjs
```

For the optional browser tests, install Playwright and Chromium. [The runner](tests/run_browser.py) creates an isolated match queue, runs the suites in sequence and removes the temporary saves.

```sh
npm install --no-save --package-lock=false playwright@1.66.1
npx playwright install chromium
python3 tests/run_browser.py
```

To use an existing Chromium installation, set `CHROME` to its executable path instead of running the install command for Chromium. See [test scope and deployment limits](docs/engineering.md#operating-limits) before hosting.

## Credits and license

Product direction, game rules and playtesting: [@atallaht](https://github.com/atallaht). Implementation, artwork and testing were AI-assisted. Screenshots show the running game with test players.

Independent project, not affiliated with or endorsed by Hasbro. [MIT license](LICENSE) for project code and original assets. Bundled fonts retain their SIL Open Font Licenses: [Barlow](design/redesign-2026/assets/fonts/barlow-OFL.txt), [Barlow Condensed](design/redesign-2026/assets/fonts/barlowcondensed-OFL.txt) and [IBM Plex Mono](design/redesign-2026/assets/fonts/ibmplexmono-OFL.txt).