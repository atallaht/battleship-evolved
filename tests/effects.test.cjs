const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const src = readFileSync(join(__dirname, '../game.js'), 'utf8');
const body =
  src.slice(src.indexOf('const vectors'), src.indexOf('function legal(')) +
  '\n' +
  src.slice(src.indexOf('function inBounds'), src.indexOf('function getShipCells')) +
  '\n' +
  src.slice(src.indexOf('function chartFxDelta'), src.indexOf('function boardFxSnapshot'));
function check(script) {
  return JSON.parse(runInNewContext(`${body}\nJSON.stringify(${script})`, { BOARD_SIZE: 16 }));
}
test('snapshot deltas ignore unchanged cells and Intel removed by reveal', () => {
  assert.deepEqual(
    check(
      `chartFxDelta(new Map([['1,1','hit'],['2,2','intel-ship']]), new Map([['1,1','hit'],['3,4','miss']]))`,
    ),
    [{ x: 3, y: 4, kind: 'miss' }],
  );
});
test('a direction origin or rejected direction never triggers effects', () => {
  assert.equal(
    check(`chartFxConfirmed({ability:'broadside', x:1, y:1}, {target_mode:{ability:'broadside'}}, [])`),
    false,
  );
  assert.equal(
    check(`chartFxConfirmed({ability:'torpedo', dir:'right'}, {target_mode:{ability:'torpedo'}}, [])`),
    false,
  );
});
test('valid direction resolves even if previously struck water leaves no new markers', () => {
  assert.equal(check(`chartFxConfirmed({ability:'torpedo', dir:'right'}, {target_mode:null}, [])`), true);
});
test('duplicate strike with no changed cell does not replay', () => {
  assert.equal(check(`chartFxConfirmed({ability:'basic'}, {target_mode:null}, [])`), false);
});
test('reduced motion shows only a single flash for a confirmed outcome', () => {
  assert.deepEqual(check(`chartFxPlan({ability:'airstrike',x:2,y:3}, [{x:2,y:3,kind:'hit'}], true)`), [
    { style: 'fx-burst', x: 2, y: 3, delay: 0 },
  ]);
});
test('torpedo wake stops at confirmed contact and never animates cells behind it', () => {
  const fx = check(`chartFxPlan({ability:'torpedo',x:0,y:0,dir:'right'}, [{x:1,y:0,kind:'hit'}], false)`);
  assert.deepEqual(
    fx.filter((x) => x.style === 'fx-wake').map((x) => x.x),
    [0, 1],
  );
  assert.deepEqual(
    fx.filter((x) => x.style === 'fx-burst').map((x) => x.x),
    [1],
  );
});
test('torpedo results land in travel order, not board order, across previously struck cells', () => {
  const plan = check(`chartFxPlan({ability:'torpedo',x:7,y:0,dir:'left'},
    [{x:4,y:0,kind:'hit'}, {x:5,y:0,kind:'miss'}, {x:7,y:0,kind:'miss'}], false)`);
  assert.deepEqual(
    plan.filter((fx) => ['fx-burst', 'fx-ring'].includes(fx.style)).map((fx) => [fx.x, fx.delay]),
    [
      [7, 160],
      [5, 480],
      [4, 640],
    ],
  );
});
