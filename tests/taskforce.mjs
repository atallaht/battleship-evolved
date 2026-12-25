import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const base = process.argv[2],
  browser = await chromium.launch({
    executablePath: process.env.CHROME || chromium.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
const p = await browser.newPage({ viewport: { width: 1366, height: 768 }, hasTouch: true });
p.setDefaultTimeout(5000);
const errors = [];
p.on('pageerror', (e) => {
  console.error(e);
  errors.push(e.message);
});
const js = (q) => p.evaluate(q),
  wait = (q) => p.waitForFunction(q),
  click = (s) => p.locator(s).click();
const snap = async (name) => {
  await p.waitForTimeout(850);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/tf-${name}.png`, fullPage: true });
};
const cell = (x, y, board = 'enemy-board') => `#${board} .cell[data-x="${x}"][data-y="${y}"]`;
const order = (a) => `#ability-bar [data-ability="${a}"]`;
try {
  await p.goto(base);
  await wait('dockEl.children.length');
  assert.equal(await js('dockEl.children.length'), 9);
  await click('[data-name="Frigate"]');
  await click(cell(4, 3, 'player-setup-board'));
  assert.equal(await js('tilesFree()'), 15);
  assert.match(await p.innerText('#ship-info'), /center/i);
  await click('#recall');
  assert.equal(await js('tilesFree()'), 18);
  await p.locator('[data-name="Tender"]').tap();
  await p.locator(cell(8, 6, 'player-setup-board')).tap();
  assert.equal(await js('tilesFree()'), 16);
  await click('#reset-btn');
  await p.locator('[data-name="Cutter"]').press('Enter');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('Enter');
  assert.equal(await js('tilesFree()'), 17);
  await click('#recon');
  assert(await js(`tilesFree()===0 && ['Tender','Frigate'].every(n=>playerShips.some(s=>s.name===n))`));
  await snap('recon');
  await click('[data-name="Carrier"]');
  assert.match(await p.innerText('#yard-guidance'), /Free 5/);
  assert.equal(await js('tilesFree()'), 0);
  await click('#reset-btn');
  await p.selectOption('#board-size-select', '24');
  await click('#random-btn');
  assert(await js('tilesFree()===0 && playerShips.length===9'));
  for (const width of [320, 390, 820, 1366]) {
    await p.setViewportSize({ width, height: width === 1366 ? 768 : 844 });
    await snap('dock' + width);
    assert(await js('document.documentElement.scrollWidth<=innerWidth'), `dock ${width}`);
  }
  await click('#start-btn');
  await wait('gameStarted');
  assert.equal(await js('abilityBarEl.children.length'), 10);
  for (const width of [320, 390, 820, 1366]) {
    await p.setViewportSize({ width, height: width === 1366 ? 768 : 844 });
    await snap('battle' + width);
    assert(
      await js(
        `Array.from(abilityBarEl.querySelectorAll('.ability-art')).every(img=>!img.offsetWidth || img.getBoundingClientRect().top >= img.parentElement.querySelector('.ability-ship').getBoundingClientRect().bottom-1)`,
      ),
      `ability labels clear ${width}`,
    );
    assert(await js('document.documentElement.scrollWidth<=innerWidth'), `battle ${width}`);
  }
  await click(order('spy'));
  await click(cell(5, 6));
  await wait('!sending && lastState.spy?.moved');
  assert(await js('playerTurn && !playerBoardEl.querySelector(".hit,.miss")'));
  await p.reload();
  await wait('gameStarted');
  assert(await p.locator(order('spy')).isDisabled());
  await click(order('seeker'));
  await p.hover(cell(9, 9));
  assert.equal(await p.locator('#enemy-board .ghost-valid').count(), 5);
  await click(cell(9, 9));
  await wait('!sending && playerTurn');
  assert.equal(await p.locator('#enemy-board .hit,#enemy-board .miss').count(), 1);
  await click(order('spy'));
  await click(cell(9, 8));
  assert.equal(await js('lastState.spy.x'), 5);
  await click(cell(6, 6));
  await wait('!sending && lastState.spy.x===6');
  await click(order('flare'));
  await click(cell(8, 2));
  await wait('!sending && playerTurn');
  assert(await p.locator(order('flare')).isDisabled());
  await click(order('range'));
  await click(cell(2, 4));
  await wait('!sending && playerTurn');
  assert(await p.locator(order('range')).isDisabled());
  await snap('solo');
  console.log(
    'PASS manual placement, recovery, both budgets, all nine, desktop/mobile, spy, one missile, one-use scouts',
  );
  const api = async (suffix, body) => {
    const res = await p.request.post(base + 'api/games' + suffix, { data: body });
    assert(res.ok());
    return (await res.json()).game;
  };
  const board = Array.from({ length: 16 }, () => Array(16).fill(null));
  for (const [y, ship, n] of [
    [2, 'Frigate', 3],
    [5, 'Tender', 2],
  ])
    for (let i = 0; i < n; i++) board[y][i + 2] = { ship, hit: false };
  const { id } = await api('', { mode: 'pvp', board_size: 16, player_board: board });
  await api('/' + id + '/join', { player_board: board });
  await p.goto(base + '?game=' + id + '&side=host');
  await wait('gameStarted');
  await click(order('spy'));
  await click(cell(0, 0));
  await wait('!sending && lastState.spy?.moved');
  await click(order('seeker'));
  await click(cell(3, 2));
  await wait('!!document.querySelector(".fx-seeker")');
  assert.equal(await p.locator('#enemy-board .hit,#enemy-board .intel-ship').count(), 0);
  await wait('!sending && !playerTurn');
  assert.equal(await p.locator('#enemy-board .intel-ship').count(), 2);
  assert(await p.locator(cell(3, 2) + '.hit').count());
  await p.reload();
  await wait('gameStarted');
  assert.equal(await p.locator('#enemy-board .intel-ship').count(), 2);
  await snap('seeker');
  await api('/' + id + '/action?side=guest', { action: 'basic', x: 2, y: 5 });
  await wait('playerTurn');
  await click(order('spy'));
  await click(cell(1, 0));
  await wait('!sending && lastState.spy?.x===1');
  await click(cell(0, 8));
  await wait('!sending && !playerTurn');
  await api('/' + id + '/action?side=guest', { action: 'basic', x: 3, y: 5 });
  await wait('playerTurn');
  assert(await p.locator(order('spy')).isDisabled());
  assert.equal(await p.locator('.spy-marker').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS real PvP: center priority, intel waits for flight, reload, free steering, live Tender link loss',
  );
} finally {
  await browser.close();
}
