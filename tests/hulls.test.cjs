const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const source = readFileSync(join(__dirname, '../game.js'), 'utf8');
function hulls(entries, reveal) {
  const board = Array.from({length: 16}, () => Array(16).fill(null));
  for (const [x, y, hit] of entries) board[y][x] = {ship: {name: 'Destroyer', sunk: true, cells: [[8,8],[9,8]]}, hit};
  return JSON.parse(runInNewContext(source.slice(source.indexOf('const SHIP_TYPES'), source.indexOf('let gameStarted')) + '\n' + source.slice(source.indexOf('function boardToCells'), source.indexOf('function renderBoard')) + '\nJSON.stringify(chartHulls(board, reveal))', {board, reveal}));
}
test('partial enemy hits never draw a hull even when metadata advertises one', () => {
  assert.deepEqual(hulls([[2,3,true],[3,3,false]], false), []);
});
test('a confirmed wreck follows the visible cells, not the positions in enemy metadata', () => {
  assert.deepEqual(hulls([[2,3,true],[2,4,true]], false), [{name:'Destroyer', x:2, y:3, size:2, vertical:true, state:'sunk'}]);
});
test('noncontiguous hits are not a wreck', () => {
  assert.deepEqual(hulls([[2,3,true],[4,3,true]], false), []);
});
test('revealed ships distinguish intact hulls from scorched hulls', () => {
  const expected = {name:'Destroyer', x:2, y:3, size:2, vertical:false};
  assert.deepEqual(hulls([[2,3,false],[3,3,false]], true), [{...expected,state:'intact'}]);
  assert.deepEqual(hulls([[2,3,true],[3,3,false]], true), [{...expected,state:'scorched'}]);
});
