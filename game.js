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
let enemyShips = [];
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
const targetControlsEl = document.getElementById('target-controls');
const targetLabelEl = document.getElementById('target-label');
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
    setTimeout(() => toastEl.classList.add('hidden'), 300);
  }, duration);
}

function saveGameToHistory(state) {
  const history = JSON.parse(localStorage.getItem('battleship_history') || '[]');
  const existing = history.find((h) => h.id === state.id);
  const entry = {
    id: state.id,
    mode: state.mode || 'solo',
    debug: state.debug,
    gameStarted: state.game_started,
    winner: state.winner,
    status: state.status,
    boardSize: state.board_size,
    timestamp: existing ? existing.timestamp : Date.now(),
  };
  const filtered = history.filter((h) => h.id !== state.id);
  filtered.unshift(entry);
  localStorage.setItem('battleship_history', JSON.stringify(filtered.slice(0, 20)));
  renderHistory();
}

function renderHistory() {
  const history = JSON.parse(localStorage.getItem('battleship_history') || '[]');
  if (!history.length) {
    gameHistoryEl.innerHTML = '<p class="history-empty">No past games found on this browser.</p>';
    return;
  }
  gameHistoryEl.innerHTML = '';
  history.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'history-item';

    let statusClass = 'in-progress';
    let statusText = 'In progress';
    if (entry.winner) {
      const isPvp = entry.mode === 'pvp';
      statusClass = 'completed';
      statusText = isPvp ? `Winner: ${entry.winner === 'host' ? 'Host' : 'Guest'}` : (entry.winner === 'player' ? 'You won' : 'Computer won');
    } else if (!entry.gameStarted) {
      statusClass = 'completed';
      statusText = 'Setup';
    }

    const date = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '';
    item.innerHTML = `
      <div class="history-main">
        <div class="history-id">${entry.id}</div>
        <div class="history-row">
          <span class="history-status ${statusClass}">${statusText}</span>
          ${entry.mode === 'pvp' ? '<span class="history-debug">PvP</span>' : ''}
          ${entry.debug ? '<span class="history-debug">DEBUG</span>' : ''}
        </div>
        ${date ? `<div class="history-time">${date}</div>` : ''}
      </div>
      <span class="history-arrow">→</span>
    `;
    item.addEventListener('click', () => {
      window.location.search = `?game=${entry.id}`;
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
        const nx = cx + dx, ny = cy + dy;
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

function renderDock() {
  dockEl.innerHTML = '';
  SHIP_TYPES.forEach((type) => {
    const placed = playerShips.find((s) => s.name === type.name);
    if (placed) return; // placed ships live on the board, not the yard
    const orientation = dockOrientations[type.name] || 'horizontal';
    const shipDiv = document.createElement('div');
    shipDiv.className = 'ship';
    if (orientation === 'vertical') shipDiv.classList.add('vertical');
    shipDiv.dataset.name = type.name;
    shipDiv.dataset.size = type.size;
    shipDiv.title = `${type.name} (${type.size}) — tap/click to rotate, drag to place`;
    for (let i = 0; i < type.size; i++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      shipDiv.appendChild(cell);
    }
    shipDiv.addEventListener('pointerdown', (e) => {
      onShipPointerDown(e, { name: type.name, size: type.size, from: 'dock', shipRef: null });
    });
    dockEl.appendChild(shipDiv);
  });
}

function abilityLabel(ability) {
  const map = {
    airstrike: 'Airstrike',
    broadside: 'Broadside',
    sonar: 'Sonar Ping',
    torpedo: 'Torpedo Run',
    doubletap: 'Double Tap',
  };
  return map[ability] || ability;
}

function boardToCells(board) {
  const ships = [];
  const out = board.map((row, y) => row.map((cell, x) => {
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
  }));
  return { board: out, ships };
}

function renderBoard(el, board, showShips, intelMap, isEnemy = false) {
  el.innerHTML = '';
  el.style.gridTemplateColumns = `repeat(${BOARD_SIZE}, var(--cell-size))`;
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
        if (data.ship && data.ship.sunk) cell.classList.add('sunk');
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
}

let placementBound = false;

function shipOrientation(ship) {
  const cells = ship.cells.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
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
    if (data && data.ship) {
      onShipPointerDown(e, { name: data.ship.name, size: data.ship.size, from: 'board', shipRef: data.ship });
    }
  });
}

function onShipPointerDown(e, info) {
  if (gameStarted) return;
  e.preventDefault();
  const target = e.currentTarget;
  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const pointerType = e.pointerType || 'mouse';

  dragState = {
    info, startX, startY, pointerId, pointerType,
    lastX: startX, lastY: startY,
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
  try { target.setPointerCapture(pointerId); } catch (_) {}
}

function beginDrag(state) {
  if (state.active) return;
  if (!dragState || dragState !== state) return;
  state.active = true;
  if (state.longPressTimer) { clearTimeout(state.longPressTimer); state.longPressTimer = null; }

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
      if (s.longPressTimer) { clearTimeout(s.longPressTimer); s.longPressTimer = null; }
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
    if (c) c.style.background = valid ? '#1f7a45' : '#8b1a1a';
  });
}

