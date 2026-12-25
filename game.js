/**
 * Battleship: Evolved — client for server-backed sessions.
 * Supports solo vs computer and PvP (symmetric) modes.
 */

const API_URL = '/battleship/api';

let BOARD_SIZE = 16;
let DEBUG_MODE = false;
let GAME_ID = null;
let GAME_MODE = 'solo';
let MY_SIDE = null;

let playerShips = [];
let playerBoard = createEmptyBoard();
let enemyBoard = createEmptyBoard();
let playerIntel = new Map();
let enemyIntel = new Map();

let dragState = null;
let dockOrientations = {};

const SHIP_TYPES = [
  { name: 'Carrier', size: 5 },
  { name: 'Battleship', size: 4 },
  { name: 'Cruiser', size: 3 },
  { name: 'Submarine', size: 3 },
  { name: 'Destroyer', size: 2 },
  { name: 'Frigate', size: 3 },
  { name: 'Tender', size: 2 },
  { name: 'Cutter', size: 1 },
  { name: 'Skiff', size: 1 },
];

let gameStarted = false;
let playerTurn = false;
let actionMode = 'basic';
let doubleTapPending = 0;
let targetMode = null;
let lastState = null;

const setupEl = document.getElementById('setup');
const gameEl = document.getElementById('game');
const controlsEl = document.getElementById('controls');
const targetingBannerEl = document.getElementById('targeting-banner');
const abilityBarEl = document.getElementById('ability-bar');
const menuHowToPlay = document.getElementById('menu-how-to-play');
const howToModal = document.getElementById('how-to-modal');
const howToClose = document.getElementById('how-to-close');
const playerSetupBoardEl = document.getElementById('player-setup-board');
const playerBoardEl = document.getElementById('player-board');
const enemyBoardEl = document.getElementById('enemy-board');
const dockEl = document.getElementById('dock');
const statusEl = document.getElementById('status');
const shipInfoEl = document.getElementById('ship-info');
const startBtn = document.getElementById('start-btn');
const randomBtn = document.getElementById('random-btn');
const resetBtn = document.getElementById('reset-btn');
const hamburgerBtn = document.getElementById('hamburger-btn');
const hamburgerMenu = document.getElementById('hamburger-menu');
const menuNewGame = document.getElementById('menu-new-game');
const hamburgerWrap = document.querySelector('.hamburger-wrap');
const boardSizeSelect = document.getElementById('board-size-select');
const debugToggle = document.getElementById('debug-toggle');
const modeSelect = document.getElementById('mode-select');
const gameHistoryEl = document.getElementById('game-history');
const pvpLobbyEl = document.getElementById('pvp-lobby');
const pvpLinkEl = document.getElementById('pvp-link');
const copyLinkBtn = document.getElementById('copy-link-btn');
const cancelLobbyBtn = document.getElementById('cancel-lobby-btn');
const pvpFooterEl = document.getElementById('pvp-footer');
const pvpFooterLinkEl = document.getElementById('pvp-footer-link');
const copyFooterLinkBtn = document.getElementById('copy-footer-link-btn');
const toastEl = document.getElementById('toast');
let toastTimer = null;

function showToast(message, duration = 2500) {
  if (toastTimer) clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  // Force reflow so the transition fires
  void toastEl.offsetWidth;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('visible');
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 300);
  }, duration);
}

function readHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem('battleship_history') || '[]');
    return Array.isArray(entries) ? entries.filter((e) => typeof e?.id === 'string') : [];
  } catch {
    return [];
  }
}
function saveGameToHistory(state) {
  const history = readHistory();
  const sameSeat = (h) => h.id === state.id && (h.side || null) === (state.your_side || null);
  const existing = history.find(sameSeat);
  const entry = {
    id: state.id,
    mode: state.mode || 'solo',
    side: state.your_side,
    debug: state.debug,
    gameStarted: state.game_started,
    winner: state.winner,
    status: state.status,
    closed: state.closed,
    boardSize: state.board_size,
    timestamp: existing ? existing.timestamp : Date.now(),
  };
  const filtered = history.filter((h) => !sameSeat(h));
  filtered.unshift(entry);
  try {
    localStorage.setItem('battleship_history', JSON.stringify(filtered.slice(0, 20)));
  } catch {
    return;
  }
  renderHistory();
}

function renderHistory() {
  const history = readHistory();
  if (!history.length) {
    gameHistoryEl.innerHTML = '<p class="history-empty">No past games found on this browser.</p>';
    return;
  }
  gameHistoryEl.innerHTML = '';
  history.forEach((entry) => {
    const item = document.createElement('button');
    item.className = 'history-item';

    let statusClass = 'in-progress';
    let statusText = 'In progress';
    if (entry.winner) {
      const isPvp = entry.mode === 'pvp';
      statusClass = 'completed';
      statusText = isPvp
        ? `Winner: ${entry.winner === 'host' ? 'Host' : 'Guest'}`
        : entry.winner === 'player'
          ? 'You won'
          : 'Computer won';
    } else if (!entry.gameStarted) {
      statusClass = 'completed';
      statusText = entry.closed ? 'Closed' : 'Setup';
    }

    const date = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '';
    item.innerHTML = `
      <div class="history-main">
        <div class="history-id"></div>
        <div class="history-row">
          <span class="history-status ${statusClass}">${statusText}</span>
          ${entry.mode === 'pvp' ? '<span class="history-debug">PvP</span>' : ''}
          ${entry.debug ? '<span class="history-debug">DEBUG</span>' : ''}
        </div>
        ${date ? `<div class="history-time">${date}</div>` : ''}
      </div>
      <span class="history-arrow">›</span>
    `;
    item.querySelector('.history-id').textContent = `${entry.side ? entry.side + ' · ' : ''}${entry.id}`;
    item.addEventListener('click', () => {
      if (entry.mode === 'pvp' && !['host', 'guest'].includes(entry.side)) {
        item.querySelector('.history-status').textContent = 'Open the original link to restore your seat.';
        return;
      }
      window.location.search = new URLSearchParams({
        game: entry.id,
        ...(entry.side ? { side: entry.side } : {}),
      });
    });
    gameHistoryEl.appendChild(item);
  });
}

function setBoardSize(size) {
  BOARD_SIZE = Number(size);
  document.documentElement.style.setProperty('--cell-size', BOARD_SIZE === 24 ? '22px' : '28px');
  resetGame();
}

function createEmptyBoard() {
  return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
}

function inBounds(x, y) {
  return x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE;
}

function getShipCells(startX, startY, size, orientation) {
  const cells = [];
  for (let i = 0; i < size; i++) {
    if (orientation === 'horizontal') cells.push([startX + i, startY]);
    else cells.push([startX, startY + i]);
  }
  return cells;
}

function canPlaceCells(board, cells, ignoreShipName = null) {
  for (const [cx, cy] of cells) {
    if (cx < 0 || cy < 0 || cx >= BOARD_SIZE || cy >= BOARD_SIZE) return false;
    const existing = board[cy][cx];
    if (existing && existing.ship && existing.ship.name !== ignoreShipName) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx,
          ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= BOARD_SIZE || ny >= BOARD_SIZE) continue;
        const neighbor = board[ny][nx];
        if (neighbor && neighbor.ship && neighbor.ship.name !== ignoreShipName) return false;
      }
    }
  }
  return true;
}

function canPlaceShip(board, size, x, y, orientation, ignoreShip = null) {
  return canPlaceCells(board, getShipCells(x, y, size, orientation), ignoreShip);
}

