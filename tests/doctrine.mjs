import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const base = process.argv[2];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || chromium.executablePath(),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [];
async function captain(name, width) {
  const p = await browser.newPage({ viewport: { width, height: 880 } });
  p.setDefaultTimeout(6500);
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  await p.goto(base);
  await p.selectOption('#mode-select', 'pvp');
  assert(!(await p.isVisible('#setup')));
  await p.fill('#captain', name);
  await p.selectOption('#queue', '24');
  await p.click('#find');
  return p;
}
async function shot(p, name) {
  assert(await p.evaluate('document.documentElement.scrollWidth<=innerWidth'));
  if (process.env.SHOTS) await p.waitForTimeout(530);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true });
}
async function chat(p, text) {
  await p.click('#radio');
  await p.fill('#message', text);
  await p.click('#transmit');
  await p.getByText(text, { exact: true }).waitFor();
  await p.click('#close-radio');
}
try {
  const a = await captain('Orion', 1440);
  await a.waitForFunction('document.querySelector("#search-status").textContent.includes("Waiting")');
  await shot(a, 'waiting');
  const b = await captain('North Star', 390);
  await Promise.all([a, b].map((p) => p.waitForFunction('lastState?.matched && !gameStarted')));
  assert.equal(await a.evaluate('MY_SIDE'), 'host');
  assert.equal(await b.evaluate('MY_SIDE'), 'guest');
  assert.equal(await a.locator('#matchbar').count(), 0, 'no match banner across the artwork');
  assert.equal(await b.locator('#radio').getAttribute('aria-expanded'), 'false');
  await a.click('#random-btn');
  await a.click('#doctrine');
  assert.equal(await a.locator('[data-perk]').count(), 10);
  await a.click('[data-perk=wolfpack]');
  assert(await a.isDisabled('[data-perk=deep]'));
  await a.click('[data-perk=silent]');
  await shot(a, 'perks');
  await a.click('#equip');
  await b.click('#random-btn');
  await shot(b, 'matched');
  let draft = await b.evaluate('serializableBoard()');
  await chat(a, '<b>Good hunting!</b>');
  await b.waitForFunction('document.querySelector("#radio").textContent.includes("1")');
  await b.click('#radio');
  await b.getByText('<b>Good hunting!</b>', { exact: true }).waitFor();
  assert.equal(await b.locator('#log b').count(), 0);
  assert(await b.isHidden('#unread'));
  await b.click('#reset-btn');
  await b.click('#random-btn');
  assert(await b.isVisible('#channel'));
  draft = await b.evaluate('serializableBoard()');
  await shot(b, 'chat');
  await b.click('#close-radio');
  await a.click('#start-btn');
  await a.waitForSelector('#standby');
  await b.waitForFunction('lastState.players_ready.host');
  assert.deepEqual(await b.evaluate('serializableBoard()'), draft);
  assert.deepEqual(await b.evaluate('lastState.enemy_ships'), []);
  await b.click('#doctrine');
  await b.click('[data-perk=deep]');
  await b.click('[data-perk=optics]');
  assert(
    await b.evaluate(
      `Array.from(document.querySelectorAll('#perks button')).every(btn => btn.scrollHeight<=btn.clientHeight+1) && el('perks').scrollHeight>el('perks').clientHeight`,
    ),
    'mobile cards have their own space in a scrolling list',
  );
  await shot(b, 'mobile-perks');
  await b.click('#equip');
  await b.click('#start-btn');
  await a.waitForFunction('playerTurn');
  await b.waitForFunction('gameStarted');
  assert.deepEqual(await a.evaluate('lastState.perks'), ['wolfpack', 'silent']);
  assert(!(await a.evaluate('JSON.stringify(lastState).includes("deep")')));
  assert(!(await b.evaluate('JSON.stringify(lastState).includes("wolfpack")')));
  assert.match(await a.innerText('#perk-hud'), /Wolfpack/i);
  assert.equal(await b.evaluate('fetch(API_URL+"/games/"+GAME_ID+"?side=host").then(r=>r.status)'), 403);
  await a.evaluate(`selectAbility('spy');handleEnemyClick(4,4)`);
  await a.waitForFunction('lastState.spy?.moved && !sending');
  await a.evaluate(`selectAbility('spy');handleEnemyClick(9,9)`);
  await a.waitForFunction('lastState.wing?.moved && !sending');
  await shot(a, 'battle');
  await a.click('#radio');
  assert(await a.evaluate(`!document.querySelector(':modal') && !el('channel').hidden`), 'chat is not modal');
  await shot(a, 'open-wide');
  await a.fill('#message', '');
  await a.keyboard.type('234');
  assert.equal(await a.evaluate('actionMode'), 'basic', 'typing numbers must not switch weapons');
  await a.keyboard.press('Escape');
  assert(await a.isHidden('#channel'));
  await a.click('#radio');
  assert.equal(await a.inputValue('#message'), '234');
  await a.click('#enemy-board [data-x="5"][data-y="5"]');
  await a.waitForFunction('!sending&&!playerTurn');
  assert(await a.isVisible('#channel'));
  await a.click('#close-radio');
  await b.waitForFunction('playerTurn');
  await b.evaluate(`selectAbility('sonar');previewAbility(cellAt(5,5),true)`);
  assert.equal(await b.locator('#enemy-board .ghost-valid').count(), 13);
  await shot(b, 'mobile-battle');
  await chat(a, 'Ready for round two?');
  await b.waitForFunction('lastState.chat.length===2');
  assert.equal(await b.evaluate('actionMode'), 'sonar');
  await shot(b, 'unread');
  assert.equal(await b.innerText('#unread'), '1');
  await b.click('#radio');
  assert(await b.isHidden('#unread'));
  for (const width of [320, 390, 820, 1024, 1280, 1366, 1440, 1920, 390]) {
    await b.setViewportSize({ width, height: width === 320 ? 650 : 844 });
    await b.waitForTimeout(120);
    assert(
      await b.evaluate(`(()=>{const r=el('radio').getBoundingClientRect(),panel=el('channel').getBoundingClientRect();
   if(getComputedStyle(el('radio')).position!=='fixed'||innerWidth-r.right>35||innerHeight-r.bottom>35||document.body.scrollWidth>innerWidth)return false;
   const limit=document.body.getBoundingClientRect().bottom;
   return [...document.querySelectorAll('#enemy-board,#player-board,#ability-bar,#views')].every(node=>{const b=node.getBoundingClientRect();return !b.width||((b.right<=panel.left||Math.min(b.bottom,limit)<=panel.top+1)&&b.right<=innerWidth)})})()`),
      `clear radio dock ${width}`,
    );
  }
  await b.evaluate('scrollHome()');
  await shot(b, 'open-phone');
  await b.fill('#message', '');
  await b.keyboard.type('123');
  assert.equal(await b.evaluate('actionMode'), 'sonar');
  await b.click('#ability-bar [data-ability=sonar]');
  await b.click('#enemy-board [data-x="23"][data-y="23"]');
  assert(await b.isVisible('#channel'));
  await a.waitForFunction('playerTurn');
  await a.reload();
  await a.waitForFunction('playerTurn');
  assert(await a.isHidden('#unread'), 'reload does not replay read messages');
  await a.click('#unit-0');
  await a.evaluate('handleEnemyClick(5,5)');
  await a.waitForFunction('lastState.spy.x===5 && lastState.spy.y===5');
  assert.deepEqual(errors, []);
  console.log(
    'PASS independent seats, hidden drafts and perks, chat in setup and battle, 2 spy subs, diamond, reload, diagonal',
  );
} finally {
  await browser.close();
}
