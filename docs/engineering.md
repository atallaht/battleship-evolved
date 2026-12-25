# From a click to a confirmed hit

[Back to the game](../README.md) · [Rules](../battleship-evolved-game-design.md)

The player targets E3. The server already knows the outcome, but the missile is still in flight. Returning the right JSON is only half the problem: the browser also has to show the result at the right time.

![An airstrike landing on the enemy chart during the match shown in the README](images/impact.webp)

## One shot, two clocks

An earlier version painted the updated board as soon as the response arrived. A flame could appear on the target before the projectile got there. A screenshot taken after the animation would have passed.

1. The client saves the visible chart before firing. [The server](../server.py#L521) resolves damage and reconnaissance. A Seeker aimed at empty water can divert to a neighboring ship, so the click alone cannot tell the renderer where to land.
2. [The client](../game.js#L1606) compares the confirmed board to the old one. [The Canvas renderer](../ordnance.js#L3) supplies the start time for both the animation and the permanent markers. With reduced motion, the player sees the result without waiting for a flight.
3. Each marker appears on its own impact. The report and wreck follow. For a [torpedo](../server.py#L400), every tested water cell is a persisted miss. The trail stops at the first fresh hit, even after a reload.

The [browser regression test](../tests/impact.mjs) samples real draw calls and DOM changes during flight. It checks event order, including a diverted missile and a multi-cell torpedo, rather than relying on a particular machine’s frame rate.

## Who can see what?

[Matchmaking](../server.py#L1194) pairs active players on the same board size. Each browser holds a different seat key. The [router](../server.py#L1292) checks it before reading or changing a matched game. A captain name is just a display name.

| Phase | What the other captain can inspect |
| --- | --- |
| Deployment | Name, chat and readiness. No opposing layout or perk picks. |
| Battle | Confirmed hits, misses and public damage summaries. A hit can identify a ship, but not the coordinates of its unhit sections. Each captain receives their own reconnaissance. |
| Game over | The fleets are revealed. Perk selections remain private, though a player may infer them from visible effects. |

Hiding art with CSS would leave coordinates in the network response. The [server filters both board cells and ship lists](../server.py#L1108). The [hull tests](../tests/hulls.test.cjs) also feed the renderer misleading metadata and check that it cannot draw an intact enemy hull under fog.

## Why polling?

Captains can spend far longer arranging ships than exchanging requests. Periodic HTTP reads let [chat](../game.js#L2485) and turns share one state update. The cost is a small delay before the opponent sees a change. [The client](../game.js#L2260) avoids overlapping polls and keeps a chat update from wiping a deployment draft. [Two-browser tests](../tests/doctrine.mjs) exercise the handoff on desktop and mobile layouts.

## Operating limits

- [The demo](../demo.py) binds to loopback. It serves game assets only, serializes game requests within one process and keeps game files in a temporary directory. It needs neither the Unix socket entry point nor the optional process manager.
- [Atomic file replacement](../server.py#L52) keeps readers from seeing a half-written save. It does not coordinate multiple writers. The queue is in memory. Multiple workers would need shared matchmaking and transactional turn updates.
- The game is intended for trusted local play. Seat keys are browser credentials, not accounts. Older link-based games can lack seat keys, and solo debug mode deliberately lifts fog. Don’t expose the demo or a checkout as a public web server. Internet hosting would require consistent authorization across legacy routes, HTTPS, abuse controls and a retention policy for chat and saves.
- CI checks game logic, response privacy, HTTP behavior and rendering decisions. Browser timing, touch gestures and layout checks run separately in Chromium. These checks do not establish performance under load or compatibility with every browser.