function onDragEnd(e) {
  if (!dragState) return;
  const s = dragState;
  if (e.pointerId !== s.pointerId) return;
  dragState = null;
  if (s.longPressTimer) { clearTimeout(s.longPressTimer); s.longPressTimer = null; }

  if (!s.active) {
    // Tap/click (no drag): rotate.
    if (s.info.from === 'dock') rotateDockShip(s.info.name);
    else if (s.info.shipRef) rotateShipInPlace(s.info.shipRef);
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
  startBtn.disabled = playerShips.length !== 5;
}

function snapBack(s) {
  if (s.originCells) {
    placeShipAt(s.originCells, s.info.name, s.info.size);
  }
  // From dock with no origin: ship simply returns to the yard.
}

function placeShipAt(cells, name, size) {
  const ship = { name, size, cells: cells.map(([a, b]) => [a, b]), hits: 0, sunk: false, cooldown: 0 };
  cells.forEach(([cx, cy]) => { playerBoard[cy][cx] = { ship, hit: false }; });
  playerShips.push(ship);
  delete dockOrientations[name];
}

function liftShip(ship) {
  ship.cells.forEach(([cx, cy]) => { playerBoard[cy][cx] = null; });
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
    for (const x0 of ints(cx - half)) for (const y0 of ints(cy)) {
      candidates.push(getShipCells(x0, y0, ship.size, 'horizontal'));
    }
  } else {
    for (const x0 of ints(cx)) for (const y0 of ints(cy - half)) {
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
      ship.cells.forEach(([cx, cy]) => { playerBoard[cy][cx] = null; });
      ship.cells = cells.map(([a, b]) => [a, b]);
      cells.forEach(([cx, cy]) => { playerBoard[cy][cx] = { ship, hit: false }; });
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
  playerSetupBoardEl.querySelectorAll('.cell').forEach((el) => { el.style.background = ''; });
}

function renderSetupBoard() {
  renderBoard(playerSetupBoardEl, playerBoard, true, new Map());
}

function resetGame() {
  playerShips = [];
  enemyShips = [];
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
  targetControlsEl.classList.add('hidden');
  pvpLobbyEl.classList.add('hidden');
  pvpFooterEl.classList.add('hidden');
  hamburgerMenu.classList.add('hidden');
  setupEl.classList.remove('guest-only');
  enemyBoardEl.classList.remove('debug');
  enemyBoardBound = false;
  startBtn.textContent = 'Start Game';
  startBtn.disabled = true;
  shipInfoEl.textContent = '';
  statusEl.textContent = 'Place your fleet. Tap or click a ship to rotate, drag to place.';

  renderDock();
  renderSetupBoard();
  bindPlacement();
  renderHistory();
}

function serializableBoard() {
  return playerBoard.map((row) => row.map((cell) => {
    if (!cell) return null;
    return { ship: cell.ship ? cell.ship.name : null, hit: cell.hit };
  }));
}

async function startGame() {
  if (playerShips.length !== 5) {
    showToast('Place your full fleet before starting.');
    return;
  }
  DEBUG_MODE = debugToggle.checked;
  GAME_MODE = modeSelect.value;

  const payload = {
    mode: GAME_MODE,
    debug: DEBUG_MODE,
    board_size: BOARD_SIZE,
    player_board: serializableBoard(),
  };

  try {
    const res = await fetch(`${API_URL}/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.game) {
      statusEl.textContent = 'Failed to start game. Is the Battleship service running?';
      return;
    }
    GAME_ID = data.game.id;
    if (GAME_MODE === 'pvp') {
      MY_SIDE = 'host';
      const base = window.location.origin + window.location.pathname;
      const link = `${base}?game=${GAME_ID}&side=guest`;
      pvpLinkEl.value = link;
      pvpFooterLinkEl.value = link;
      pvpFooterEl.classList.add('hidden');
      setupEl.classList.add('hidden');
      pvpLobbyEl.classList.remove('hidden');
      // Update URL so refresh keeps host identity
      window.history.replaceState(null, '', `${base}?game=${GAME_ID}&side=host`);
      pollUntilOpponentJoins();
    } else {
      window.location.search = `?game=${GAME_ID}`;
    }
  } catch (e) {
    statusEl.textContent = 'Failed to start game. Is the Battleship service running?';
  }
}

async function joinPvpGame() {
  if (playerShips.length !== 5) {
    showToast('Place your full fleet before joining.');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/games/${GAME_ID}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player_board: serializableBoard() }),
    });
    const data = await res.json();
    if (!res.ok || !data.game) {
      statusEl.textContent = data.error || 'Failed to join game.';
      return;
    }
    MY_SIDE = 'guest';
    applyState(data.game);
  } catch (e) {
    statusEl.textContent = 'Failed to join game. Is the Battleship service running?';
  }
}

let pollTimer = null;

function pollUntilOpponentJoins() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!GAME_ID || !pvpLobbyEl.classList.contains('hidden')) {
      const ok = await loadGame();
      if (ok && gameStarted) {
        clearInterval(pollTimer);
        pvpLobbyEl.classList.add('hidden');
      }
    } else {
      clearInterval(pollTimer);
    }
  }, 2000);
}

async function loadGame() {
  if (!GAME_ID) return false;
  try {
    const url = MY_SIDE ? `${API_URL}/games/${GAME_ID}?side=${MY_SIDE}` : `${API_URL}/games/${GAME_ID}`;
    const res = await fetch(url);
    if (!res.ok) return false;
    const data = await res.json();
    applyState(data.game);
    return true;
  } catch (e) {
    return false;
  }
}

function applyState(state) {
  if (!state) return;
  lastState = state;
  GAME_ID = state.id;
  GAME_MODE = state.mode || 'solo';
  BOARD_SIZE = state.board_size;
  DEBUG_MODE = state.debug;
  gameStarted = state.game_started;
  document.documentElement.style.setProperty('--cell-size', BOARD_SIZE === 24 ? '22px' : '28px');

  saveGameToHistory(state);

  if (GAME_MODE === 'pvp') {
    if (!MY_SIDE) {
      statusEl.textContent = state.players_ready?.host ? 'Host is waiting for a guest.' : 'Waiting for host.';
      return;
    }

    playerTurn = state.is_your_turn;
    if (state.target_mode) {
      actionMode = state.target_mode.ability;
    } else if (!state.is_your_turn || state.winner) {
      actionMode = 'basic';
    }
    doubleTapPending = state.double_tap_pending || 0;
    targetMode = state.target_mode || null;
    playerIntel = new Map(Object.entries(state.enemy_intel || {}));
    enemyIntel = new Map(Object.entries(state.your_intel || {}));

    const player = boardToCells(state.your_board);
    playerBoard = player.board;
    playerShips = state.your_ships;
    playerShips.forEach((ship) => {
      ship.cells.forEach(([cx, cy]) => {
        const cell = playerBoard[cy][cx];
        if (cell) cell.ship = ship;
      });
    });

    const enemy = boardToCells(state.enemy_board);
    enemyBoard = enemy.board;
    enemyShips = state.enemy_ships;
    enemyShips.forEach((ship) => {
      ship.cells.forEach(([cx, cy]) => {
        const cell = enemyBoard[cy][cx];
        if (cell) cell.ship = ship;
      });
    });

    statusEl.textContent = state.status || '';

    if (gameStarted || state.winner) {
      if (state.target_mode) {
        actionMode = state.target_mode.ability;
      } else if (!state.is_your_turn || state.winner) {
        actionMode = 'basic';
      }
      setupEl.classList.add('hidden');
      pvpLobbyEl.classList.add('hidden');
      if (MY_SIDE === 'host') {
        const base2 = window.location.origin + window.location.pathname;
        pvpFooterLinkEl.value = `${base2}?game=${GAME_ID}&side=guest`;
        pvpFooterEl.classList.remove('hidden');
      }
      gameEl.classList.remove('hidden');
      controlsEl.classList.remove('hidden');
      hamburgerMenu.classList.add('hidden');
      enemyBoardEl.classList.toggle('debug', DEBUG_MODE || !!state.winner);
      renderBoard(playerBoardEl, playerBoard, true, playerIntel);
      renderBoard(enemyBoardEl, enemyBoard, DEBUG_MODE || !!state.winner, enemyIntel, true);
      bindEnemyBoard();
      if (state.winner) {
        actionMode = 'basic';
        targetMode = null;
        targetControlsEl.classList.add('hidden');
      }
      renderAbilityBar();
      if (targetMode) {
        targetControlsEl.classList.remove('hidden');
        targetLabelEl.textContent = `${abilityLabel(targetMode.ability)} origin set at ${String.fromCharCode(65 + targetMode.x)}${targetMode.y + 1}. Choose direction:`;
      } else {
        targetControlsEl.classList.add('hidden');
      }
      if (state.winner) clearInterval(pollTimer);
      else ensurePvpPolling();
    } else if (MY_SIDE === 'host') {
      // Host stays in lobby until guest is ready and game starts
      setupEl.classList.add('hidden');
      gameEl.classList.add('hidden');
      controlsEl.classList.add('hidden');
      pvpLobbyEl.classList.remove('hidden');
      updateLobbyStatus(state);
    } else {
      // Guest is still placing fleet
      setupEl.classList.remove('hidden');
      gameEl.classList.add('hidden');
      controlsEl.classList.add('hidden');
      pvpLobbyEl.classList.add('hidden');
      statusEl.textContent = 'Place your fleet, then click Join Game.';
      startBtn.textContent = 'Join Game';
      startBtn.disabled = playerShips.length !== 5;
      renderDock();
      renderSetupBoard();
      bindPlacement();
    }
  } else {
    // Solo mode
    playerTurn = state.player_turn;
    actionMode = state.action_mode;
    doubleTapPending = state.double_tap_pending;
    targetMode = state.target_mode;
    playerIntel = new Map(Object.entries(state.enemy_intel || {}));
    enemyIntel = new Map(Object.entries(state.player_intel || {}));

    const player = boardToCells(state.player_board);
    playerBoard = player.board;
    playerShips = state.player_ships;
    playerShips.forEach((ship) => {
      ship.cells.forEach(([cx, cy]) => {
        const cell = playerBoard[cy][cx];
        if (cell) cell.ship = ship;
      });
    });

    const enemy = boardToCells(state.enemy_board);
    enemyBoard = enemy.board;
    enemyShips = state.enemy_ships;
    enemyShips.forEach((ship) => {
      ship.cells.forEach(([cx, cy]) => {
        const cell = enemyBoard[cy][cx];
        if (cell) cell.ship = ship;
      });
    });

    statusEl.textContent = state.status || '';

    if (gameStarted || state.winner) {
      actionMode = 'basic';
      setupEl.classList.add('hidden');
      pvpLobbyEl.classList.add('hidden');
      if (MY_SIDE === 'host') {
        const base2 = window.location.origin + window.location.pathname;
        pvpFooterLinkEl.value = `${base2}?game=${GAME_ID}&side=guest`;
        pvpFooterEl.classList.remove('hidden');
      }
      gameEl.classList.remove('hidden');
      controlsEl.classList.remove('hidden');
      hamburgerMenu.classList.add('hidden');
      enemyBoardEl.classList.toggle('debug', DEBUG_MODE || !!state.winner);
      renderBoard(playerBoardEl, playerBoard, true, playerIntel);
      renderBoard(enemyBoardEl, enemyBoard, DEBUG_MODE || !!state.winner, enemyIntel, true);
      bindEnemyBoard();
      if (state.winner) {
        actionMode = 'basic';
        targetMode = null;
        targetControlsEl.classList.add('hidden');
      }
      renderAbilityBar();
      if (targetMode) {
        targetControlsEl.classList.remove('hidden');
        targetLabelEl.textContent = `${abilityLabel(targetMode.ability)} origin set at ${String.fromCharCode(65 + targetMode.x)}${targetMode.y + 1}. Choose direction:`;
      } else {
        targetControlsEl.classList.add('hidden');
      }
    } else {
      setupEl.classList.remove('hidden');
      gameEl.classList.add('hidden');
      controlsEl.classList.add('hidden');
      hamburgerMenu.classList.add('hidden');
      renderDock();
      renderSetupBoard();
      bindPlacement();
      renderHistory();
    }
  }
}

let enemyBoardBound = false;
function bindEnemyBoard() {
  if (enemyBoardBound) return;
  enemyBoardBound = true;
  enemyBoardEl.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    handleEnemyClick(Number(cell.dataset.x), Number(cell.dataset.y));
  });
  enemyBoardEl.addEventListener('mouseenter', (e) => {
    const cell = e.target.closest('.cell');
    if (cell) previewAbility(cell, true);
  }, true);
  enemyBoardEl.addEventListener('mouseleave', () => clearAbilityPreview());
}

async function handleEnemyClick(x, y) {
  if (!gameStarted) {
    statusEl.textContent = 'Game not started yet.';
    return;
  }
  if (!playerTurn) {
    statusEl.textContent = 'Not your turn.';
    return;
  }
  if (targetMode) return;

  const endpoint = MY_SIDE
    ? `${API_URL}/games/${GAME_ID}/action?side=${MY_SIDE}`
    : `${API_URL}/games/${GAME_ID}/action`;
  const body = { action: actionMode, x, y };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return;
  const data = await res.json();
  await paceComputerTurn(data);
}

function revealPlayerShot(state) {
  // Render the enemy board immediately so the player sees their own shot land
  // right away, while the computer's reply stays hidden on the player board.
  enemyIntel = new Map(Object.entries(state.player_intel || {}));
  const enemy = boardToCells(state.enemy_board);
  enemyBoard = enemy.board;
  enemyShips = state.enemy_ships;
  enemyShips.forEach((ship) => {
    ship.cells.forEach(([cx, cy]) => {
      const cell = enemyBoard[cy][cx];
      if (cell) cell.ship = ship;
    });
  });
  renderBoard(enemyBoardEl, enemyBoard, DEBUG_MODE || !!state.winner, enemyIntel, true);
}

async function paceComputerTurn(data) {
  // Solo vs computer: reveal the player's shot instantly, then pause so the
  // computer's move doesn't feel mechanical. Debug mode stays instant.
  if (GAME_MODE !== 'solo' || DEBUG_MODE) {
    applyState(data.game);
    return;
  }
  revealPlayerShot(data.game);
  // If the player just won, or is mid-double-tap (shot 1/2), the computer
  // hasn't moved — finish immediately. Otherwise the computer already moved
  // synchronously and we pace the reveal.
  const st = data.game;
  if (st.winner || st.double_tap_pending) {
    applyState(st);
    return;
  }
  playerTurn = false;
  renderAbilityBar();
  statusEl.textContent = 'Computer is thinking…';
  await new Promise((r) => setTimeout(r, 800 + Math.random() * 500));
  applyState(st);
}

async function executeTargetMode(dirName) {
  if (!targetMode || !GAME_ID) return;
  const endpoint = MY_SIDE
    ? `${API_URL}/games/${GAME_ID}/direction?side=${MY_SIDE}`
    : `${API_URL}/games/${GAME_ID}/direction`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ direction: dirName }),
  });
  if (!res.ok) return;
  const data = await res.json();
  await paceComputerTurn(data);
}

const ABILITY_META = {
  basic: { name: 'Basic Strike', ship: '—', category: 'basic', hint: 'Select 1 cell', banner: 'Targeting: Basic Strike — select one cell' },
  airstrike: { name: 'Airstrike', ship: 'Carrier', category: 'damage', hint: 'Select 1 cell + auto-splash', banner: 'Targeting: Airstrike — select a cell, splash hits 2 adjacent cells' },
  broadside: { name: 'Broadside', ship: 'Battleship', category: 'damage', hint: 'Select a 3-cell line', banner: 'Targeting: Broadside — select a starting cell, then choose direction' },
  sonar: { name: 'Sonar Ping', ship: 'Cruiser', category: 'intel', hint: 'Select a 3×3 area — no damage', banner: 'Targeting: Sonar Ping — select a 3×3 area to reveal' },
  torpedo: { name: 'Torpedo Run', ship: 'Submarine', category: 'damage', hint: 'Select direction up to 4 cells', banner: 'Targeting: Torpedo Run — select a starting cell, then choose direction' },
  doubletap: { name: 'Double Tap', ship: 'Destroyer', category: 'damage', hint: 'Select 2 separate cells', banner: 'Targeting: Double Tap — select two separate cells' },
};

const ABILITY_ORDER = ['airstrike', 'broadside', 'sonar', 'torpedo', 'doubletap'];

function selectAbility(ability) {
  actionMode = ability;
  targetMode = null;
  targetControlsEl.classList.add('hidden');
  if (ability !== 'doubletap') doubleTapPending = 0;
  renderAbilityBar();
  updateTargetingBanner();
}

function updateTargetingBanner() {
  const meta = ABILITY_META[actionMode];
  if (!meta || actionMode === 'basic') {
    targetingBannerEl.classList.add('hidden');
    return;
  }
  targetingBannerEl.textContent = meta.banner;
  targetingBannerEl.classList.remove('hidden');
}

function renderAbilityBar() {
  abilityBarEl.innerHTML = '';
  if (!gameStarted) return;

  const canAct = (playerTurn || DEBUG_MODE) && !(lastState && lastState.winner);

  const basic = ABILITY_META.basic;
  const basicCard = document.createElement('button');
  basicCard.className = `ability-card basic ${actionMode === 'basic' ? 'active' : ''}`;
  basicCard.innerHTML = `
    <span class="ability-name">${basic.name}</span>
    <span class="ability-ship">${basic.ship}</span>
    <span class="ability-hint">${basic.hint}</span>
  `;
  basicCard.disabled = !canAct;
  basicCard.addEventListener('click', () => {
    if (!canAct) return;
    selectAbility('basic');
  });
  abilityBarEl.appendChild(basicCard);

  const byName = {};
  playerShips.forEach((ship) => { byName[ship.name] = ship; });

  ABILITY_ORDER.forEach((ability) => {
    const meta = ABILITY_META[ability];
    const ship = byName[meta.ship];
    if (!ship) return;
    const ready = !ship.sunk && (DEBUG_MODE || (ship.cooldown || 0) <= 0);
    const onCooldown = !ship.sunk && !DEBUG_MODE && (ship.cooldown || 0) > 0;
    const lost = ship.sunk;

    const card = document.createElement('button');
    card.className = `ability-card ${meta.category} ${actionMode === ability ? 'active' : ''} ${lost ? 'lost' : ''}`;
    card.disabled = !ready || lost || !canAct;
    card.innerHTML = `
      <span class="ability-name">${meta.name}</span>
      <span class="ability-ship">${meta.ship}${lost ? ' — SUNK' : ''}</span>
      <span class="ability-hint">${meta.hint}</span>
      ${onCooldown ? `<span class="ability-cooldown">${ship.cooldown}</span>` : ''}
    `;
    card.addEventListener('click', () => {
      if (!ready || lost || !canAct) return;
      selectAbility(ability);
    });
    abilityBarEl.appendChild(card);
  });

  updateTargetingBanner();
}

function abilityPreviewColor() {
  const meta = ABILITY_META[actionMode];
  if (!meta) return '#21618c';
  if (meta.category === 'intel') return '#1d4a73';
  if (meta.category === 'damage') return '#5a2a2a';
  return '#21618c';
}

function previewAbility(cellEl, show) {
  if (!cellEl || !gameStarted || !playerTurn || targetMode) return;
  clearAbilityPreview();
  const x = Number(cellEl.dataset.x);
  const y = Number(cellEl.dataset.y);

  enemyBoardEl.classList.toggle('sonar-hover', actionMode === 'sonar');

  let coords = [];
  if (actionMode === 'basic' || actionMode === 'doubletap') {
    coords = [[x, y]];
  } else if (actionMode === 'airstrike') {
    coords = [[x, y], [x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([cx, cy]) => inBounds(cx, cy));
  } else if (actionMode === 'broadside') {
    coords = [[x, y], [x + 1, y], [x + 2, y]].filter(([cx, cy]) => inBounds(cx, cy));
  } else if (actionMode === 'sonar') {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (inBounds(nx, ny)) coords.push([nx, ny]);
      }
    }
  } else if (actionMode === 'torpedo') {
    coords = [[x, y]];
  }

  const color = abilityPreviewColor();
  coords.forEach(([cx, cy]) => {
    const el = enemyBoardEl.querySelector(`.cell[data-x="${cx}"][data-y="${cy}"]`);
    if (el) {
      el.style.background = color;
      el.style.opacity = '0.7';
      if (actionMode === 'sonar') {
        el.style.outline = '2px solid #f0d048';
        el.style.outlineOffset = '-1px';
        el.style.zIndex = '1';
      }
    }
  });
}

function clearAbilityPreview() {
  enemyBoardEl.querySelectorAll('.cell').forEach((el) => {
    el.style.background = '';
    el.style.opacity = '';
    el.style.outline = '';
    el.style.outlineOffset = '';
    el.style.zIndex = '';
  });
  enemyBoardEl.classList.remove('sonar-hover');
}

randomBtn.addEventListener('click', () => {
  if (gameStarted) return;
  const result = randomizeBoard(SHIP_TYPES);
  playerBoard = result.board;
  playerShips = result.ships;
  dockOrientations = {};
  shipInfoEl.textContent = '';
  renderDock();
  renderSetupBoard();
  bindPlacement();
  startBtn.disabled = false;
});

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
      const ship = { name: shipType.name, size: shipType.size, cells: cells.map(([a, b]) => [a, b]), hits: 0, sunk: false, cooldown: 0 };
      cells.forEach(([cx, cy]) => { board[cy][cx] = { ship, hit: false }; });
      placed.push(ship);
      placedOk = true;
    }
    if (!placedOk) return randomizeBoard(shipsList);
  }
  return { board, ships: placed };
}

resetBtn.addEventListener('click', () => {
  window.location.href = 'index.html';
});
startBtn.addEventListener('click', () => {
  if (MY_SIDE === 'guest') {
    joinPvpGame();
  } else {
    startGame();
  }
});
menuNewGame.addEventListener('click', () => {
  window.location.href = 'index.html';
});

hamburgerBtn.addEventListener('click', () => {
  hamburgerMenu.classList.toggle('hidden');
});

function openHowToModal() {
  hamburgerMenu.classList.add('hidden');
  howToModal.classList.remove('hidden');
  howToModal.querySelector('.modal-body').scrollTop = 0;
}

function closeHowToModal() {
  howToModal.classList.add('hidden');
}

menuHowToPlay.addEventListener('click', openHowToModal);
howToClose.addEventListener('click', closeHowToModal);

howToModal.addEventListener('click', (e) => {
  if (e.target === howToModal) closeHowToModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !howToModal.classList.contains('hidden')) {
    closeHowToModal();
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
  if (GAME_MODE === 'pvp') debugToggle.checked = false;
});

function copyToClipboard(inputEl, buttonEl) {
  inputEl.select();
  navigator.clipboard.writeText(inputEl.value).then(() => {
    const original = buttonEl.textContent;
    buttonEl.textContent = 'Copied!';
    setTimeout(() => buttonEl.textContent = original, 1500);
  });
}

copyLinkBtn.addEventListener('click', () => copyToClipboard(pvpLinkEl, copyLinkBtn));
copyFooterLinkBtn.addEventListener('click', () => copyToClipboard(pvpFooterLinkEl, copyFooterLinkBtn));

cancelLobbyBtn.addEventListener('click', () => {
  window.location.href = 'index.html';
});

targetControlsEl.querySelectorAll('button[data-dir]').forEach((btn) => {
  btn.addEventListener('click', () => executeTargetMode(btn.dataset.dir));
  btn.addEventListener('mouseenter', () => previewTargetDirection(btn.dataset.dir));
  btn.addEventListener('mouseleave', () => clearAbilityPreview());
});
document.getElementById('cancel-target-btn').addEventListener('click', () => {
  targetMode = null;
  targetControlsEl.classList.add('hidden');
  clearAbilityPreview();
});

function previewTargetDirection(dirName) {
  if (!targetMode || targetMode.ability !== 'torpedo') return;
  clearAbilityPreview();
  const directions = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0],
  };
  const [dx, dy] = directions[dirName] || [0, 0];
  const x = targetMode.x;
  const y = targetMode.y;
  const coords = [];
  for (let i = 0; i < 4; i++) {
    const nx = x + dx * i;
    const ny = y + dy * i;
    if (!inBounds(nx, ny)) break;
    coords.push([nx, ny]);
  }
  const color = abilityPreviewColor();
  coords.forEach(([cx, cy]) => {
    const el = enemyBoardEl.querySelector(`.cell[data-x="${cx}"][data-y="${cy}"]`);
    if (el) {
      el.style.background = color;
      el.style.opacity = '0.7';
      el.style.outline = '2px solid #f0d048';
      el.style.outlineOffset = '-1px';
      el.style.zIndex = '1';
    }
  });
}

function updateLobbyStatus(state) {
  const accessed = state.guest_accessed_at;
  const ready = state.guest_ready;
  const p = pvpLobbyEl.querySelector('p');
  if (ready) {
    statusEl.textContent = 'Opponent ready. Starting game...';
    if (p) p.textContent = 'Opponent is ready. Game will start momentarily.';
  } else if (accessed) {
    statusEl.textContent = 'Opponent has opened the link. Waiting for them to place their fleet.';
    if (p) p.textContent = 'Guest has opened the link. Waiting for them to place their fleet and click Start Game.';
  } else {
    statusEl.textContent = 'Waiting for opponent.';
    if (p) p.textContent = 'Send this link to player 2. Waiting for them to open it.';
  }
}

function ensurePvpPolling() {
  clearInterval(pollTimer);
  if (GAME_MODE === 'pvp' && GAME_ID) {
    pollTimer = setInterval(() => {
      loadGame();
    }, 2000);
  }
}

const params = new URLSearchParams(window.location.search);
const urlGameId = params.get('game');
const urlSide = params.get('side');
if (urlGameId) {
  GAME_ID = urlGameId;
  if (urlSide === 'guest') {
    MY_SIDE = 'guest';
    GAME_MODE = 'pvp';
    modeSelect.value = 'pvp';
    setupEl.classList.add('guest-only');
    const debugOption = document.getElementById('debug-menu-option');
    if (debugOption) debugOption.classList.add('hidden');
    if (debugToggle) debugToggle.checked = false;
    statusEl.textContent = 'Place your fleet, then click Start Game to join.';
    fetch(`${API_URL}/games/${GAME_ID}/access`, { method: 'POST' }).catch(() => {});
  } else if (urlSide === 'host') {
    MY_SIDE = 'host';
    GAME_MODE = 'pvp';
    modeSelect.value = 'pvp';
    const debugOption = document.getElementById('debug-menu-option');
    if (debugOption) debugOption.classList.add('hidden');
    if (debugToggle) debugToggle.checked = false;
  }
  loadGame();
  ensurePvpPolling();
} else {
  setBoardSize(16);
  resetGame();
}
