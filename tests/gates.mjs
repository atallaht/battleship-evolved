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
try {
  await page.goto(base);
  await wait('dockEl.children.length===9');
  const requests = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().match(/action|direction/)) requests.push(r.postDataJSON());
  });
  const api = async (path, data) => {
    const r = await page.request.post(base + 'api/games' + path, { data });
    assert(r.ok());
    return (await r.json()).game;
  };
  const session = await page.context().newCDPSession(page);
  async function touch(type, x, y) {
    const b = await page.locator(`#enemy-board .cell[data-x="${x}"][data-y="${y}"]`).boundingBox();
    await session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }],
    });
  }
  for (const size of [16, 24]) {
    const game = await api('', { mode: 'solo', debug: true, board_size: size });
    await page.goto(base + '?game=' + game.id);
    await wait('gameStarted');
    await page.waitForTimeout(540);
    for (const [dir, dx, dy] of [
      ['left', -1, 0],
      ['right', 1, 0],
      ['up', 0, -1],
      ['down', 0, 1],
    ]) {
      await click('#ability-bar button:nth-child(3)');
      await touch('touchStart', 7, 7);
      await page.waitForTimeout(200);
      await touch('touchMove', 7 + 2 * dx, 7 + 2 * dy);
      await page.waitForTimeout(80);
      assert.equal(await js('enemyBoardEl.querySelectorAll(".lane").length'), 3);
      await touch('touchEnd', 7, 7);
      await wait('!sending && actionMode==="basic"');
      assert.deepEqual(requests.at(-1), { direction: dir });
      for (let i = 0; i < 3; i++) assert(await js(`enemyBoard[${7 + dy * i}][${7 + dx * i}].hit`));
    }
    await api('/' + game.id + '/action', { action: 'torpedo', x: 4, y: 4 });
    const n = requests.length;
    await js(`selectAbility('broadside');handleEnemyClick(10,10,'left')`);
    assert.equal(requests.length, n + 1);
    assert.match(await js('targetingBannerEl.textContent'), /locked at E5/);
    await page.reload();
    await wait('!!targetMode');
    await page.keyboard.press('Escape');
    assert(await js('!!targetMode'));
    await page.locator('#enemy-board').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await wait('!sending && !targetMode');
    assert.deepEqual(requests.slice(n + 1), [{ direction: 'left' }]);
    console.log('PASS real touch, four axes, mismatched anchor, reload and completion', size);
  }
  await page.goto(base);
  await wait('dockEl.children.length===9');
  await page.waitForTimeout(550);
  const drop = page.locator('#player-setup-board .cell[data-x="6"][data-y="7"]');
  await page.locator('#dock .ship').first().dragTo(drop, { steps: 10 });
  assert.equal(await js('playerShips.length'), 1);
  await drop.click();
  assert(await js('shipOrientation(playerShips[0])==="vertical"'));
  await drop.dragTo(page.locator('#dock'), { steps: 10 });
  assert.equal(await js('playerShips.length'), 0);
  await page.selectOption('#mode-select', 'pvp');
  await page.fill('#captain', 'Blue');
  await click('#find');
  await wait('document.querySelector("#search-status").textContent.includes("Waiting")');
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto(base);
  await guest.selectOption('#mode-select', 'pvp');
  await guest.fill('#captain', 'Red');
  await guest.selectOption('#queue', await js('document.querySelector("#queue").value'));
  await guest.click('#find');
  await guest.waitForFunction('MY_SIDE==="guest" && !!lastState');
  await wait('MY_SIDE==="host" && !!lastState');
  await click('#random-btn');
  await click('#start-btn');
  await guest.click('#random-btn');
  const board = await guest.evaluate('serializableBoard()');
  await guest.waitForTimeout(2300);
  assert.deepEqual(await guest.evaluate('serializableBoard()'), board);
  await guest.click('#reset-btn');
  assert(await guest.evaluate('MY_SIDE==="guest" && !!GAME_ID'));
  await guest.click('#random-btn');
  await guest.click('#start-btn');
  await wait('gameStarted');
  await js(`selectAbility('sonar');Promise.all([handleEnemyClick(0,0),handleEnemyClick(5,5),loadGame()])`);
  assert.equal(requests.filter((r) => r.action === 'sonar').length, 1);
  await guest.waitForFunction('playerTurn');
  await guest.click('#ability-bar button:nth-child(6)');
  await guest.click('#enemy-board .cell[data-x="2"][data-y="5"]');
  await guest.waitForFunction('doubleTapPending===1 && !sending');
  assert.equal(await guest.textContent('#outgoing'), '—');
  await guest.reload();
  await guest.waitForFunction('actionMode==="doubletap"');
  await guest.click('#enemy-board .cell[data-x="3"][data-y="5"]');
  await guest.waitForFunction('!playerTurn');
  await wait('playerTurn');
  assert.equal(await js('document.querySelectorAll("#player-board .hit,#player-board .miss").length'), 2);
  await click('#history-open');
  await click('.history-item:first-child');
  await wait('MY_SIDE==="host" && gameStarted');
  console.log(
    'PASS drag/drop, rotation, guest setup survives polling & reset, Double Tap reload, duplicate protection, history seat',
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
