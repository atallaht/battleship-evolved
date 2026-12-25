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
  await click('#random-btn');
  await click('#start-btn');
  await wait('gameStarted');
  await page.waitForTimeout(600);
  await click('#ability-bar button:nth-child(2)');
  await click('#enemy-board .cell[data-x="7"][data-y="8"]');
  await wait('document.querySelector(".fx-jet")');
  assert(
    await js('!!document.querySelector("#enemy-board canvas.salvo")'),
    'confirmed fire creates a live particle layer',
  );
  const particles = () => js(`document.querySelector('#enemy-board canvas.salvo')?.toDataURL()`);
  await page.waitForTimeout(150);
  const frame = await particles();
  await page.waitForTimeout(100);
  assert(frame && frame !== (await particles()), 'changing flight frames');
  // The shooter still owns the turn during flight. Measure cleanup only after
  // the reply, including any wreck foam from a one-tile ship (up to 1650ms).
  await wait('playerTurn && !sending && !!playerBoardEl.querySelector(".hit,.miss")');
  await page.waitForTimeout(1800);
  assert.equal(await js('document.querySelectorAll(".salvo").length'), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await click('#enemy-board .cell[data-x="0"][data-y="2"]');
  await wait('!playerTurn');
  assert.equal(await js('document.querySelectorAll(".salvo,.fx-jet,.fx-tracer").length'), 0);
  console.log('PASS changing confirmed ordnance frames, cleanup and motion preference');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
