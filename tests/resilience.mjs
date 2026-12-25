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
  const start = '#start-btn';
  await click('#random-btn');
  const posts = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await js('startBtn.click();startBtn.click()');
  await wait('gameStarted');
  assert.equal(posts.length, 1, 'start must not double submit');
  await page.goto(base);
  await click('#random-btn');
  await page.route('**/api/games', (r) => r.abort());
  await click(start);
  await page.waitForTimeout(300);
  assert(
    await js('statusEl.offsetHeight && statusEl.textContent.includes("Failed")'),
    'start failure is visible',
  );
  await page.unroute('**/api/games');
  await click(start);
  await wait('gameStarted');
  await page.waitForTimeout(550);
  await js('selectAbility("basic");handleEnemyClick(2,3)');
  assert.equal(
    await js('enemyBoardEl.querySelectorAll(".latest").length'),
    1,
    'outgoing location remains marked after counterfire',
  );
  // Hunter Killer can earn exactly one extra attack on the first hit.
  const incoming = await js('playerBoardEl.querySelectorAll(".cell.hit,.cell.miss").length');
  assert(incoming === 1 || (incoming === 2 && (await js('!!playerBoardEl.querySelector(".cell.hit")'))));
  assert.equal(await js('playerBoardEl.querySelectorAll(".latest").length'), incoming);
  await js('showToast("Test outcome")');
  assert(
    await js('toastEl.getBoundingClientRect().bottom < abilityBarEl.getBoundingClientRect().top'),
    'toast clear of controls',
  );
  await page.evaluate(`localStorage.setItem('battleship_history','not-json')`);
  await page.goto(base);
  await wait('playerSetupBoardEl.children.length>1');
  console.log('PASS duplicate start, retry, shot highlights, unobstructed controls and history recovery');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
