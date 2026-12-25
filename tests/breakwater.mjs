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
  assert(
    await js(
      'startBtn.getBoundingClientRect().bottom<=innerHeight && boardSizeSelect.getBoundingClientRect().bottom<=innerHeight',
    ),
    'setup actions and options fit above fold',
  );
  await click('#random-btn');
  assert.equal(await js('playerShips.length'), 6);
  assert.equal(await js('dockEl.children.length'), 9, 'yard should not collapse after placement');
  assert.equal(await js('document.querySelectorAll("#player-setup-board .ship-art-wrap").length'), 6);
  await click('#reset-btn');
  assert.equal(await js('playerShips.length'), 0);
  console.log('PASS stable setup');
  await page.waitForTimeout(400);
  const motion = () => js(`document.querySelector('#horizon canvas')?.toDataURL()?.slice(-4500)`);
  const first = await motion();
  await page.waitForTimeout(275);
  assert(first && first !== (await motion()), 'visible animated sea');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(150);
  const still = await motion();
  await page.waitForTimeout(250);
  assert.equal(await motion(), still);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  console.log('PASS moving horizon and reduced motion');
  for (const width of [320, 390, 768, 960, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.selectOption('#board-size-select', '24');
    assert(
      await js(
        'document.documentElement.scrollWidth<=document.documentElement.clientWidth && playerSetupBoardEl.getBoundingClientRect().right<=innerWidth',
      ),
      `setup fits ${width}`,
    );
  }
  await page.selectOption('#board-size-select', '16');
  await click('#random-btn');
  await wait('[...dockEl.querySelectorAll("img")].every(i=>i.naturalWidth)');
  assert(
    await js('[...dockEl.querySelectorAll("img")].every(i=>i.src.includes("/art/"))'),
    'detailed local fleet plates',
  );
  await click('#start-btn');
  await wait('gameStarted');
  assert(
    await js('document.querySelector(".enemy-waters [role=status]")?.textContent.includes("Your turn")'),
    'action cue at enemy chart',
  );
  assert(await js('abilityBarEl.getBoundingClientRect().bottom<=innerHeight'));
  await click('.ability-card.basic');
  const cell = (x, y) => `#enemy-board .cell[data-x="${x}"][data-y="${y}"]`;
  await click(cell(4, 4));
  await wait('document.querySelector("#enemy-board .hit,#enemy-board .miss")');
  await wait('document.querySelector("#player-board .hit,#player-board .miss")');
  assert.match(await js('document.querySelector("#outgoing").textContent'), /E5/);
  assert.match(await js('document.querySelector("#incoming").textContent'), /hit|miss/i);
  console.log('PASS dual reports');
  const orders = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/(direction|action)/.test(r.url())) orders.push(r.postDataJSON());
  });
  const arm = (i) => click(`#ability-bar button:nth-child(${i})`);
  const center = async (x, y) => {
    const b = await page.locator(cell(x, y)).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  async function drag(x, y, a, b) {
    await page.mouse.move(...(await center(x, y)));
    await page.mouse.down();
    await page.mouse.move(...(await center(a, b)), { steps: 6 });
  }
  await arm(3);
  await drag(5, 6, 7, 6);
  assert.equal(await js('enemyBoardEl.querySelectorAll(".ghost-valid").length'), 3, 'broadside wall preview');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(orders.length, 0);
  await arm(3);
  await drag(14, 7, 15, 7);
  await page.mouse.up();
  assert.equal(orders.length, 0);
  await drag(5, 6, 7, 6);
  await page.mouse.up();
  await wait('document.querySelectorAll("#enemy-board .hit,#enemy-board .miss").length===4 && playerTurn');
  assert.deepEqual(orders, [{ action: 'broadside', x: 5, y: 6 }, { direction: 'right' }]);
  await page.keyboard.press('5');
  await page.keyboard.press('ArrowDown');
  assert.equal(await js('enemyBoardEl.querySelectorAll(".ghost-valid").length'), 4);
  await page.keyboard.press('Enter');
  await wait('!playerTurn');
  await wait('playerTurn');
  assert.equal(orders.at(-1).direction, 'down');
  console.log('PASS sweep, cancellation, invalid wall, verified fire and keyboard');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
