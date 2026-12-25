// One transient particle surface per visible chart; only confirmed events enter it.
const activeSalvos = new WeakMap();
function salvo(board, plan) {
  if (reducedMotion.matches || !board.offsetWidth || !plan.length) return;
  const layer = board.querySelector('.fx-layer');
  let scene = activeSalvos.get(layer);
  if (!scene?.canvas.isConnected) {
    const canvas = document.createElement('canvas');
    canvas.className = 'salvo';
    const dpr = Math.min(window.devicePixelRatio, 2);
    const w = layer.clientWidth,
      h = layer.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    scene = { canvas, ctx, w, h, events: [] };
    layer.append(canvas);
    activeSalvos.set(layer, scene);
    requestAnimationFrame(function frame(now) {
      if (!canvas.isConnected || reducedMotion.matches) {
        canvas.remove();
        return;
      }
      ctx.clearRect(0, 0, w, h);
      scene.events = scene.events.filter((event) => {
        const t = now - event.start;
        if (t < 0) return true;
        if (t > event.life) return false;
        ctx.save();
        ctx.translate(event.cx, event.cy);
        drawOrdnance(scene, event, t / event.life);
        ctx.restore();
        return true;
      });
      if (scene.events.length) requestAnimationFrame(frame);
      else canvas.remove();
    });
  }
  const origin = layer.getBoundingClientRect();
  const start = performance.now();
  const lives = {
    'fx-burst': 1100,
    'fx-incoming': 850,
    'fx-ring': 850,
    'fx-jet': 790,
    'fx-tracer': 235,
    'fx-seeker': 580,
    'fx-ping-ring': 970,
    'fx-wake': 430,
    'fx-sunk-foam': 1390,
  };
  for (const { style, x, y, delay = 0, dx = 0, dy = 0 } of plan) {
    if (!lives[style] || scene.events.length >= 32) continue;
    const r = board.querySelector(`.cell[data-x="${x}"][data-y="${y}"]`).getBoundingClientRect();
    scene.events.push({
      style,
      start: start + delay,
      life: lives[style],
      cx: r.left - origin.left + r.width / 2,
      cy: r.top - origin.top + r.height / 2,
      size: r.width,
      dx,
      dy,
    });
  }
  return start;
}
function drawOrdnance({ ctx: c, w, h }, { style, cx, cy, size, dx, dy }, p) {
  const tau = Math.PI * 2;
  const u = Math.max(16, size);
  function glow(x, y, r, hot = false) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, hot ? '#fffedd' : '#edffff');
    g.addColorStop(0.22, hot ? '#ffab43' : '#75f6ff');
    g.addColorStop(0.55, hot ? '#ff481776' : '#31baff60');
    g.addColorStop(1, 'transparent');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function line(x, y, a, b, color, width) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(a, b);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function ring(r, color, width) {
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  c.globalCompositeOperation = 'lighter';
  if (style === 'fx-seeker') {
    // Home through the designated center, then bank toward the confirmed return.
    const ax = dx * size,
      ay = dy * size;
    const path = (t) => {
      const cruise = Math.max(0, 1 - t / 0.68),
        turn = Math.min(1, (1 - t) / 0.32);
      return [
        ax * turn + (w * 0.5 - cx) * cruise + Math.sin(t * Math.PI * 2) * cruise * u * 2,
        ay * turn + (h + u - cy) * cruise + u * Math.sin(Math.PI * turn) * 0.45,
      ];
    };
    c.save();
    c.translate(ax, ay);
    c.rotate(p * tau);
    c.strokeStyle = '#75ffee';
    c.lineWidth = 1.6;
    for (let i = 0; i < 4; i++) {
      c.rotate(tau / 4);
      c.beginPath();
      c.arc(0, 0, u * (1.65 - p * 1.3), 0, 0.9);
      c.stroke();
    }
    c.restore();
    for (let i = 19; i > 0; i--) {
      const t = p - i * 0.011;
      if (t < 0) continue;
      line(
        ...path(t),
        ...path(t + 0.011),
        `rgba(255,${225 - i * 7},90,${1 - i / 20})`,
        u * (0.18 - i * 0.008),
      );
    }
    const [x, y] = path(p);
    glow(x, y, u * 0.67, true);
    line(...path(Math.max(0, p - 0.025)), x, y, '#fffde1', 3);
    return;
  }
  if (style === 'fx-jet') {
    // Three banking aircraft in echelon; center aircraft crosses the reticle midflight.
    const center = (w + u * 3) * (1 - p * 2);
    for (let i = -1; i <= 1; i++) {
      const x = center + Math.abs(i) * u * 1.8,
        y = i * u * 1.5 + center * 0.24;
      c.save();
      c.translate(x, y);
      c.rotate(0.236);
      c.scale(u / 30, u / 30);
      for (const dy of [-6, 6]) {
        const g = c.createLinearGradient(16, 0, 185, 0);
        g.addColorStop(0, '#fffdf1');
        g.addColorStop(1, '#dbfaff00');
        line(16, dy, 185, dy, g, 1.5);
        glow(21, dy, 8, true);
      }
      c.globalCompositeOperation = 'source-over';
      c.shadowColor = '#001020';
      c.shadowBlur = 5;
      c.shadowOffsetY = 9;
      c.beginPath();
      c.moveTo(-42, 0);
      for (const [a, b] of [
        [-14, -5],
        [8, -30],
        [14, -30],
        [8, -8],
        [20, -7],
        [26, -14],
        [31, -14],
        [24, 0],
        [31, 14],
        [26, 14],
        [20, 7],
        [8, 8],
        [14, 30],
        [8, 30],
        [-14, 5],
      ])
        c.lineTo(a, b);
      c.fillStyle = '#c1d6df';
      c.fill();
      c.shadowBlur = 0;
      c.shadowOffsetY = 0;
      line(-24, 0, 21, 0, '#3e5567', 5);
      line(-29, 0, -14, 0, '#0e2a3b', 4);
      c.restore();
    }
    return;
  }
  if (style === 'fx-tracer') {
    const x = (cx > w * 0.7 ? -w : w) * 0.68 * (1 - p),
      y = -(cy + u) * (1 - p);
    line(x, y, x * 1.6, y * 1.6, '#ffc67a88', 3);
    line(x, y, x * 1.3, y * 1.3, '#ffedd7', 1.8);
    glow(x, y, u * 0.6, true);
    return;
  }
  if (style === 'fx-ping-ring') {
    const radius = u * (0.45 + 5 * p);
    c.globalAlpha = (1 - p) ** 2;
    ring(radius, '#59ffde', 1.5);
    ring(radius * 0.96, '#58ffe6', 0.65);
    const beam = c.createConicGradient(tau * p, 0, 0);
    beam.addColorStop(0, '#7bffe65c');
    beam.addColorStop(0.24, '#2bffdc00');
    c.fillStyle = beam;
    c.beginPath();
    c.arc(0, 0, radius, 0, tau);
    c.fill();
    return;
  }
  const blast = style === 'fx-burst' || style === 'fx-sunk-foam';
  const wake = style === 'fx-wake';
  const r = u * (wake ? 0.45 : blast ? 2.35 : 1.45);
  c.globalAlpha = (1 - p) ** 1.5;
  ring(r * Math.sqrt(p), blast ? '#ffb976' : '#9df7ff', 1.6);
  ring(r * Math.sqrt(p) * 0.76, '#bcfeff', 0.8);
  if (p < 0.52) glow(0, 0, r * (0.17 + Math.sin(p * 6) * 0.75), blast);
  // Deterministic polar spray so successive frames follow the same fragments.
  for (let i = 0; i < (wake ? 10 : 42); i++) {
    const a = i * 2.4,
      d = r * (0.85 + 0.51 * Math.sin(i * 71));
    const x = Math.cos(a) * d * p,
      y = Math.sin(a) * d * p + r * p * (p - 1) * 1.55;
    c.globalAlpha = (1 - p) ** 1.6;
    line(
      x,
      y,
      x * (1.3 - p * 0.28),
      y * (1.3 - p * 0.28),
      blast ? (i % 3 ? '#ff9939' : '#fff9be') : '#cefaff',
      i % 3 === 0 ? 2 : 1,
    );
    if (i % 5 === 0) glow(x, y, r * 0.135, blast);
  }
  if (blast) {
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 0.6 * Math.sin(p * Math.PI);
    for (let i = 0; i < 7; i++) {
      const x = r * (Math.sin(i * 12) * 0.35 + p * 0.44),
        y = -r * (0.35 + Math.sin(i) * 0.3 + p * 0.6) * p;
      const fog = c.createRadialGradient(x, y, 0, x, y, r * 0.52);
      fog.addColorStop(0, '#151f2ad6');
      fog.addColorStop(1, '#46545a00');
      c.fillStyle = fog;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }
}
