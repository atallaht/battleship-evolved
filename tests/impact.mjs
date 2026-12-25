import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const base = process.argv[2];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || chromium.executablePath(),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, hasTouch: true });
page.setDefaultTimeout(4000);
const errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.error(e);
});
const js = (expr) => page.evaluate(expr);
const wait = (expr) => page.waitForFunction(expr);
const click = (sel) => page.locator(sel).click();
// Real API, deterministic opposing fleet. Observe every painted frame, not just the final grid.
async function api(path, data) {
  const r = await page.request.post(base + 'api/games' + path, { data });
  assert.equal(r.status(), 200);
  return (await r.json()).game;
}
async function start(seeker = false) {
  const board = Array.from({ length: 16 }, () => Array(16).fill(null));
  ['Carrier', 'Battleship', 'Cruiser', 'Submarine', 'Destroyer'].forEach((ship, i) => {
    for (let x = 4; x < 4 + [5, 4, 3, 3, 2][i]; x++) board[i * 2][x] = { ship, hit: false };
  });
  if (seeker) {
    for (let i = 4; i < 7; i++) board[4][i].ship = 'Frigate';
  }
  const { id } = await api('', { mode: 'pvp', board_size: 16, player_board: board });
  await api('/' + id + '/join', { player_board: board });
  await page.goto(base + '?game=' + id + '&side=host');
  await wait('gameStarted && playerTurn');
  return id;
}
async function fire(action, x, y, dir) {
  return page.evaluate(
    async ({ action, x, y, dir }) => {
      const first = {},
        original = drawOrdnance;
      // Sample the same render frames as the real canvas draw calls.
      drawOrdnance = function (scene, event, p) {
        if (
          event.style === 'fx-seeker' ||
          event.style === 'fx-tracer' ||
          event.style === 'fx-wake' ||
          event.style === 'fx-jet'
        )
          first.launch ??= performance.now();
        if (event.style === 'fx-burst' || event.style === 'fx-ring') first.impact ??= performance.now();
        return original(scene, event, p);
      };
      selectAbility(action);
      const snapshot = () => {
        const now = performance.now();
        for (const el of enemyBoardEl.querySelectorAll('.cell.hit,.cell.miss')) {
          const key = el.dataset.x + ',' + el.dataset.y;
          first[key] ??= now;
        }
        if (document.querySelector('#outgoing').textContent !== '—') first.report ??= now;
        if (enemyBoardEl.querySelector('[data-state="sunk"]')) first.wreck ??= now;
      };
      const observer = new MutationObserver(snapshot);
      observer.observe(gameEl, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      });
      const shot = handleEnemyClick(x, y, dir);
      const deadline = performance.now() + 2500;
      do {
        await new Promise(requestAnimationFrame);
      } while (performance.now() < deadline && (sending || (!first.impact && !reducedMotion.matches)));
      await shot;
      await new Promise(requestAnimationFrame);
      observer.disconnect();
      drawOrdnance = original;
      return Object.fromEntries(
        Object.entries(first).map(([k, v]) => [k, Math.round(v - (first.launch ?? first.report))]),
      );
    },
    { action, x, y, dir },
  );
}
try {
  await start();
  const basic = await fire('basic', 4, 0);
  console.log('Basic ms', basic);
  assert(
    basic['4,0'] >= basic.impact - 2 && basic.report >= basic.impact - 2,
    'fire and report must not precede impact',
  );
  await start(true);
  const lock = await fire('seeker', 3, 0);
  console.log('Diverted Seeker ms', lock);
  assert(
    lock.impact > 400 && lock['4,0'] >= lock.impact - 2 && lock.report >= lock.impact - 2 && !('3,0' in lock),
  );
  const id = await start();
  const trail = await fire('torpedo', 2, 2, 'right');
  console.log('Torpedo ms', trail);
  assert(trail['2,2'] < trail['3,2'] && trail['3,2'] < trail['4,2'] && !('5,2' in trail));
  await page.reload();
  await wait('gameStarted');
  assert.deepEqual(await js(`[2,3,4,5].map(x=>cellAt(x,2).className)`), [
    'cell miss',
    'cell miss',
    'cell hit',
    'cell',
  ]);
  const opp = await page.request.get(base + 'api/games/' + id + '?side=guest');
  assert.deepEqual(
    (await opp.json()).game.your_board[2].slice(2, 6).map((c) => c?.hit ?? false),
    [true, true, true, false],
  );
  await start();
  const broad = await fire('broadside', 4, 4, 'right');
  console.log('Broadside ms', broad);
  assert(broad['4,4'] >= broad.impact - 2 && broad['4,4'] < broad['5,4'] && broad['5,4'] < broad['6,4']);
  assert(broad.wreck >= broad['6,4'] && broad.report >= broad['6,4']);
  await start();
  const air = await fire('airstrike', 4, 6);
  console.log('Airstrike ms', air);
  assert(air['4,6'] >= air.impact - 2 && air.report >= air.impact - 2);
  const solo = await api('', { mode: 'solo', board_size: 16 });
  await page.goto(base + '?game=' + solo.id);
  await wait('gameStarted && playerTurn');
  assert(solo.enemy_ships.every((t) => !t.cells));
  const [x, y] = [3, 7]; // live hidden coordinates are no longer in the response
  const ai = await fire('basic', x, y);
  console.log('Solo ms', ai);
  assert(ai[`${x},${y}`] >= ai.impact - 2 && ai.report >= ai.impact - 2);
  // Hunter Killer can earn exactly one extra attack on the first hit.
  const incoming = await js('playerBoardEl.querySelectorAll(".cell.hit,.cell.miss").length');
  assert(incoming === 1 || (incoming === 2 && (await js('!!playerBoardEl.querySelector(".cell.hit")'))));
  assert.equal(await js('playerBoardEl.querySelectorAll(".latest").length'), incoming);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