let selectedHull = 'Carrier';
let berth = [5, 5];
const fleetLimit = () => (BOARD_SIZE === 24 ? 24 : 18);
const tilesFree = () => fleetLimit() - playerShips.reduce((n, s) => n + s.size, 0);
const selectedSpec = () => SHIP_TYPES.find((t) => t.name === selectedHull);
const deployed = () => playerShips.find((t) => t.name === selectedHull);
const weaponFor = (name) => ABILITY_META[ABILITY_ORDER.find((k) => ABILITY_META[k].ship === name)];
const advice = (text) => (document.getElementById('yard-guidance').textContent = text);
function inspectHull(name) {
  selectedHull = name;
  const type = selectedSpec(),
    meta = weaponFor(name),
    placed = deployed();
  const previews = Array.from(document.querySelectorAll('#budget i:not(.used)'));
  previews.forEach((el, i) =>
    el.classList.toggle('potential', !placed && previews.length >= type.size && i < type.size),
  );
  playerSetupBoardEl
    .querySelectorAll('.ship-art-wrap')
    .forEach((el) => el.classList.toggle('selected', el.dataset.ship === name));
  for (const card of dockEl.children) card.setAttribute('aria-pressed', String(card.dataset.name === name));
  document.getElementById('readout').textContent = `${name} · ${meta.name} / ${meta.reload}`;
  shipInfoEl.textContent = meta.detail;
  document.getElementById('recall').disabled = !placed;
  document.getElementById('turn-hull').disabled = type.size === 1;
  advice(
    placed
      ? type.size === 1
        ? 'Deployed · Drag to move or remove from the fleet.'
        : 'Deployed · Tap the hull to rotate or drag to move.'
      : type.size > tilesFree()
        ? `Free ${type.size - tilesFree()} more ${type.size - tilesFree() === 1 ? 'tile' : 'tiles'} to deploy ${name}.`
        : `Place ${name} · Tap water or drag · Keep one tile clear`,
  );
  clearPreview();
}
function positionHull(x, y, commit = false) {
  const t = selectedSpec();
  if (dragState || deployed() || t.size > tilesFree()) return;
  const cells = cellsForAnchor(x, y, t.size, dockOrientations[t.name] || 'horizontal');
  const ok = canPlaceCells(playerBoard, cells);
  clearPreview();
  if (commit && ok) {
    placeShipAt(cells, t.name, t.size);
    renderDock();
    renderSetupBoard();
    return;
  }
  if (commit) advice('No room here · Keep one tile clear, even diagonally.');
  for (const [i, j] of cells)
    playerSetupBoardEl
      .querySelector(`.cell[data-x="${i}"][data-y="${j}"]`)
      ?.classList.add(ok ? 'ghost-valid' : 'ghost-damage');
}
playerSetupBoardEl.addEventListener('pointermove', (e) => {
  const c = e.target.closest('.cell');
  if (c && !dragState && e.pointerType === 'mouse') positionHull(+c.dataset.x, +c.dataset.y);
});
playerSetupBoardEl.addEventListener('pointerleave', () => {
  if (!dragState) clearPreview();
});
playerSetupBoardEl.addEventListener('keydown', (e) => {
  if (dragState) return;
  const dir = vectors[e.key.replace('Arrow', '').toLowerCase()];
  if (dir) {
    e.preventDefault();
    berth = berth.map((v, i) => Math.max(0, Math.min(BOARD_SIZE - 1, v + dir[i])));
    positionHull(...berth);
  } else if (e.key.toLowerCase() === 'r') {
    document.getElementById('turn-hull').click();
    positionHull(...berth);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    positionHull(...berth, true);
  }
});
document.getElementById('recall').onclick = () => {
  if (!deployed() || dragState) return;
  liftShip(deployed());
  renderDock();
  renderSetupBoard();
};
document.getElementById('turn-hull').onclick = () => {
  if (dragState) return;
  if (deployed()) rotateShipInPlace(deployed());
  else rotateDockShip(selectedHull);
  inspectHull(selectedHull);
};
function renderDock() {
  dockEl.innerHTML = '';
  SHIP_TYPES.forEach((type) => {
    const placed = playerShips.find((s) => s.name === type.name);
    const ability = ABILITY_ORDER.find((k) => ABILITY_META[k].ship === type.name);
    const orientation = dockOrientations[type.name] || 'horizontal';
    const shipDiv = document.createElement('div');
    shipDiv.className = 'ship';
    if (orientation === 'vertical') shipDiv.classList.add('vertical');
    shipDiv.dataset.name = type.name;
    shipDiv.dataset.size = type.size;
    shipDiv.classList.toggle('deployed', !!placed);
    shipDiv.classList.toggle('over', !placed && type.size > tilesFree());
    shipDiv.tabIndex = 0;
    shipDiv.setAttribute('role', 'button');
    const meta = ABILITY_META[ability];
    shipDiv.title = `${type.name} · ${type.size} tiles · ${meta.detail}`;
    shipDiv.setAttribute(
      'aria-label',
      `${shipDiv.title} · ${placed ? 'Deployed' : type.size > tilesFree() ? 'Over budget' : 'Available'}`,
    );
    shipDiv.innerHTML = `<span class="yard-sprite" style="--yard-length:${type.size}"><img src="${artPath(type.name)}" alt="" draggable="false"></span><span>${type.name}<small>${meta.name}</small></span><b>${placed ? '✓ ' : ''}${type.size}</b>`;
    shipDiv.addEventListener('keydown', (e) => {
      if (['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        inspectHull(type.name);
        playerSetupBoardEl.focus();
        positionHull(...berth);
      }
    });
    shipDiv.addEventListener('pointerdown', (e) => {
      if (dragState || e.button !== 0) return;
      inspectHull(type.name);
      if (placed || type.size > tilesFree()) return;
      onShipPointerDown(e, { name: type.name, size: type.size, from: 'dock', shipRef: null });
    });
    dockEl.appendChild(shipDiv);
  });
  inspectHull(selectedHull);
}

function artPath(name, state = 'intact') {
  return `art/${name.toLowerCase()}-${state}.svg`;
}

function artState(ship) {
  return ship.sunk ? 'sunk' : ship.hits > 0 ? 'scorched' : 'intact';
}

function damageReport() {
  const list = document.getElementById('battle-roster');
  list.replaceChildren(
    ...SHIP_TYPES.filter((t) => playerShips.some((s) => s.name === t.name)).map(({ name, size }) => {
      const ship = playerShips.find((s) => s.name === name);
      const row = document.createElement('li');
      row.title = `${name}: ${ship?.hits || 0} / ${size} hit`;
      row.setAttribute('aria-label', row.title);
      row.innerHTML = `<img alt="" src="${artPath(name, artState(ship))}"><span class="length">${Array.from({ length: size }, (_, i) => (i < ship.hits ? '<i class="damaged"></i>' : '<i></i>')).join('')}</span>`;
      return row;
    }),
  );
  document.getElementById('afloat').textContent =
    `${playerShips.filter((s) => !s.sunk).length} / ${playerShips.length} afloat`;
  document.getElementById('sunk').textContent =
    `${boardFxSnapshot(enemyBoardEl).wrecks.size} / ${lastState.enemy_ships.length} sunk`;
}
function coord(x, y) {
  return String.fromCharCode(65 + x) + (y + 1);
}
let pair = null;
function showReport(own, delta, after, before, order, state) {
  const sunk = [...after.wrecks].filter((n) => !before.wrecks.has(n));
  if (!delta.length && !sunk.length && !order) return;
  if (!own && order?.ability === 'doubletap') {
    if (order.shot === 1 && state.double_tap_pending === 1 && !state.winner) {
      pair = { delta, sunk };
      return;
    }
    if (pair) {
      delta = [...pair.delta, ...delta];
      sunk.unshift(...pair.sunk);
      pair = null;
    }
  }
  const board = own ? playerBoardEl : enemyBoardEl;
  board.latest = delta;
  highlightLast(board);
  const result = document.getElementById(own ? 'incoming' : 'outgoing');
  if (!own && order && order.ability !== 'spy')
    for (const { x, y } of [state.spy, state.wing].filter(Boolean)) {
      const dx = x - order.x,
        dy = y - order.y;
      const included =
        (order.ability === 'seeker' && Math.abs(dx) + Math.abs(dy) <= 1) ||
        (order.ability === 'range' && dx === 0 && dy === -1) ||
        (order.ability === 'sonar' && Math.max(Math.abs(dx), Math.abs(dy)) <= 1) ||
        (order.ability === 'flare' && [0, 1].includes(dx) && [0, 1].includes(dy));
      if (!included) delta = delta.filter((c) => c.x !== x || c.y !== y || c.kind !== 'intel-ship');
    }
  const hits = delta.filter((c) => c.kind === 'hit').length;
  const misses = delta.filter((c) => c.kind === 'miss').length;
  const contacts = delta.filter((c) => c.kind === 'intel-ship').length;
  const tally = (n, unit) => (n ? `${n} ${unit}${n > 1 ? (unit === 'miss' ? 'es' : 's') : ''}` : '');
  let label;
  if (['sonar', 'flare'].includes(order?.ability))
    label = `${coord(order.x, order.y)} · ${tally(contacts, 'new contact') || 'No new contacts'}`;
  else if (delta.length === 1)
    label = `${coord(delta[0].x, delta[0].y)} · ${hits ? 'Hit' : misses ? 'Miss' : 'Scanned'}`;
  else label = [tally(hits, 'hit'), tally(misses, 'miss')].filter(Boolean).join(' · ') || 'No new impacts';
  if (order?.ability === 'spy')
    label = `${coord(order.x, order.y)} · ${enemyIntel.get(`${order.x},${order.y}`) === 'ship' ? 'Contact' : 'Spy Sub moved'}`;
  else if (order?.ability === 'seeker' || order?.ability === 'range') {
    const point = delta.find((c) => ['hit', 'miss'].includes(c.kind)) || order;
    label =
      `${coord(point.x, point.y)} · ${hits ? 'Hit' : misses ? 'Miss' : 'Already struck'}` +
      (contacts ? ` · ${tally(contacts, 'new contact')}` : '');
  }
  if (sunk.length) label += ` · ${sunk.join(', ')} sunk`;
  result.textContent = label;
  result.classList.toggle('damage', !!hits);
  if (own) document.getElementById('mobile-report').textContent = `Incoming · ${label}`;
  if (!reducedMotion.matches)
    result.animate(
      [
        { opacity: 0.25, transform: 'translateX(-6px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 350 },
    );
}
let resultShown, lastCombatId;
function syncBattlePresentation(state) {
  statusEl.classList.toggle('your-turn', gameStarted && playerTurn && !state.winner);
  if (!gameEl.classList.contains('hidden')) damageReport();
  if (state.winner && resultShown !== state.id) {
    resultShown = state.id;
    const won = state.winner === (MY_SIDE || 'player');
    document.getElementById('result-kicker').textContent = won ? 'Victory' : 'Defeat';
    document.getElementById('result-title').textContent = won
      ? 'Enemy fleet destroyed'
      : 'Your fleet is at the bottom…';
    document.getElementById('result-detail').textContent = state.names
      ? `${state.names[state.winner]} wins!`
      : state.status || '';
    const popup = document.getElementById('battle-result');
    popup.classList.toggle('defeat', !won);
    if (!reducedMotion.matches && state.id === lastCombatId)
      setTimeout(() => {
        if (lastState?.winner && GAME_ID === state.id) popup.showModal();
      }, 1250);
    else popup.showModal();
  }
}

function abilityLabel(ability) {
  return ABILITY_META[ability]?.name || ability;
}

function boardToCells(board) {
  const ships = [];
  const out = board.map((row, y) =>
    row.map((cell, x) => {
      if (!cell) return null;
      if (cell.ship) {
        let ship = ships.find((s) => s.name === cell.ship);
        if (!ship) {
          ship = { name: cell.ship, cells: [] };
          ships.push(ship);
        }
        ship.cells.push([x, y]);
        return { ship, hit: cell.hit };
      }
      return { hit: cell.hit };
    }),
  );
  return { board: out, ships };
}

// Derive hull positions from the board, never from a ship record's cells.
function chartHulls(board, reveal) {
  const grouped = new Map();
  board.forEach((row, y) =>
    row.forEach((cell, x) => {
      const name = cell?.ship?.name;
      if (!name || (!reveal && !cell.hit)) return;
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push({ x, y, hit: cell.hit });
    }),
  );
  return SHIP_TYPES.flatMap(({ name, size }) => {
    const cells = grouped.get(name);
    if (cells?.length !== size) return [];
    const { x, y } = cells[0];
    const vertical = size > 1 && cells[1].x === x;
    if (!cells.every((cell, i) => cell.x === x + (vertical ? 0 : i) && cell.y === y + (vertical ? i : 0)))
      return [];
    const hits = cells.filter((cell) => cell.hit).length;
    return [{ name, x, y, size, vertical, state: hits === size ? 'sunk' : hits ? 'scorched' : 'intact' }];
  });
}

function renderChartHull(boardEl, hull) {
  const { name, x, y, size, vertical, state } = hull;
  const wrap = document.createElement('div');
  wrap.className = `ship-art-wrap ${vertical ? 'vertical' : ''}`;
  wrap.dataset.ship = name;
  wrap.dataset.x = x;
  wrap.dataset.y = y;
  wrap.dataset.state = state;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.gridArea = `${y + 1} / ${x + 1} / span ${vertical ? size : 1} / span ${vertical ? 1 : size}`;
  wrap.style.setProperty('--ship-size', size);
  const img = document.createElement('img');
  img.src = artPath(name, state);
  img.alt = '';
  img.draggable = false;
  wrap.appendChild(img);
  boardEl.appendChild(wrap);
}

function renderBoard(el, board, showShips, intelMap, isEnemy = false) {
  const layer = el.querySelector('.fx-layer') || document.createElement('div');
  layer.className = 'fx-layer';
  layer.setAttribute('aria-hidden', 'true');
  const current = document.createElement('div');
  current.className = 'current';
  current.setAttribute('aria-hidden', 'true');
  el.replaceChildren(current);
  el.style.gridTemplateColumns = `repeat(${BOARD_SIZE}, var(--cell-size))`;
  el.style.gridTemplateRows = `repeat(${BOARD_SIZE}, var(--cell-size))`;
  el.style.setProperty('--chart-size', BOARD_SIZE);
  const hulls = chartHulls(board, showShips);
  const wrecks = new Set(hulls.filter((hull) => hull.state === 'sunk').map((hull) => hull.name));
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.x = x;
      cell.dataset.y = y;
      const data = board[y][x];
      const key = `${x},${y}`;
      const intel = intelMap.get(key);

      if (data && data.hit) {
        cell.classList.add(data.ship ? 'hit' : 'miss');
        if (wrecks.has(data.ship?.name)) cell.classList.add('sunk');
      } else if (showShips && data && data.ship) {
        cell.classList.add('ship');
      } else if (intel === 'empty') {
        cell.classList.add('intel-empty');
      } else if (intel === 'ship') {
        cell.classList.add('intel-ship');
        if (showShips && data && data.ship) cell.classList.add('ship');
      }

      el.appendChild(cell);
    }
  }
  for (const [axis, text] of [
    ['columns', (i) => String.fromCharCode(65 + i)],
    ['rows', (i) => i + 1],
  ]) {
    const rail = document.createElement('div');
    rail.className = `chart-rail ${axis}`;
    rail.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < BOARD_SIZE; i++) {
      const label = document.createElement('span');
      label.textContent = text(i);
      rail.appendChild(label);
    }
    el.appendChild(rail);
  }
  hulls.forEach((hull) => renderChartHull(el, hull));
  el.appendChild(layer);
  highlightLast(el);
}
function highlightLast(board) {
  board.querySelectorAll('.latest').forEach((el) => el.classList.remove('latest'));
  for (const { x, y } of board.latest || []) {
    board.querySelector(`.cell[data-x="${x}"][data-y="${y}"]`)?.classList.add('latest');
  }
}

let placementBound = false;

function shipOrientation(ship) {
  const cells = ship.cells.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (cells.length < 2) return 'horizontal';
  return cells[0][0] === cells[1][0] ? 'vertical' : 'horizontal';
}

function cellsForAnchor(hx, hy, size, orientation) {
  const half = Math.round((size - 1) / 2);
  if (orientation === 'horizontal') return getShipCells(hx - half, hy, size, 'horizontal');
  return getShipCells(hx, hy - half, size, 'vertical');
}

function bindPlacement() {
  if (placementBound) return;
  placementBound = true;
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragEnd);
  document.addEventListener('pointercancel', onDragEnd);

  // Delegated pointerdown on the setup board to lift a placed ship.
  playerSetupBoardEl.addEventListener('pointerdown', (e) => {
    if (gameStarted) return;
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const data = playerBoard[y] && playerBoard[y][x];
    if (dragState || e.button !== 0) return;
    if (!data?.ship) {
      const start = [e.clientX, e.clientY];
      const drop = (ev) => {
        if (ev.pointerId === e.pointerId && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 8)
          positionHull(x, y, true);
      };
      const ctrl = new AbortController();
      document.addEventListener(
        'pointerup',
        (ev) => {
          ctrl.abort();
          drop(ev);
        },
        { signal: ctrl.signal },
      );
      document.addEventListener('pointercancel', () => ctrl.abort(), { signal: ctrl.signal });
      return;
    }
    if (data && data.ship) {
      inspectHull(data.ship.name);
      onShipPointerDown(e, { name: data.ship.name, size: data.ship.size, from: 'board', shipRef: data.ship });
    }
  });
}

function onShipPointerDown(e, info) {
  if (gameStarted || dragState || e.button !== 0) return;
  e.preventDefault();
  const target = e.currentTarget;
  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const pointerType = e.pointerType || 'mouse';

  dragState = {
    info,
    startX,
    startY,
    pointerId,
    pointerType,
    lastX: startX,
    lastY: startY,
    moved: false,
    active: false,
    target,
    longPressTimer: null,
    originCells: null,
    orientation: 'horizontal',
  };

  // Touch: long-press to lift and drag. Mouse: drag on move threshold.
  if (pointerType === 'touch') {
    dragState.longPressTimer = setTimeout(() => beginDrag(dragState), 400);
  }
  try {
    target.setPointerCapture(pointerId);
  } catch (_) {}
}

function beginDrag(state) {
  if (state.active) return;
  if (!dragState || dragState !== state) return;
  state.active = true;
  if (state.longPressTimer) {
    clearTimeout(state.longPressTimer);
    state.longPressTimer = null;
  }

  const { info } = state;
  if (info.from === 'board' && info.shipRef) {
    state.originCells = info.shipRef.cells.slice();
    liftShip(info.shipRef);
    state.orientation = shipOrientation(info.shipRef);
  } else {
    state.orientation = dockOrientations[info.name] || 'horizontal';
  }

  state.target.classList.add('dragging');
  renderSetupBoard();
  updateDragGhost(state);
}

function onDragMove(e) {
  if (!dragState) return;
  const s = dragState;
  if (e.pointerId !== s.pointerId) return;
  s.lastX = e.clientX;
  s.lastY = e.clientY;
  const dx = e.clientX - s.startX;
  const dy = e.clientY - s.startY;
  if (!s.active) {
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      s.moved = true;
      if (s.longPressTimer) {
        clearTimeout(s.longPressTimer);
        s.longPressTimer = null;
      }
      beginDrag(s);
    }
    return;
  }
  updateDragGhost(s);
}

function updateDragGhost(s) {
  clearPreview();
  const el = document.elementFromPoint(s.lastX, s.lastY);
  if (!el) {
    dockEl.classList.remove('drop-target');
    return;
  }
  const dockHit = dockEl.contains(el);
  const cellEl = playerSetupBoardEl.contains(el) ? el.closest('.cell') : null;
  if (!cellEl) {
    dockEl.classList.toggle('drop-target', dockHit);
    return;
  }
  dockEl.classList.remove('drop-target');
  const hx = Number(cellEl.dataset.x);
  const hy = Number(cellEl.dataset.y);
  const cells = cellsForAnchor(hx, hy, s.info.size, s.orientation);
  const valid = canPlaceCells(playerBoard, cells, s.info.name);
  cells.forEach(([cx, cy]) => {
    const c = playerSetupBoardEl.querySelector(`.cell[data-x="${cx}"][data-y="${cy}"]`);
    if (c) c.classList.add(valid ? 'ghost-valid' : 'ghost-damage');
  });
}

function onDragEnd(e) {
  if (!dragState) return;
  const s = dragState;
  if (e.pointerId !== s.pointerId) return;
  dragState = null;
  if (s.longPressTimer) {
    clearTimeout(s.longPressTimer);
    s.longPressTimer = null;
  }

  if (e.type === 'pointercancel') {
    snapBack(s);
    s.target.classList.remove('dragging');
    dockEl.classList.remove('drop-target');
    renderSetupBoard();
    return;
  }
  if (!s.active) {
    // Tap/click (no drag): rotate.
    if (s.info.shipRef && s.info.size > 1) rotateShipInPlace(s.info.shipRef);
    clearPreview();
    return;
  }

  s.target.classList.remove('dragging');
  dockEl.classList.remove('drop-target');
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const dockHit = el && dockEl.contains(el);
  const cellEl = el && playerSetupBoardEl.contains(el) ? el.closest('.cell') : null;

  if (dockHit) {
    // Return to the ship yard, resetting to horizontal.
    delete dockOrientations[s.info.name];
  } else if (cellEl) {
    const hx = Number(cellEl.dataset.x);
    const hy = Number(cellEl.dataset.y);
    const cells = cellsForAnchor(hx, hy, s.info.size, s.orientation);
    if (canPlaceCells(playerBoard, cells, s.info.name)) {
      placeShipAt(cells, s.info.name, s.info.size);
    } else {
      snapBack(s);
    }
  } else {
    snapBack(s);
  }

  renderDock();
  renderSetupBoard();
  clearPreview();
  startBtn.disabled = !playerShips.length || tilesFree() < 0;
}

function snapBack(s) {
  if (s.originCells) {
    placeShipAt(s.originCells, s.info.name, s.info.size);
  }
  // From dock with no origin: ship simply returns to the yard.
}

function placeShipAt(cells, name, size) {
  const ship = { name, size, cells: cells.map(([a, b]) => [a, b]), hits: 0, sunk: false, cooldown: 0 };
  cells.forEach(([cx, cy]) => {
    playerBoard[cy][cx] = { ship, hit: false };
  });
  playerShips.push(ship);
  delete dockOrientations[name];
}

function liftShip(ship) {
  ship.cells.forEach(([cx, cy]) => {
    playerBoard[cy][cx] = null;
  });
  playerShips = playerShips.filter((s) => s !== ship);
}

function rotatedCandidates(ship, orientation) {
  const xs = ship.cells.map((c) => c[0]);
  const ys = ship.cells.map((c) => c[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const half = (ship.size - 1) / 2;
  const ints = (v) => (v % 1 === 0 ? [v] : [Math.floor(v), Math.ceil(v)]);
  const candidates = [];
  if (orientation === 'horizontal') {
    for (const x0 of ints(cx - half))
      for (const y0 of ints(cy)) {
        candidates.push(getShipCells(x0, y0, ship.size, 'horizontal'));
      }
  } else {
    for (const x0 of ints(cx))
      for (const y0 of ints(cy - half)) {
        candidates.push(getShipCells(x0, y0, ship.size, 'vertical'));
      }
  }
  return candidates;
}

function rotateShipInPlace(ship) {
  if (gameStarted) return;
  const cur = shipOrientation(ship);
  const target = cur === 'horizontal' ? 'vertical' : 'horizontal';
  for (const cells of rotatedCandidates(ship, target)) {
    if (canPlaceCells(playerBoard, cells, ship.name)) {
      ship.cells.forEach(([cx, cy]) => {
        playerBoard[cy][cx] = null;
      });
      ship.cells = cells.map(([a, b]) => [a, b]);
      cells.forEach(([cx, cy]) => {
        playerBoard[cy][cx] = { ship, hit: false };
      });
      renderSetupBoard();
      return;
    }
  }
  showToast("Can't rotate here.");
}

function rotateDockShip(name) {
  const cur = dockOrientations[name] || 'horizontal';
  dockOrientations[name] = cur === 'horizontal' ? 'vertical' : 'horizontal';
  renderDock();
}

function clearPreview() {
  playerSetupBoardEl
    .querySelectorAll('.ghost-valid,.ghost-damage')
    .forEach((el) => el.classList.remove('ghost-valid', 'ghost-damage'));
}

function renderSetupBoard() {
  updateDoctrine();
  renderBoard(playerSetupBoardEl, playerBoard, true, new Map());
  const free = tilesFree();
  document.getElementById('placed').textContent =
    `${playerShips.length} ship${playerShips.length === 1 ? '' : 's'} · ${free} / ${fleetLimit()} tiles free`;
  document.getElementById('budget').innerHTML = Array.from(
    { length: fleetLimit() },
    (_, i) => `<i class="${i < fleetLimit() - free ? 'used' : ''}"></i>`,
  ).join('');
  document.getElementById('grid-size').textContent = `${BOARD_SIZE} × ${BOARD_SIZE}`;
  document.getElementById('recon').hidden = BOARD_SIZE === 24;
  inspectHull(selectedHull);
  startBtn.disabled = resetBtn.disabled = !playerShips.length;
}

function resetGame() {
  playerShips = [];
  playerBoard = createEmptyBoard();
  enemyBoard = createEmptyBoard();
  dragState = null;
  dockOrientations = {};
  gameStarted = false;
  playerTurn = false;
  actionMode = 'basic';
  doubleTapPending = 0;
  targetMode = null;
  playerIntel = new Map();
  enemyIntel = new Map();
  GAME_ID = null;
  MY_SIDE = null;

  setupEl.classList.remove('hidden');
  gameEl.classList.add('hidden');
  controlsEl.classList.add('hidden');
  pvpLobbyEl.classList.add('hidden');
  pvpFooterEl.classList.add('hidden');
  hamburgerMenu.classList.add('hidden');
  setupEl.classList.remove('guest-only');
  enemyBoardEl.classList.remove('debug');
  startBtn.textContent = 'Start Game';
  startBtn.disabled = true;
  shipInfoEl.textContent = '';
  statusEl.classList.remove('your-turn');
  statusEl.textContent = 'Place your fleet. Tap or click a ship to rotate, drag to place.';

  renderDock();
  renderSetupBoard();
  bindPlacement();
  renderHistory();
}

function serializableBoard() {
  return playerBoard.map((row) =>
    row.map((cell) => {
      if (!cell) return null;
      return { ship: cell.ship ? cell.ship.name : null, hit: cell.hit };
    }),
  );
}

function inviteLink(id) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.search = new URLSearchParams({ game: id, side: 'guest' });
  return url.href;
}

async function startGame() {
  if (!playerShips.length || tilesFree() < 0) {
    showToast('Deploy at least one ship before starting.');
    return;
  }
  DEBUG_MODE = debugToggle.checked;
  GAME_MODE = modeSelect.value;

  const payload = {
    mode: GAME_MODE,
    debug: DEBUG_MODE,
    board_size: BOARD_SIZE,
    player_board: serializableBoard(),
    perks: selected,
  };

  try {
    const res = await fetch(`${API_URL}/games`, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.game) {
      statusEl.textContent = 'Failed to start game. Is the Battleship service running?';
      return;
    }
    GAME_ID = data.game.id;
    MY_SIDE = GAME_MODE === 'pvp' ? 'host' : null;
    rememberSeat(data.seat);
    window.history.replaceState(null, '', `?game=${GAME_ID}${MY_SIDE ? '&side=host' : ''}`);
    applyState(data.game);
    scrollHome();
  } catch (e) {
    statusEl.textContent = 'Failed to start game. Is the Battleship service running?';
  }
}

async function joinPvpGame() {
  if (!playerShips.length || tilesFree() < 0) {
    showToast('Deploy at least one ship before joining.');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/games/${GAME_ID}/join`, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player_board: serializableBoard(), perks: selected }),
    });
    const data = await res.json();
    if (!res.ok || !data.game) {
      statusEl.textContent = data.error || 'Failed to join game.';
      return;
    }
    MY_SIDE = 'guest';
    rememberSeat(data.seat);
    applyState(data.game);
  } catch (e) {
    statusEl.textContent = 'Failed to join game. Is the Battleship service running?';
  }
}

let pollTimer = null;

async function loadGame() {
  if (!GAME_ID) return false;
  try {
    const id = GAME_ID,
      stamp = ++generation;
    const gameUrl = `${API_URL}/games/${encodeURIComponent(id)}`;
    const url = MY_SIDE ? `${gameUrl}?side=${MY_SIDE}` : gameUrl;
    const res = await fetch(url, {
      headers: seatHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (
      stamp !== generation ||
      sending ||
      launching ||
      GAME_ID !== id ||
      data.game?.id !== id ||
      (data.game.mode === 'pvp' && !MY_SIDE)
    )
      return false;
    if (uncertain) {
      uncertain = false;
      renderAbilityBar();
    }
    if (data.game.matched && lastState?.id === id) {
      syncChat(data.game.chat);
      lastState.chat = data.game.chat;
    }
    if (JSON.stringify(lastState) !== JSON.stringify(data.game)) applyState(data.game);
    return true;
  } catch (e) {
    return false;
  }
}

function chartFxDelta(before, after) {
  return Array.from(after, ([cell, kind]) => {
    const [x, y] = cell.split(',').map(Number);
    return before.get(cell) !== kind ? { x, y, kind } : null;
  }).filter(Boolean);
}

function chartFxConfirmed(order, state, delta, spent = false) {
  if (!order || state.target_mode) return false;
  if (order.ability === 'broadside' || order.ability === 'torpedo') return !!order.dir;
  return delta.length > 0 || spent;
}

function chartFxPlan(order, delta, reduced, secondDelay = 0) {
  const { ability, x, y, dir } = order;
  const fx = [];
  const add = (style, x, y, delay = 0) => fx.push({ style, x, y, delay });
  const impact = ({ x, y, kind }, delay) =>
    add(kind === 'hit' ? 'fx-burst' : kind === 'miss' ? 'fx-ring' : 'fx-resolve', x, y, delay);
  const direction = vectors[dir];
  const path = direction ? lane({ x, y }, dir, ability).map(([x, y]) => ({ x, y })) : [];
  const lengthToContact = path.findIndex((p) =>
    delta.some((c) => c.kind === 'hit' && c.x === p.x && c.y === p.y),
  );
  const run = lengthToContact === -1 ? path : path.slice(0, lengthToContact + 1);
  if (reduced) {
    if (delta.length) delta.forEach((c) => impact(c, 0));
    else if (ability === 'torpedo' && run.length) add('fx-ring', run.at(-1).x, run.at(-1).y);
    else add('fx-resolve', x, y);
    return fx;
  }
  switch (ability) {
    case 'seeker': {
      const target = delta[0] || { x, y, kind: 'miss' };
      fx.push({ style: 'fx-seeker', x: target.x, y: target.y, dx: x - target.x, dy: y - target.y, delay: 0 });
      impact(target, 580);
      break;
    }
    case 'airstrike':
      add('fx-jet', x, y);
      delta.forEach((c) => impact(c, 510));
      break;
    case 'broadside':
      add('fx-flash-small', x, y);
      path.forEach((p, i) => {
        add('fx-tracer', p.x, p.y, i * 280);
        const c = delta.find((c) => c.x === p.x && c.y === p.y);
        if (c) impact(c, i * 280 + 235);
      });
      break;
    case 'torpedo':
      run.forEach((p, i) => {
        add('fx-wake', p.x, p.y, i * 160);
        const c = delta.find((c) => c.x === p.x && c.y === p.y);
        if (c) impact(c, (i + 1) * 160);
      });
      if (!delta.length && run.length) add('fx-ring', run.at(-1).x, run.at(-1).y, run.length * 160);
      break;
    case 'flare':
    case 'sonar':
      [0, 180, 360].forEach((delay) => add('fx-ping-ring', x, y, delay));
      delta.forEach((c) => impact(c, 220));
      break;
    default:
      add('fx-tracer', x, y, secondDelay);
      delta.forEach((c) => impact(c, secondDelay + 235));
  }
  return fx;
}

function boardFxSnapshot(board) {
  const cells = new Map();
  for (const cell of board.querySelectorAll('.cell:is(.hit,.miss,.intel-ship,.intel-empty)')) {
    cells.set(
      `${cell.dataset.x},${cell.dataset.y}`,
      ['hit', 'miss', 'intel-ship', 'intel-empty'].find((type) => cell.classList.contains(type)),
    );
  }
  const wrecks = new Set(
    Array.from(board.querySelectorAll('[data-state="sunk"]'), (hull) => hull.dataset.ship),
  );
  return { cells, wrecks };
}

let doubleTapImpact = -Infinity;

function emitChartFx(board, { style, x, y, delay = 0 }, direction) {
  const layer = board.querySelector('.fx-layer');
  if (!layer || document.querySelectorAll('.fx-layer > .fx').length >= 40) return;
  const cell = board.querySelector(`.cell[data-x="${x}"][data-y="${y}"]`);
  if (!cell) return;
  const node = document.createElement(style === 'fx-jet' ? 'img' : 'div');
  node.className = `fx ${style}`;
  node.dataset.x = x;
  node.dataset.y = y;
  node.style.animationDelay = `${delay}ms`;
  const rect = cell.getBoundingClientRect();
  const origin = layer.getBoundingClientRect();
  if (style === 'fx-jet') {
    const wingspan = rect.width * 4.5;
    node.src = 'design/redesign-2026/assets/fx/jet.svg';
    node.alt = '';
    node.style.setProperty('--cell-px', `${rect.width}px`);
    node.style.setProperty('--fx-travel-in', `${origin.right - rect.left}px`);
    node.style.setProperty('--fx-travel-out', `${origin.left - rect.left - wingspan}px`);
    node.style.width = `${wingspan}px`;
  } else if (style === 'fx-tracer') {
    node.style.setProperty(
      '--fx-angle',
      `${{ up: -90, down: 90, left: 180, right: 0 }[direction] ?? -30}deg`,
    );
    node.style.width = `${rect.width}px`;
  } else {
    node.style.width = `${rect.width}px`;
    node.style.height = `${rect.height}px`;
    if (style === 'fx-wake' && (direction === 'up' || direction === 'down')) node.style.rotate = '90deg';
  }
  node.style.left = `${rect.left - origin.left}px`;
  node.style.top = `${rect.top - origin.top + (style === 'fx-tracer' || style === 'fx-wake' ? rect.height / 2 : 0)}px`;
  node.addEventListener('animationend', () => node.remove(), { once: true });
  layer.appendChild(node);
  setTimeout(() => node.remove(), delay + 1700);
}

function playNewWrecks(board, before, own) {
  const messages = [];
  for (const hull of board.querySelectorAll('.ship-art-wrap[data-state="sunk"]')) {
    const name = hull.dataset.ship;
    if (before.wrecks.has(name)) continue;
    if (!reducedMotion.matches) {
      const x = +hull.dataset.x,
        y = +hull.dataset.y;
      const vert = hull.classList.contains('vertical');
      const size = SHIP_TYPES.find((t) => t.name === name).size;
      salvo(
        board,
        Array.from({ length: size }, (_, i) => ({
          style: 'fx-sunk-foam',
          x: x + (vert ? 0 : i),
          y: y + (vert ? i : 0),
          delay: 260 + i * 85,
        })),
      );
      hull.classList.add('fx-sunk');
      hull.addEventListener('animationend', () => hull.classList.remove('fx-sunk'), { once: true });
      for (const [style, delay] of [
        ['fx-sunk-foam', 0],
        ['fx-smoke', 0],
        ['fx-smoke', 160],
      ]) {
        emitChartFx(board, { style, x: Number(hull.dataset.x), y: Number(hull.dataset.y), delay });
      }
    }
    const ability = ABILITY_ORDER.find((key) => ABILITY_META[key].ship === name);
    messages.push(own ? `${name} sunk — ${abilityLabel(ability)} lost` : `Enemy ${name} sunk`);
  }
  return messages;
}

function playConfirmedEffects(board, before, state, order = null, own = false) {
  const after = boardFxSnapshot(board);
  const delta = chartFxDelta(before.cells, after.cells);
  if (own || (order && !state.target_mode)) showReport(own, delta, after, before, order, state);
  if (own) {
    const hits = delta.filter((c) => c.kind === 'hit');
    if (hits.length && !reducedMotion.matches) {
      board.classList.remove('fx-shake');
      void board.offsetWidth;
      board.classList.add('fx-shake');
      setTimeout(() => board.classList.remove('fx-shake'), 270);
    }
    const incoming = delta
      .filter((c) => c.kind === 'hit' || c.kind === 'miss')
      .map((c) => ({ ...c, style: c.kind === 'hit' ? 'fx-burst' : 'fx-incoming' }));
    incoming.forEach((fx) => emitChartFx(board, fx));
    salvo(board, incoming);
  } else if (['sonar', 'flare'].includes(order?.ability)) {
    const plan = chartFxPlan(order, delta, reducedMotion.matches);
    plan.forEach((fx) => emitChartFx(board, fx));
    salvo(board, plan);
  }
  return playNewWrecks(board, before, own);
}

function recordEffectOrder(ability, x, y, dir) {
  const ship = playerShips.find((s) => s.name === ABILITY_META[ability].ship);
  return {
    ability,
    x,
    y,
    dir,
    id: GAME_ID,
    yourTurn: playerTurn,
    cooldown: ship?.cooldown || 0,
    shot: doubleTapPending ? 2 : 1,
    before: boardFxSnapshot(enemyBoardEl),
  };
}

function applyState(state, order = null) {
  if (!state) return;
  if (sweep || heading) resetAim();
  const continuing = lastState?.id === state.id && lastState.game_started && gameStarted;
  const ownBefore = continuing ? boardFxSnapshot(playerBoardEl) : null;
  const enemyBefore = continuing ? order?.before || boardFxSnapshot(enemyBoardEl) : null;
  if (!continuing) {
    for (const board of [playerBoardEl, enemyBoardEl]) board.querySelector('.fx-layer')?.remove();
    doubleTapImpact = -Infinity;
    pair = null;
  }
  renderState(state);
  syncBattlePresentation(state);
  if (gameStarted) lastCombatId = state.id;
  if (gameStarted) resetAim();
  if (continuing && (state.game_started || state.winner)) {
    const messages = [
      ...playConfirmedEffects(enemyBoardEl, enemyBefore, state, order),
      ...playConfirmedEffects(playerBoardEl, ownBefore, state, null, true),
    ];
    if (messages.length) showToast(messages.join(' · '));
  }
}

function renderState(state) {
  const previous = lastState;
  lastState = state;
  GAME_ID = state.id;
  GAME_MODE = state.mode;
  BOARD_SIZE = state.board_size;
  DEBUG_MODE = state.debug;
  gameStarted = state.game_started;
  const pvp = state.mode === 'pvp';
  const battle = !!(gameStarted || state.winner);
  const waiting = pvp && !state.matched && !battle && MY_SIDE === 'host';
  setupEl.classList.toggle('hidden', battle || waiting);
  gameEl.classList.toggle('hidden', !battle);
  controlsEl.classList.toggle('hidden', !battle || !!state.winner);
  pvpLobbyEl.classList.toggle('hidden', !waiting);
  document.body.classList.toggle('in-battle', battle);
  document.getElementById('debug-menu-option').classList.toggle('hidden', pvp || battle);
  statusEl.classList.remove('notice');
  saveGameToHistory(state);
  if (pvp && !state.winner) ensurePvpPolling();
  else clearInterval(pollTimer);
  if (state.matched && matchRadio(state, battle)) return;
  if (waiting) {
    pvpLinkEl.value = inviteLink(state.id);
    updateLobbyStatus(state);
    return;
  }
  if (!battle) {
    if (previous?.id !== state.id) {
      playerShips = [];
      playerBoard = createEmptyBoard();
      boardSizeSelect.value = String(BOARD_SIZE);
      startBtn.textContent = state.matched ? 'Ready' : 'Join Game';
      startBtn.disabled = true;
      renderDock();
      renderSetupBoard();
      bindPlacement();
    }
    return;
  }
  if (!previous?.game_started && !previous?.winner) scrollHome();
  playerTurn = !!(gameStarted && (pvp ? state.is_your_turn : state.player_turn));
  targetMode = playerTurn ? state.target_mode : null;
  doubleTapPending = playerTurn && state.double_tap_pending === 1 ? 1 : 0;
  if (state.bonus) actionMode = 'basic';
  else if (targetMode) actionMode = targetMode.ability;
  else if (doubleTapPending) actionMode = 'doubletap';
  else if (!pvp || !playerTurn || !previous?.is_your_turn || previous.target_mode) actionMode = 'basic';
  playerIntel = new Map();
  enemyIntel = new Map(Object.entries((pvp ? state.your_intel : state.player_intel) || {}));
  playerBoard = boardToCells(pvp ? state.your_board : state.player_board).board;
  playerShips = pvp ? state.your_ships : state.player_ships;
  loadEnemyChart(state);
  statusEl.textContent = state.status;
  enemyBoardEl.classList.toggle('debug', DEBUG_MODE || !!state.winner);
  renderBoard(playerBoardEl, playerBoard, true, playerIntel);
  renderBoard(enemyBoardEl, enemyBoard, DEBUG_MODE || !!state.winner, enemyIntel, true);
  paintSpy(state, previous);
  renderPerks(state);
  bindEnemyBoard();
  renderAbilityBar();
}

const vectors = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const directional = () => actionMode === 'broadside' || actionMode === 'torpedo';
let cursor = { x: 5, y: 5 },
  sweep = null,
  heading = null,
  sending = false,
  uncertain = false,
  generation = 0;
const canFire = () => gameStarted && playerTurn && !sending && !uncertain && !lastState?.winner;
const cellAt = (x, y) => enemyBoardEl.querySelector(`.cell[data-x="${x}"][data-y="${y}"]`);
function lane({ x, y }, dir, weapon) {
  if (!vectors[dir]) return [];
  const [dx, dy] = vectors[dir],
    cells = [];
  for (
    let i = 0;
    i <
    (weapon === 'torpedo'
      ? typeof lastState !== 'undefined' && lastState?.perks?.includes('extended')
        ? 6
        : 4
      : 3);
    i++
  ) {
    const a = x + dx * i,
      b = y + dy * i;
    if (!inBounds(a, b)) break;
    cells.push([a, b]);
  }
  return cells;
}
function legal(cells) {
  return cells.length > 0 && (actionMode === 'torpedo' || cells.length === 3);
}
function resetAim() {
  sweep = null;
  heading = null;
  clearAbilityPreview();
  if (targetMode) {
    cursor = { x: targetMode.x, y: targetMode.y };
    cellAt(cursor.x, cursor.y)?.classList.add('origin');
  }
}
function paintLane(origin, dir, dragging) {
  clearAbilityPreview();
  const path = lane(origin, dir, actionMode);
  heading = legal(path) ? dir : null;
  cellAt(origin.x, origin.y)?.classList.add('origin');
  if (heading) {
    markChartPreview(path);
    path.forEach(([x, y]) => cellAt(x, y).classList.add('lane'));
    const [x, y] = path.at(-1);
    updateTargetingBanner(
      `${coord(origin.x, origin.y)} → ${coord(x, y)} · ${dragging ? 'Release' : 'Enter'} to fire`,
    );
  } else
    updateTargetingBanner(
      actionMode === 'broadside' ? 'Sweep across three cells inside the chart' : 'Sweep to set the run',
    );
}
function moveSweep(e) {
  if (!sweep || sweep.id !== e.pointerId || !canFire()) return;
  const { origin } = sweep;
  const r = cellAt(origin.x, origin.y).getBoundingClientRect();
  const dx = (e.clientX - r.left) / r.width - 0.5,
    dy = (e.clientY - r.top) / r.height - 0.5;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  const range = horizontal ? dx : dy;
  const dir = horizontal ? (range > 0 ? 'right' : 'left') : range > 0 ? 'down' : 'up';
  const chart = enemyBoardEl.getBoundingClientRect();
  const inside =
    e.clientX >= chart.left &&
    e.clientX <= chart.right &&
    e.clientY >= chart.top &&
    e.clientY <= chart.bottom;
  const axis = inside && Math.abs(range) >= (actionMode === 'broadside' ? 1.5 : 0.65) ? dir : null;
  if (axis !== sweep.axis) {
    sweep.axis = axis;
    paintLane(origin, axis, true);
  }
}
function bindEnemyBoard() {
  if (enemyBoardEl.dataset.bound) return;
  enemyBoardEl.dataset.bound = 'true';
  enemyBoardEl.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.cell');
    if (!c || !canFire() || !e.isPrimary || e.button !== 0) return;
    if (!directional()) {
      if (e.pointerType === 'touch') previewAbility(c, true);
      return;
    }
    e.preventDefault();
    enemyBoardEl.focus({ preventScroll: true });
    cursor = targetMode || { x: +c.dataset.x, y: +c.dataset.y };
    sweep = { origin: cursor, id: e.pointerId, start: e.timeStamp };
    enemyBoardEl.setPointerCapture(e.pointerId);
    moveSweep(e);
  });
  enemyBoardEl.addEventListener('pointermove', (e) => {
    if (sweep) return moveSweep(e);
    const cell = e.target.closest('.cell');
    if (!canFire() || !cell || targetMode || e.pointerType === 'touch') return;
    cursor = { x: +cell.dataset.x, y: +cell.dataset.y };
    heading = null;
    previewAbility(cell, true);
  });
  enemyBoardEl.addEventListener('pointerleave', () => {
    if (!sweep && !heading) resetAim();
  });
  enemyBoardEl.addEventListener('pointercancel', () => {
    resetAim();
    updateTargetingBanner();
  });
  enemyBoardEl.addEventListener('pointerup', (e) => {
    if (!sweep || sweep.id !== e.pointerId) return;
    moveSweep(e);
    const { origin, start } = sweep,
      dir = heading;
    resetAim();
    if (!dir || (e.pointerType === 'touch' && e.timeStamp - start < 150)) {
      updateTargetingBanner(
        targetMode
          ? null
          : actionMode === 'broadside'
            ? 'Sweep two cells for a Broadside wall'
            : 'Sweep a direction to set the run',
      );
      return;
    }
    handleEnemyClick(origin.x, origin.y, dir);
  });
  enemyBoardEl.addEventListener('click', (e) => {
    const c = e.target.closest('.cell');
    if (c && !directional()) handleEnemyClick(+c.dataset.x, +c.dataset.y);
  });
  enemyBoardEl.addEventListener('keydown', (e) => {
    if (!canFire() || sweep) return;
    const dir = e.key.replace('Arrow', '').toLowerCase();
    if (Object.hasOwn(vectors, dir)) {
      e.preventDefault();
      const [dx, dy] = vectors[dir];
      if (!targetMode && inBounds(cursor.x + dx, cursor.y + dy))
        cursor = { x: cursor.x + dx, y: cursor.y + dy };
      if (directional()) paintLane(cursor, dir, false);
      else {
        previewAbility(cellAt(cursor.x, cursor.y), true);
        updateTargetingBanner(`Your turn · ${ABILITY_META[actionMode].name} · ${coord(cursor.x, cursor.y)}`);
      }
    } else if (['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat && (!directional() || heading)) handleEnemyClick(cursor.x, cursor.y, heading);
    }
  });
}
window.addEventListener('blur', () => {
  if (sweep) {
    resetAim();
    updateTargetingBanner();
  }
});
async function handleEnemyClick(x, y, dir) {
  if (!canFire() || !inBounds(x, y)) return;
  if (actionMode === 'spy' && !canStep(x, y)) {
    updateTargetingBanner('Move one tile · Choose a highlighted neighbor');
    return;
  }
  const aimed = directional();
  if (aimed && !legal(lane({ x, y }, dir, actionMode))) return;
  if (['basic', 'doubletap', 'range'].includes(actionMode) && enemyBoard[y][x]?.hit) {
    updateTargetingBanner('Already struck · Choose another cell');
    return;
  }
  const order = recordEffectOrder(actionMode, x, y, dir);
  const seat = MY_SIDE ? `?side=${MY_SIDE}` : '';
  async function request(path, body) {
    const res = await fetch(
      `${API_URL}/games/${order.id}${path}${seat}`,
      body
        ? {
            method: 'POST',
            headers: { ...seatHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(9000),
          }
        : { headers: seatHeaders(), cache: 'no-store', signal: AbortSignal.timeout(9000) },
    );
    if (!res.ok) throw Error('Order not acknowledged');
    const { game } = await res.json();
    if (game?.id !== order.id || order.id !== GAME_ID || (MY_SIDE && game.your_side !== MY_SIDE))
      throw Error('Match changed');
    return game;
  }
  sending = true;
  generation++;
  resetAim();
  renderAbilityBar();
  updateTargetingBanner('Transmitting…');
  try {
    // Refresh an existing lock. Never send direction for an unmatched anchor.
    let game = targetMode
      ? await request('')
      : await request('/action', {
          action: order.ability,
          x,
          y,
          ...(order.ability === 'spy' && spyUnit ? { unit: spyUnit } : {}),
        });
    if (aimed) {
      const lock = game.target_mode;
      if (
        lock?.ability !== order.ability ||
        lock.x !== x ||
        lock.y !== y ||
        game.winner ||
        game.is_your_turn === false
      ) {
        applyState(game);
        return;
      }
      game = await request('/direction', { direction: dir });
    }
    if (game.target_mode) {
      applyState(game);
      return;
    }
    if (order.ability === 'spy') {
      actionMode = 'basic';
      applyState(game, order);
      return;
    }
    await paceComputerTurn({ game }, order);
  } catch (err) {
    // Lost responses are ambiguous. Read, never replay a command.
    if (order.id === GAME_ID) {
      uncertain = true;
      try {
        const latest = await request('');
        uncertain = false;
        applyState(latest);
        showToast('Connection restored · Check the chart before firing.');
      } catch {
        showToast('Could not confirm the shot. Reload to reconnect.', 6000);
      }
    }
  } finally {
    sending = false;
    renderAbilityBar();
    resetAim();
  }
}

function loadEnemyChart(state) {
  enemyBoard = boardToCells(state.enemy_board).board;
  // The API still scrubs the board for a non-debug finished game. Only after
  // it confirms a winner may we restore unshot hull cells from its fleet list.
  if (state.winner && !state.debug) {
    for (const ship of state.enemy_ships) {
      for (const [x, y] of ship.cells) {
        if (!enemyBoard[y][x]) enemyBoard[y][x] = { ship, hit: false };
      }
    }
  }
}

// Keep the previous chart visible during travel. Only confirmed strikes participate;
// the normal render commits reports, wrecks and any end-of-game reveal after landing.
async function flyStrike(order, state) {
  if (['sonar', 'flare', 'spy'].includes(order.ability)) return;
  const strikes = new Map();
  state.enemy_board.forEach((row, y) =>
    row.forEach((cell, x) => {
      if (cell?.hit) strikes.set(`${x},${y}`, cell.ship ? 'hit' : 'miss');
    }),
  );
  const delta = chartFxDelta(order.before.cells, strikes);
  const shipName = ABILITY_META[order.ability].ship;
  const cooldown = (state.your_ships || state.player_ships).find((s) => s.name === shipName)?.cooldown || 0;
  const spent =
    order.ability === 'seeker' ||
    cooldown > order.cooldown ||
    (order.yourTurn && state.is_your_turn === false);
  if (!chartFxConfirmed(order, state, delta, spent)) return;
  const follows = order.ability === 'doubletap' && order.shot === 2;
  const gap = follows ? Math.max(0, doubleTapImpact + 280 - performance.now()) : 0;
  const plan = chartFxPlan(order, delta, reducedMotion.matches, gap);
  plan.forEach((fx) => emitChartFx(enemyBoardEl, fx, order.dir));
  const start = salvo(enemyBoardEl, plan);
  if (start == null) return;
  const impacts = plan.filter((fx) => fx.style === 'fx-burst' || fx.style === 'fx-ring');
  if (!impacts.length) return;
  updateTargetingBanner(`${ABILITY_META[order.ability].name} in flight…`);
  // Use the canvas's own clock. Mark each cell separately during a staggered attack.
  while (impacts.length && !document.hidden && !reducedMotion.matches) {
    const now = await new Promise(requestAnimationFrame);
    if (GAME_ID !== order.id) return;
    for (let i = impacts.length - 1; i >= 0; i--) {
      const { x, y, delay, style } = impacts[i];
      if (now < start + delay) continue;
      impacts.splice(i, 1);
      if (!delta.some((c) => c.x === x && c.y === y)) continue;
      const tile = cellAt(x, y);
      tile.classList.remove('intel-ship', 'intel-empty', 'ship');
      tile.classList.add(style === 'fx-burst' ? 'hit' : 'miss');
    }
  }
  if (order.ability === 'doubletap' && order.shot === 1) doubleTapImpact = performance.now();
}

function revealPlayerShot(state) {
  // Commit only the outgoing result until the computer replies.
  enemyIntel = new Map(Object.entries(state.player_intel || {}));
  loadEnemyChart(state);
  renderBoard(enemyBoardEl, enemyBoard, DEBUG_MODE || !!state.winner, enemyIntel, true);
}

async function paceComputerTurn(data, order) {
  const started = performance.now();
  await flyStrike(order, data.game);
  if (GAME_ID !== order.id) return;
  if (GAME_MODE !== 'solo' || DEBUG_MODE) {
    applyState(data.game, order);
    return;
  }
  if (!data.game.winner && !data.game.bonus && !data.game.double_tap_pending) {
    revealPlayerShot(data.game);
    const messages = playConfirmedEffects(enemyBoardEl, order.before, data.game, order);
    if (messages.length) showToast(messages.join(' · '));
  }
  // If the player just won, or is mid-double-tap (shot 1/2), the computer
  // hasn't moved — finish immediately. Otherwise the computer already moved
  // synchronously and we pace the reveal.
  const st = data.game;
  if (st.winner || st.bonus || st.double_tap_pending) {
    applyState(st, order);
    return;
  }
  playerTurn = false;
  statusEl.classList.remove('your-turn');
  renderAbilityBar();
  statusEl.textContent = 'Computer is thinking…';
  await new Promise((r) =>
    setTimeout(r, Math.max(320, 800 + Math.random() * 500 - (performance.now() - started))),
  );
  if (GAME_ID === st.id) applyState(st);
}

const ABILITY_META = {
  basic: {
    name: 'Basic Strike',
    ship: 'Any hull',
    category: 'basic',
    hint: 'Select 1 cell',
    banner: 'Targeting: Basic Strike — select one cell',
  },
  airstrike: {
    name: 'Airstrike',
    ship: 'Carrier',
    category: 'damage',
    hint: 'Select 1 cell + auto-splash',
    banner: 'Targeting: Airstrike — select a cell, splash hits 2 adjacent cells',
  },
  broadside: {
    name: 'Broadside',
    ship: 'Battleship',
    category: 'damage',
    hint: 'Drag across 3 cells',
    banner: 'Targeting: Broadside — select a starting cell, then choose direction',
  },
  sonar: {
    name: 'Sonar Ping',
    ship: 'Cruiser',
    category: 'intel',
    hint: 'Select a 3×3 area — no damage',
    banner: 'Targeting: Sonar Ping — select a 3×3 area to reveal',
  },
  torpedo: {
    name: 'Torpedo Run',
    ship: 'Submarine',
    category: 'damage',
    hint: 'Select direction up to 4 cells',
    banner: 'Targeting: Torpedo Run — select a starting cell, then choose direction',
  },
  doubletap: {
    name: 'Double Tap',
    ship: 'Destroyer',
    category: 'damage',
    hint: 'Select 2 separate cells',
    banner: 'Targeting: Double Tap — select two separate cells',
  },
};

Object.assign(ABILITY_META, {
  seeker: {
    name: 'Seeker',
    ship: 'Frigate',
    category: 'damage',
    hint: 'Aim a cross · One guided hit',
    reload: '3 turns',
    detail:
      'One missile prefers the center, then the first contact clockwise from north. It marks other contacts. No target? It lands at center.',
  },
  spy: {
    name: 'Spy Sub',
    ship: 'Tender',
    category: 'intel',
    hint: 'Launch anywhere · Free move',
    reload: 'Free each turn',
    detail:
      'Launch in enemy waters. Steer one tile before firing or let it patrol. Only direct contact reveals a ship. Losing the Tender cuts the link.',
  },
  range: {
    name: 'Range Shot',
    ship: 'Cutter',
    category: 'damage',
    hint: 'Fire here · Scan north',
    reload: 'Once per game',
    detail:
      'Strike one tile and scout the tile immediately north of it. At the north edge you only get the shot.',
  },
  flare: {
    name: 'Flare',
    ship: 'Skiff',
    category: 'intel',
    hint: 'Scan 2 × 2 from top left',
    reload: 'Once per game',
    detail:
      'Light up a 2 × 2 block from its top-left corner. Reveals ships and water without dealing damage.',
  },
});
for (const [id, turns, detail] of [
  ['airstrike', 3, 'Hit the center and two random neighbors in a cross. Up to three strikes.'],
  ['broadside', 3, 'Drag a straight line of three tiles to fire a staggered salvo. All three must fit.'],
  ['sonar', 2, 'Scan a 3 × 3 area. Mark ships and open water without firing.'],
  [
    'torpedo',
    2,
    'Travel up to four tiles in a straight line. Mark tested water and stop at the first fresh hit.',
  ],
  ['doubletap', 4, 'Fire at two separate tiles in one turn. Aim the second after seeing the first land.'],
])
  Object.assign(ABILITY_META[id], { detail, reload: `${turns} turns` });
const ABILITY_ORDER = Object.keys(ABILITY_META).filter((k) => k !== 'basic');
document.getElementById('field-guide').innerHTML = SHIP_TYPES.map(({ name, size }) => {
  const m = weaponFor(name);
  return `<div class="rule-ship"><h4><img src="${artPath(name)}" alt=""> ${name} (${size}) · ${m.name} / ${m.reload}</h4><p>${m.detail}</p></div>`;
}).join('');

function canStep(x, y) {
  const sub = activeSpy();
  if (!sub) return true;
  const dx = Math.abs(x - sub.x),
    dy = Math.abs(y - sub.y);
  return !sub.moved && (equipped('silent') ? Math.max(dx, dy) : dx + dy) === 1;
}
function activeSpy() {
  return spyUnit ? lastState?.wing : lastState?.spy;
}
function paintSpy(state, prev) {
  spyUnit = equipped('wolfpack') && state.spy?.moved && !state.wing?.moved ? 1 : 0;
  drawSub(state, prev);
  if (!equipped('wolfpack') || !playerShips.some((s) => s.name === 'Tender' && !s.sunk)) return;
  const link = el('spy-link');
  link.textContent = 'Wolfpack · ';
  for (const [i, sub] of [state.spy, state.wing].entries()) {
    const btn = document.createElement('button');
    btn.id = 'unit-' + i;
    btn.textContent = `${i ? 'B' : 'A'} · ${sub ? coord(sub.x, sub.y) : 'Launch'}${sub?.moved ? ' ✓' : ''}`;
    btn.onclick = () => {
      spyUnit = i;
      selectAbility('spy');
    };
    link.append(btn);
  }
}
function drawSub(state, prev) {
  const sub = state.spy;

  const tender = (state.your_ships || state.player_ships || []).find((s) => s.ability === 'spy');
  const link = document.getElementById('spy-link');
  link.hidden = !tender || !!state.winner;
  if (link.hidden) return;
  link.textContent = tender.sunk
    ? 'Tender sunk · Spy link lost'
    : !sub
      ? 'Spy Sub · Launch before firing or auto-patrol'
      : `Spy Sub · ${coord(sub.x, sub.y)} · ${enemyIntel.get(`${sub.x},${sub.y}`) === 'ship' && !enemyBoard[sub.y][sub.x]?.hit ? 'Contact · ' : ''}${sub.moved ? 'Moved · Fire now' : playerTurn ? 'Steer or auto-patrol' : 'Standing by'}`;
  if (tender.sunk) return;
  for (const key of ['spy', 'wing']) {
    const sub = state[key],
      old = prev?.id === state.id ? prev[key] : null;
    if (!sub) continue;

    const tile = cellAt(sub.x, sub.y);
    const marker = document.createElement('span');
    marker.className = 'spy-marker';
    marker.setAttribute('aria-label', 'Spy Sub ' + coord(sub.x, sub.y));
    tile.append(marker);
    if (!reducedMotion.matches && old && (old.x !== sub.x || old.y !== sub.y))
      marker.animate(
        [
          { transform: `translate(${(old.x - sub.x) * 100}%,${(old.y - sub.y) * 100}%)`, opacity: 0.45 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 310, easing: 'ease-out' },
      );
  }
}
function selectAbility(ability) {
  if (lastState?.bonus && ability !== 'basic') return;
  if (!canFire() || targetMode || doubleTapPending) return;
  resetAim();
  actionMode = ability;
  if (ability === 'spy' && activeSpy()) cursor = { x: activeSpy().x, y: activeSpy().y };
  targetMode = null;
  enemyBoardEl.focus({ preventScroll: true });
  renderAbilityBar();
  updateTargetingBanner();
}

function updateTargetingBanner(message) {
  const help = {
    basic: lastState?.bonus ? 'Bonus · Basic Strike only' : 'Select a cell to fire',
    spy:
      (equipped('wolfpack') ? `Sub ${spyUnit ? 'B' : 'A'} · ` : '') +
      (activeSpy() ? 'Move one tile' : 'Launch anywhere · Free move'),
    seeker: equipped('smart') ? 'Outer arms if clear · One missile' : 'One missile · Center first, then arms',
    range: 'Strike here · Scout one tile north',
    flare: 'Scan 2 × 2 · Aim top left',
    airstrike: 'Target a cell + 2 random neighbors',
    broadside: 'Drag across 3 cells to fire',
    torpedo: 'Drag a line · Stops at first contact',
    sonar: equipped('deep') ? 'Scan a 13-tile diamond' : 'Scan a 3 × 3 area',
    doubletap: doubleTapPending ? 'Fire your second shot' : 'Select two separate cells',
  };
  const cue = lastState?.winner
    ? 'Match complete'
    : !playerTurn
      ? GAME_MODE === 'solo'
        ? 'Computer returning fire…'
        : 'Waiting for opponent…'
      : targetMode
        ? `Aim locked at ${coord(targetMode.x, targetMode.y)} · Sweep to fire`
        : `Your turn · ${help[actionMode]}`;
  targetingBannerEl.textContent = uncertain ? 'Order unconfirmed · Reload to reconnect' : message || cue;
  gameEl.classList.toggle('active-turn', playerTurn && !lastState?.winner);
}
const views = document.querySelectorAll('#views button');
views.forEach(
  (btn, i) =>
    (btn.onclick = () => {
      gameEl.classList.toggle('inspect', i === 1);
      views.forEach((b) => b.setAttribute('aria-pressed', String(btn === b)));
    }),
);

function renderAbilityBar() {
  abilityBarEl.innerHTML = '';
  abilityBarEl.style.setProperty('--cards', playerShips.length + 1);
  abilityBarEl.classList.toggle('wide-load', playerShips.length > 6);
  enemyBoardEl.querySelectorAll('.step-option').forEach((c) => c.classList.remove('step-option'));
  [lastState?.spy, lastState?.wing].forEach((sub, i) => {
    const btn = el('unit-' + i);
    if (btn) {
      btn.disabled = !canFire() || !!targetMode || !!doubleTapPending || !!lastState.bonus || !!sub?.moved;
      btn.setAttribute('aria-pressed', String(i === spyUnit && actionMode === 'spy'));
    }
  });
  if (actionMode === 'spy' && canFire() && activeSpy()) {
    const { x, y } = activeSpy();
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++) if (canStep(i, j)) cellAt(i, j)?.classList.add('step-option');
  }
  enemyBoardEl.classList.remove('actionable');
  if (!gameStarted) {
    updateTargetingBanner();
    return;
  }

  const canAct = canFire();
  enemyBoardEl.classList.toggle('sweeping', directional() && playerTurn);
  enemyBoardEl.classList.toggle('actionable', canAct);

  const basic = ABILITY_META.basic;
  const basicCard = document.createElement('button');
  basicCard.className = `ability-card basic ${actionMode === 'basic' ? 'active' : ''}`;
  basicCard.innerHTML = `
    <span class="ability-name">${basic.name}</span>
    <span class="ability-ship">${basic.ship}</span>
    <span class="ability-hint">${basic.hint}</span>
  `;
  basicCard.setAttribute('aria-pressed', String(actionMode === 'basic'));
  basicCard.disabled = !canAct || !!doubleTapPending || !!targetMode;
  basicCard.addEventListener('click', () => {
    if (!canAct) return;
    selectAbility('basic');
  });
  abilityBarEl.appendChild(basicCard);

  const byName = {};
  playerShips.forEach((ship) => {
    byName[ship.name] = ship;
  });

  ABILITY_ORDER.forEach((ability) => {
    const meta = ABILITY_META[ability];
    const ship = byName[meta.ship];
    if (!ship) return;
    const moved = ability === 'spy' && activeSpy()?.moved;
    const ready = !ship.sunk && !moved && !ship.spent && (DEBUG_MODE || (ship.cooldown || 0) <= 0);
    const onCooldown = !ship.sunk && !DEBUG_MODE && (ship.cooldown || 0) > 0;
    const lost = ship.sunk;

    const card = document.createElement('button');
    card.className = `ability-card ${meta.category} ${actionMode === ability ? 'active' : ''} ${lost ? 'lost' : ''}`;
    card.dataset.ability = ability;
    card.title = `${meta.detail} · ${meta.reload}`;
    card.setAttribute('aria-pressed', String(actionMode === ability));
    card.disabled = !!lastState.bonus || !ready || lost || !canAct || !!targetMode || !!doubleTapPending;
    card.innerHTML = `
      <img class="ability-art" alt="" src="${artPath(meta.ship, artState(ship))}">
      <span class="ability-name">${meta.name}</span>
      <span class="ability-ship">${lost ? meta.ship + ' · sunk' : ship.spent ? 'Spent' : moved ? 'Moved' : ability === 'spy' ? (activeSpy() ? 'Steer · Free' : 'Launch · Free') : meta.ship}</span>
      <span class="ability-hint">${lost ? 'Ability lost with the hull' : meta.hint}</span>
      ${onCooldown ? `<span class="ability-cooldown" title="${meta.name} ready in ${ship.cooldown} turns">${ship.cooldown}</span>` : ''}
    `;
    card.addEventListener('click', () => {
      if (!ready || lost || !canAct) return;
      selectAbility(ability);
    });
    abilityBarEl.appendChild(card);
  });

  updateTargetingBanner();
}

function markChartPreview(coords) {
  const category = ABILITY_META[actionMode]?.category || 'basic';
  for (const [x, y] of coords)
    enemyBoardEl
      .querySelector(`.cell[data-x="${x}"][data-y="${y}"]`)
      ?.classList.add('ghost-valid', `ghost-${category}`);
}

function previewAbility(cellEl, show) {
  if (!cellEl || !gameStarted || !playerTurn || targetMode) return;
  clearAbilityPreview();
  const x = Number(cellEl.dataset.x);
  const y = Number(cellEl.dataset.y);

  let coords = [];
  if (actionMode === 'basic' || actionMode === 'doubletap') {
    coords = [[x, y]];
  } else if (actionMode === 'spy') {
    if (canStep(x, y)) coords = [[x, y]];
  } else if (actionMode === 'flare') {
    coords = [
      [x, y],
      [x + 1, y],
      [x, y + 1],
      [x + 1, y + 1],
    ].filter(([i, j]) => inBounds(i, j));
  } else if (actionMode === 'range') {
    coords = [[x, y]];
    if (y) cellAt(x, y - 1).classList.add('ghost-valid', 'ghost-intel');
  } else if (actionMode === 'airstrike' || actionMode === 'seeker') {
    if (actionMode === 'seeker') {
      cellEl.classList.add('origin');
      if (equipped('smart'))
        for (const [dx, dy] of Object.values(vectors))
          cellAt(x + dx * 2, y + dy * 2)?.classList.add('ghost-valid', 'ghost-intel');
    }
    coords = [
      [x, y],
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ].filter(([cx, cy]) => inBounds(cx, cy));
  } else if (actionMode === 'broadside') {
    coords = [[x, y]];
  } else if (actionMode === 'sonar') {
    const radius = equipped('deep') ? 2 : 1;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (radius === 2 && Math.abs(dx) + Math.abs(dy) > 2) continue;
        const nx = x + dx,
          ny = y + dy;
        if (inBounds(nx, ny)) coords.push([nx, ny]);
      }
    }
  } else if (actionMode === 'torpedo') {
    coords = [[x, y]];
  }

  markChartPreview(coords);
  for (const [axis, i] of [
    ['columns', x],
    ['rows', y],
  ])
    enemyBoardEl.querySelector('.' + axis).children[i].classList.add('tracked');
}

function clearAbilityPreview() {
  enemyBoardEl
    .querySelectorAll('.ghost-valid,.origin,.tracked')
    .forEach((el) =>
      el.classList.remove(
        'ghost-valid',
        'ghost-basic',
        'ghost-damage',
        'ghost-intel',
        'origin',
        'lane',
        'tracked',
      ),
    );
}

randomBtn.addEventListener('click', () => {
  deployGroup(
    BOARD_SIZE === 24
      ? SHIP_TYPES
      : SHIP_TYPES.filter((t) => !['Frigate', 'Tender', 'Skiff'].includes(t.name)),
  );
});
document.getElementById('recon').onclick = () => {
  selectedHull = 'Frigate';
  deployGroup(SHIP_TYPES.filter((t) => !['Carrier', 'Skiff'].includes(t.name)));
};
function deployGroup(roster) {
  if (gameStarted || dragState) return;
  const result = randomizeBoard(roster);
  playerBoard = result.board;
  playerShips = result.ships;
  dockOrientations = {};
  shipInfoEl.textContent = '';
  renderDock();
  renderSetupBoard();
  bindPlacement();
  startBtn.disabled = false;
}

function randomizeBoard(shipsList) {
  const board = createEmptyBoard();
  const placed = [];
  for (const shipType of shipsList) {
    let placedOk = false;
    let attempts = 0;
    while (!placedOk && attempts < 2000) {
      attempts++;
      const x = Math.floor(Math.random() * BOARD_SIZE);
      const y = Math.floor(Math.random() * BOARD_SIZE);
      const orientation = Math.random() < 0.5 ? 'horizontal' : 'vertical';
      if (!canPlaceShip(board, shipType.size, x, y, orientation)) continue;
      const cells = getShipCells(x, y, shipType.size, orientation);
      const ship = {
        name: shipType.name,
        size: shipType.size,
        cells: cells.map(([a, b]) => [a, b]),
        hits: 0,
        sunk: false,
        cooldown: 0,
      };
      cells.forEach(([cx, cy]) => {
        board[cy][cx] = { ship, hit: false };
      });
      placed.push(ship);
      placedOk = true;
    }
    if (!placedOk) return randomizeBoard(shipsList);
  }
  return { board, ships: placed };
}

resetBtn.addEventListener('click', () => {
  if (gameStarted || dragState) return;
  playerShips = [];
  playerBoard = createEmptyBoard();
  dockOrientations = {};
  renderDock();
  renderSetupBoard();
  startBtn.disabled = true;
});
document.getElementById('history-open').onclick = () => document.getElementById('history-dialog').showModal();
let launching = false;
startBtn.addEventListener('click', async () => {
  if (launching || dragState || gameStarted) return;
  generation++;
  launching = true;
  startBtn.disabled = true;
  setupEl.inert = true;
  const label = startBtn.textContent;
  startBtn.textContent = 'Launching…';
  try {
    await (lastState?.matched ? ready() : MY_SIDE === 'guest' ? joinPvpGame() : startGame());
  } finally {
    launching = false;
    setupEl.inert = false;
    startBtn.textContent = label;
    startBtn.disabled = !playerShips.length || tilesFree() < 0;
    if (!setupEl.classList.contains('hidden')) statusEl.classList.add('notice');
  }
});
menuNewGame.addEventListener('click', () => {
  if (pendingSearch) cancelSearch();
  if (lastState?.matched && !gameStarted && !lastState.winner && !lastState.closed) {
    el('leave').click();
    return;
  }
  window.location.href = 'index.html';
});

hamburgerBtn.addEventListener('click', () => {
  hamburgerMenu.classList.toggle('hidden');
});

function openHowToModal() {
  hamburgerMenu.classList.add('hidden');
  howToModal.classList.remove('hidden');
  howToModal.querySelector('.modal-body').scrollTop = 0;
  howToClose.focus();
}

function closeHowToModal() {
  howToModal.classList.add('hidden');
}

menuHowToPlay.addEventListener('click', openHowToModal);
document.getElementById('quick-how-to').addEventListener('click', openHowToModal);
document.getElementById('quick-new-game').addEventListener('click', () => menuNewGame.click());
document.getElementById('result-play').addEventListener('click', () => menuNewGame.click());
document
  .getElementById('result-review')
  .addEventListener('click', () => document.getElementById('battle-result').close());
howToClose.addEventListener('click', closeHowToModal);

howToModal.addEventListener('click', (e) => {
  if (e.target === howToModal) closeHowToModal();
});

document.addEventListener('keydown', (e) => {
  // The radio composer is not a targeting surface. Keep shortcuts on the chart.
  if (el('channel').contains(e.target)) {
    if (e.key === 'Escape') setRadio(false);
    return;
  }
  if (e.key === 'Escape' && !howToModal.classList.contains('hidden')) {
    closeHowToModal();
  } else if (
    canFire() &&
    howToModal.classList.contains('hidden') &&
    !document.querySelector('dialog[open]') &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey
  ) {
    if (e.key === 'Escape') {
      resetAim();
      if (!targetMode && !doubleTapPending) selectAbility('basic');
      updateTargetingBanner();
    } else if (/^[0-9]$/.test(e.key) && !sweep && enemyBoardEl.offsetWidth)
      abilityBarEl.children[(+e.key || 10) - 1]?.click();
  }
});

document.addEventListener('click', (e) => {
  if (!hamburgerWrap.contains(e.target)) {
    hamburgerMenu.classList.add('hidden');
  }
});

boardSizeSelect.addEventListener('change', () => setBoardSize(boardSizeSelect.value));
modeSelect.addEventListener('change', () => {
  GAME_MODE = modeSelect.value;
  // Debug mode is solo-only: hide the menu option in PvP.
  const debugOption = document.getElementById('debug-menu-option');
  if (debugOption) debugOption.classList.toggle('hidden', GAME_MODE === 'pvp');
  if (GAME_MODE === 'pvp') {
    debugToggle.checked = false;
    openQueue();
  }
});

async function copyToClipboard(inputEl, buttonEl) {
  inputEl.select();
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(inputEl.value);
    else if (!document.execCommand('copy')) throw Error();
    buttonEl.textContent = 'Copied!';
    setTimeout(() => (buttonEl.textContent = 'Copy link'), 1500);
  } catch {
    showToast('Link selected. Copy it using your browser.');
  }
}

copyLinkBtn.addEventListener('click', () => copyToClipboard(pvpLinkEl, copyLinkBtn));
copyFooterLinkBtn.addEventListener('click', () => copyToClipboard(pvpFooterLinkEl, copyFooterLinkBtn));

cancelLobbyBtn.addEventListener('click', () => {
  window.location.href = 'index.html';
});

function updateLobbyStatus(state) {
  const accessed = state.guest_accessed_at;
  const ready = state.guest_ready;
  const p = pvpLobbyEl.querySelector('p');
  if (ready) {
    statusEl.textContent = 'Opponent ready. Starting game...';
    if (p) p.textContent = 'Opponent is ready. Game will start momentarily.';
  } else if (accessed) {
    statusEl.textContent = 'Opponent has opened the link. Waiting for them to place their fleet.';
    if (p)
      p.textContent =
        'Guest has opened the link. Waiting for them to place their fleet and click Start Game.';
  } else {
    statusEl.textContent = 'Waiting for opponent.';
    if (p) p.textContent = 'Send this link to player 2. Waiting for them to open it.';
  }
}

function ensurePvpPolling() {
  clearInterval(pollTimer);
  if (GAME_MODE === 'pvp' && GAME_ID) {
    let polling = false;
    pollTimer = setInterval(async () => {
      if (sending || launching || polling) return;
      polling = true;
      const ok = await loadGame();
      polling = false;
      if (!sending && !launching) {
        if (!ok) {
          statusEl.textContent = 'Connection interrupted · Retrying…';
          statusEl.classList.add('notice');
        } else statusEl.classList.remove('notice');
      }
    }, 2000);
  }
}

async function initializeGame() {
  const params = new URLSearchParams(window.location.search);
  const urlGameId = params.get('game');
  const urlSide = params.get('side');
  if (!urlGameId) {
    setBoardSize(16);
    return;
  }

  GAME_ID = urlGameId;
  const debugOption = document.getElementById('debug-menu-option');
  if (urlSide === 'guest' || urlSide === 'host') {
    MY_SIDE = urlSide;
    GAME_MODE = 'pvp';
    modeSelect.value = 'pvp';
    setupEl.classList.toggle('guest-only', urlSide === 'guest');
    debugOption.classList.add('hidden');
    debugToggle.checked = false;
  }

  statusEl.textContent = 'Loading game…';
  if (!(await loadGame())) {
    GAME_ID = null;
    MY_SIDE = null;
    seatToken = '';
    statusEl.classList.add('notice');
    clearInterval(pollTimer);
    GAME_MODE = 'solo';
    DEBUG_MODE = false;
    modeSelect.value = 'solo';
    debugOption.classList.remove('hidden');
    boardSizeSelect.value = '16';
    setBoardSize(16);
    params.delete('game');
    params.delete('side');
    const url = new URL(window.location.href);
    url.search = params;
    window.history.replaceState(null, '', url);
    statusEl.textContent = 'That game link isn’t available — start a fresh game below.';
    return;
  }

  if (MY_SIDE === 'guest' && !lastState?.matched) {
    fetch(`${API_URL}/games/${encodeURIComponent(GAME_ID)}/access`, { method: 'POST' }).catch(() => {});
  }
  if (!lastState?.winner && !lastState?.closed) ensurePvpPolling();
}

// Multiplayer: a search ticket reserves the first available same-size match.
const el = (id) => document.getElementById(id);
let pendingSearch = null,
  seatToken = '',
  newest = 0,
  unread = 0;
const seatId = () => `battleship.seat.${GAME_ID}.${MY_SIDE}`;
function seatHeaders() {
  if (!MY_SIDE) return {};
  let key = seatToken;
  try {
    key ||= localStorage.getItem(seatId());
  } catch {}
  return key ? { 'X-Seat': key } : {};
}
function rememberSeat(value) {
  seatToken = value || '';
  if (value)
    try {
      localStorage.setItem(seatId(), value);
    } catch {
      showToast('Keep this tab open. Browser storage unavailable.');
    }
}
async function postMatch(path, body) {
  const searching = path === 'match';
  const res = await fetch(
    `${API_URL}/games/` + (searching ? 'match' : `${GAME_ID}/${path}?side=${MY_SIDE}`),
    {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...(!searching ? seatHeaders() : {}) },
      body: JSON.stringify(body),
    },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error || 'Connection lost. Retry.');
  return data;
}
function searching(on) {
  for (const id of ['captain', 'queue', 'find']) el(id).disabled = on;
  el('back-solo').textContent = on ? 'Cancel search' : 'Play computer';
  el('matchmaking').classList.toggle('scanning', on);
}
function openQueue() {
  setupEl.classList.add('hidden');
  el('matchmaking').hidden = false;
  el('queue').value = String(BOARD_SIZE);
  el('captain').focus();
  scrollHome();
}
async function seek(ticket) {
  if (ticket !== pendingSearch) return;
  try {
    const data = await postMatch('match', ticket);
    if (ticket !== pendingSearch) return;
    if (data.phase === 'search') {
      el('search-status').textContent =
        `Waiting for another captain · ${ticket.board_size} × ${ticket.board_size}`;
      setTimeout(() => seek(ticket), 1500);
      return;
    }
    pendingSearch = null;
    searching(false);
    if (data.phase !== 'paired') {
      el('search-status').textContent = 'Opponent left. Search again.';
      return;
    }
    GAME_ID = data.game.id;
    MY_SIDE = data.game.your_side;
    rememberSeat(data.seat);
    history.replaceState(null, '', `?game=${GAME_ID}&side=${MY_SIDE}`);
    el('matchmaking').hidden = true;
    selected = [];
    applyState(data.game);
    scrollHome();
  } catch (e) {
    if (ticket !== pendingSearch) return;
    cancelSearch();
    el('search-status').textContent = e.message + ' · Try again.';
  }
}
function cancelSearch() {
  const old = pendingSearch;
  pendingSearch = null;
  searching(false);
  if (old) postMatch('match', { ...old, cancel: true }).catch(() => {});
}
el('search-form').onsubmit = (event) => {
  event.preventDefault();
  if (pendingSearch) return;
  const ticket = Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
  pendingSearch = { ticket, name: el('captain').value.trim(), board_size: Number(el('queue').value) };
  searching(true);
  el('search-status').textContent = 'Connecting…';
  seek(pendingSearch);
};
el('back-solo').onclick = () => {
  el('search-status').textContent = '';
  if (pendingSearch) {
    cancelSearch();
    return;
  }
  el('matchmaking').hidden = true;
  setupEl.classList.remove('hidden');
  modeSelect.value = 'solo';
  modeSelect.dispatchEvent(new Event('change'));
};
window.addEventListener('pagehide', () => {
  if (pendingSearch) {
    navigator.sendBeacon(`${API_URL}/games/match`, JSON.stringify({ ...pendingSearch, cancel: true }));
    pendingSearch = null;
    searching(false);
  }
});
function scrollHome() {
  window.scrollTo(0, 0);
  document.body.scrollTop = 0;
}
function receiptKey() {
  return `battleship.read.${GAME_ID}.${MY_SIDE}`;
}
function receipt() {
  try {
    return Number(localStorage.getItem(receiptKey())) || 0;
  } catch {
    return 0;
  }
}
function updateBadge() {
  const badge = el('unread'),
    btn = el('radio');
  badge.hidden = !unread;
  badge.textContent = unread ? String(unread) : '';
  btn.classList.toggle('new-msg', !!unread);
  const label =
    (el('channel').hidden ? 'Open' : 'Close') + ' match chat' + (unread ? `, ${unread} unread` : '');
  btn.setAttribute('aria-label', label);
  btn.title = label;
}
function markRead() {
  unread = 0;
  try {
    localStorage.setItem(receiptKey(), String(Math.max(newest, receipt())));
  } catch {}
  updateBadge();
}
function readingRadio() {
  const log = el('log');
  return (
    !el('channel').hidden &&
    !document.hidden &&
    !document.querySelector(':modal') &&
    log.scrollHeight - log.scrollTop - log.clientHeight < 35
  );
}
function syncChat(chat) {
  const reading = readingRadio(),
    seen = receipt();
  if (!chat?.length || chat.at(-1).seq <= newest) return;
  const log = el('log');
  const scroll = log.scrollHeight - log.scrollTop - log.clientHeight < 50;
  for (const { seq, side, text } of chat) {
    if (seq <= newest) continue;
    newest = seq;
    const mine = side === MY_SIDE;
    if (!mine && !reading && seq > seen) unread++;
    const item = document.createElement('div');
    if (mine) item.className = 'mine';
    const name = document.createElement('strong');
    name.textContent = lastState.names[side] + (mine ? ' · You' : '');
    const msg = document.createElement('p');
    msg.textContent = text;
    item.append(name, msg);
    log.append(item);
    while (log.children.length > 60) log.firstChild.remove();
  }
  if (scroll) log.scrollTop = log.scrollHeight;
  if (reading) markRead();
  else updateBadge();
}
function setRadio(open) {
  el('channel').hidden = !open;
  el('radio').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('radio-open', open);
  if (open) {
    el('log').scrollTop = el('log').scrollHeight;
    markRead();
    const focus = el('speak').hidden || matchMedia('(pointer:coarse)').matches ? 'close-radio' : 'message';
    el(focus).focus({ preventScroll: true });
  } else {
    updateBadge();
    el('radio').focus({ preventScroll: true });
  }
}
el('radio').onclick = () => setRadio(el('channel').hidden);
el('close-radio').onclick = () => setRadio(false);
function checkReceipt() {
  if (unread && readingRadio()) markRead();
}
el('log').addEventListener('scroll', checkReceipt);
document.addEventListener('visibilitychange', checkReceipt);
document.addEventListener('close', checkReceipt, true);
el('speak').onsubmit = async (e) => {
  e.preventDefault();
  const field = el('message'),
    text = field.value;
  if (!text.trim() || el('transmit').disabled) return;
  el('transmit').disabled = true;
  el('chat-error').textContent = '';
  try {
    const data = await postMatch('chat', { text });
    syncChat(data.chat);
    if (field.value === text) field.value = '';
    el('log').scrollTop = el('log').scrollHeight;
  } catch (e) {
    el('chat-error').textContent = e.message;
  } finally {
    el('transmit').disabled = false;
    if (document.activeElement === el('transmit')) field.focus({ preventScroll: true });
  }
};
async function ready() {
  try {
    const data = await postMatch('ready', { player_board: serializableBoard(), perks: selected });
    applyState(data.game);
    scrollHome();
  } catch (e) {
    statusEl.textContent = e.message;
  }
}
el('leave').onclick = async () => {
  try {
    if (!lastState.closed) await postMatch('leave', {});
    location.href = 'index.html';
  } catch (e) {
    showToast(e.message);
  }
};
function matchRadio(state, battle) {
  document.body.classList.add('paired');
  el('radio').hidden = false;
  const peer = state.names[MY_SIDE === 'host' ? 'guest' : 'host'];
  el('peer').textContent = peer;
  const info = el('lobby-contact');
  info.hidden = battle;
  if (battle) {
    for (const [key, name] of [
      ['own', state.names[MY_SIDE] + ' · You'],
      ['enemy', peer],
    ]) {
      const title = gameEl.querySelector('.' + key + '-waters h2');
      title.textContent = name;
      title.title = name;
    }
  }
  setupEl.classList.add('guest-only');
  el('captains').replaceChildren(
    ...['host', 'guest'].map((side) => {
      const label = document.createElement('span');
      label.textContent =
        state.names[side] +
        (side === MY_SIDE ? ' · You' : '') +
        (!battle && !state.closed ? (state.players_ready[side] ? ' · Ready' : ' · Building') : '');
      label.classList.toggle('lit', battle ? side === state.current_side : state.players_ready[side]);
      return label;
    }),
  );
  const locked = !battle && (state.closed || state.players_ready[MY_SIDE]);
  el('standby').hidden = !locked;
  if (locked) el('standby').append(info);
  el('waiting-note').textContent = state.closed
    ? 'Opponent left the lobby. Return to find a new match.'
    : 'Fleet locked · Waiting for your opponent to ready up.';
  el('leave').hidden = battle;
  el('leave').textContent = state.closed ? 'Return' : 'Leave';
  el('speak').hidden = state.closed || !!state.winner;
  syncChat(state.chat);
  if (locked) setupEl.classList.add('hidden');
  if (state.closed) {
    clearInterval(pollTimer);
    el('loadout').close();
  }
  return locked;
}
// Only local selections and the requesting seat's doctrine reach this view.
const doctrine = {
  optics: [
    1,
    'Advanced Optics',
    [],
    'Your first three Basic misses scout an unexplored neighboring tile.',
    'M2 12Q12 -1 22 12Q12 25 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
  ],
  silent: [
    1,
    'Silent Running',
    ['Tender'],
    'Spy Subs can also move diagonally.',
    'M4 6h9v6M2 16h20l-4 4H6ZM17 5l4 4m0 -4 -4 4',
  ],
  reserve: [
    1,
    'Reserve Ammunition',
    ['Cutter', 'Skiff'],
    'Two uses each of Range Shot and Flare instead of one.',
    'M4 19V9l3 -5 3 5v10ZM14 19V9l3 -5 3 5v10ZM4 15h6m4 0h6',
  ],
  last: [
    1,
    'Last Transmission',
    [],
    'The first time you lose a ship, locate one undiscovered enemy tile.',
    'M12 9v12M8 16l4 -5 4 5M7 6q-4 4 0 8M17 6q4 4 0 8M4 3q-7 7 0 14M20 3q7 7 0 14',
  ],
  extended: [
    2,
    'Extended Torpedoes',
    ['Submarine'],
    'Torpedo Run reaches six tiles instead of four. Stops at first contact.',
    'M2 9h15l5 3 -5 3H2l4 -3ZM14 9v6M1 6h7M1 18h7',
  ],
  deep: [
    2,
    'Deep Surveillance',
    ['Cruiser'],
    'Sonar Ping scans a 13-tile diamond instead of a 3 × 3 square.',
    'M12 2l10 10 -10 10 -10 -10ZM12 7l5 5 -5 5 -5 -5Z',
  ],
  smart: [
    2,
    'Smart Munitions',
    ['Frigate'],
    'If the Seeker cross is clear, check one tile farther along each arm. One strike.',
    'M12 1v6m0 10v6M1 12h6m10 0h6M4 12a8 8 0 1 1 16 0a8 8 0 1 1 -16 0M11 12h2',
  ],
  wolfpack: [
    2,
    'Wolfpack',
    ['Tender'],
    'Launch and steer two Spy Subs independently before firing.',
    'M2 5l8 4 -8 4 3 -4ZM12 11l9 4 -9 4 3 -4Z',
  ],
  rapid: [
    3,
    'Rapid Rearm',
    ['Carrier', 'Battleship', 'Submarine', 'Frigate', 'Destroyer'],
    'Cut reusable attack cooldowns by one turn. Minimum one. No effect on scans.',
    'M20 11A8 8 0 1 0 18 18M20 4v7h-7M13 7l-4 6h5l-3 5',
  ],
  hunter: [
    3,
    'Hunter Killer',
    [],
    'Hit with Basic Strike to earn one immediate bonus Basic Strike. No chaining.',
    'M3 6l9 6 9 -6M3 13l9 6 9 -6M12 2v6',
  ],
};
let selected = [],
  spyUnit = 0;
const equipped = (id) => lastState?.perks?.includes(id);
const pointsLeft = () => 3 - selected.reduce((sum, id) => sum + doctrine[id][0], 0);
function compatible(id) {
  const hulls = doctrine[id][2];
  return !hulls.length || playerShips.some((s) => !s.sunk && hulls.includes(s.name));
}
function insignia(path) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}
function updateDoctrine() {
  if (dragState) return;
  selected = selected.filter(compatible);
  el('doctrine').innerHTML =
    `<strong>Fleet doctrine</strong><span>${selected.map((k) => doctrine[k][1]).join(' · ') || 'Choose perks'}</span><strong>${pointsLeft()} pts left ›</strong>`;
}
function showPerks(locked = false) {
  const picks = locked ? lastState.perks : selected;
  el('clear-perks').hidden = locked;
  el('points').textContent = locked ? 'Locked' : `${pointsLeft()} / 3 points left`;
  el('loadout-note').textContent = locked
    ? 'Your perks · Only visible to you.'
    : 'Spend up to 3 points. Ship perks need a matching hull and go offline if it sinks.';
  const focus = document.activeElement?.dataset.perk;
  el('perks').replaceChildren();
  for (const [id, [cost, name, ships, description, path]] of Object.entries(doctrine)) {
    const chosen = picks.includes(id);
    if (locked && !chosen) continue;
    const btn = document.createElement('button');
    btn.dataset.perk = id;
    btn.dataset.tier = cost;
    btn.setAttribute('aria-pressed', String(chosen));
    btn.disabled = locked || (!chosen && (!compatible(id) || pointsLeft() < cost));
    const needs = id === 'rapid' ? 'Reusable attack ship' : ships.join(' or ');
    btn.innerHTML = `${insignia(path)}<span><strong>${name}</strong><small>${description}</small><em>${locked ? perkStatus(id) : !compatible(id) ? 'Deploy: ' + needs : chosen ? 'Equipped ✓' : pointsLeft() < cost ? 'Not enough points' : needs || 'Any fleet'}</em></span><b>${cost} PT${cost > 1 ? 'S' : ''}</b>`;
    btn.onclick = () => {
      selected = chosen ? selected.filter((k) => k !== id) : [...selected, id];
      updateDoctrine();
      showPerks();
    };
    el('perks').append(btn);
  }
  if (!el('loadout').open) el('loadout').showModal();
  else if (focus) el('perks').querySelector(`[data-perk="${focus}"]`)?.focus({ preventScroll: true });
}
el('equip').onclick = () => el('loadout').close();
el('clear-perks').onclick = () => {
  selected = [];
  updateDoctrine();
  showPerks();
};
el('doctrine').onclick = () => showPerks();
function perkStatus(id) {
  const { uses, bonus } = lastState;
  if (!compatible(id)) return 'Offline';
  if (id === 'hunter' && bonus) return 'Bonus shot';
  if (id === 'last' && uses.last) return 'Spent';
  if (id === 'optics') return uses.optics === 3 ? 'Spent' : `${3 - (uses.optics || 0)} left`;
  if (id === 'reserve') {
    const count = playerShips
      .filter((s) => !s.sunk && ['range', 'flare'].includes(s.ability))
      .reduce((n, s) => n + 2 - (uses[s.ability] || 0), 0);
    return count ? `${count} left` : 'Spent';
  }
  return 'Active';
}
function renderPerks(state) {
  const hud = el('perk-hud');
  hud.hidden = !state.perks?.length;
  const previous = new Map([...hud.children].map((b) => [b.dataset.id, b.textContent]));
  hud.replaceChildren();
  for (const id of state.perks || []) {
    const [cost, name, , , path] = doctrine[id],
      button = document.createElement('button'),
      status = perkStatus(id);
    button.dataset.id = id;
    button.dataset.tier = cost;
    button.classList.toggle('inactive', ['Offline', 'Spent'].includes(status));
    button.innerHTML = `${insignia(path)}${name} <em>${status}</em>`;
    button.onclick = () => showPerks(true);
    hud.append(button);
    if (!reducedMotion.matches && previous.get(id) !== button.textContent)
      button.animate([{ boxShadow: '0 0 20px #5bffdc', background: '#23695d' }, {}], { duration: 790 });
  }
}

initializeGame();
