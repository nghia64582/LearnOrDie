// rocket-sim – cần gạt điều khiển ga bằng chuột.
(function () {
  'use strict';
  const RS = window.RS;

  let game = null, root = null, canvas = null, ctx = null;
  let hovered = false, dragging = false, pointerId = null, dragOffset = 0;
  let W = 220, H = 450, dpr = 1, top = 70, bottom = 400;
  let shownRocket = null, shownMax = 0, hoverShown = null;
  let ticks = new Map();
  let info = null;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cxOf = () => Math.round(W * 0.43);
  // Thang bình phương: mở rộng vùng ga thấp. T = 100 * p² (%).
  const positionOf = (v) => Math.sqrt(clamp(v, 0, 1));
  const yOf = (v) => bottom - positionOf(v) * (bottom - top);

  function playable() {
    return game && game.state === 'playing' && game.rocket && !game.rocket.crashed;
  }

  function syncAppearance() {
    if (!root) return;
    const active = hovered || dragging;
    root.classList.toggle('active', active);
    root.classList.toggle('enabled', active && playable());
  }

  function stopDrag() {
    dragging = false;
    if (canvas && pointerId !== null) {
      try { if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId); } catch (e) { /* đã thả */ }
    }
    pointerId = null;
    if (root) root.classList.remove('dragging');
    syncAppearance();
  }

  function setFromPointer(e) {
    if (!playable()) { stopDrag(); return; }
    const r = canvas.getBoundingClientRect();
    const y = e.clientY - r.top - dragOffset;
    const p = clamp((bottom - y) / (bottom - top), 0, 1);
    game.rocket.throttle = p * p;
  }

  function init(g) {
    game = g;
    root = document.getElementById('throttle-lever');
    canvas = document.getElementById('throttle-canvas');
    ctx = canvas.getContext('2d');

    function contains(e) {
      const r = root.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    }
    root.addEventListener('pointerenter', () => { hovered = true; syncAppearance(); });
    root.addEventListener('pointerleave', () => { hovered = false; syncAppearance(); });
    window.addEventListener('blur', () => { hovered = false; stopDrag(); });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (e.pointerId !== pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      hovered = contains(e);
      setFromPointer(e);
      syncAppearance();
    }, { passive: false });

    root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hovered = true;
      syncAppearance();
      if (!playable() || e.button !== 0 || dragging) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const handleY = yOf(game.rocket.throttle);
      dragOffset = Math.abs(x - cxOf()) <= 36 && Math.abs(y - handleY) <= 13 ? y - handleY : 0;
      dragging = true;
      pointerId = e.pointerId;
      root.classList.add('dragging');
      try { canvas.setPointerCapture(pointerId); } catch (err) { /* trình duyệt không hỗ trợ */ }
      const sel = window.getSelection && window.getSelection();
      if (sel) sel.removeAllRanges();
      setFromPointer(e);
    });

    function end(e) {
      if (!dragging || (e.pointerId !== undefined && e.pointerId !== pointerId)) return;
      if (e.type === 'pointerup') {
        setFromPointer(e);
        hovered = contains(e);
      }
      e.preventDefault();
      stopDrag();
    }
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', () => { if (dragging) stopDrag(); });

    root.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    for (const type of ['click', 'dblclick', 'auxclick', 'contextmenu', 'selectstart', 'dragstart']) {
      root.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); });
    }
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false });
    layout();
    window.addEventListener('resize', layout);
  }

  let lastLayout = '';
  function layout() {
    if (!root) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const missions = document.getElementById('missions');
    const help = document.getElementById('help');

    const w = Math.round(vw < 900 ? 168 : clamp(vw * 0.145, 176, 224));
    const right = 10;
    const h = Math.round(clamp(vh * 0.5, Math.min(220, vh - 20), vh - 20));
    const y = Math.round((vh - h) / 2);
    const x = Math.round(vw - right - w);
    const ratio = window.devicePixelRatio || 1;
    const key = [vw, vh, w, h, x, y, ratio].join(',');
    if (key === lastLayout) return;
    lastLayout = key;
    W = w; H = h; dpr = ratio;
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.style.width = w + 'px';
    root.style.height = h + 'px';
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    top = H < 300 ? 57 : 68;
    bottom = H - 65;
    const column = document.getElementById('right-panels');
    if (column) {
      const zoom = parseFloat(getComputedStyle(column).zoom) || 1;
      column.style.right = ((w + 10 + 7) / zoom) + 'px';
    }
    if (help) {
      const mrect = missions ? missions.getBoundingClientRect() : null;
      // Đặt bảng hướng dẫn bên trái cột nhiệm vụ.
      help.style.right = Math.round(vw - (mrect ? mrect.left : x) + 8) + 'px';
      help.style.top = vh < 650 ? '10px' : '70px';
    }
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }
  function poly(points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
  }
  function circle(x, y, r) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  function text(s, x, y, align, color, size, bold) {
    ctx.font = (bold ? 'bold ' : '') + (size || 11) + 'px "Segoe UI", Roboto, Arial, sans-serif';
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color || '#e6e9f0';
    ctx.fillText(s, x, y);
  }

  // Chọn nhãn gia tốc tròn theo nhiều bậc, ưu tiên các giá trị dễ đọc.
  function accelerationTicks(max, len) {
    const candidates = [];
    function add(v) {
      v = Number(v.toFixed(1));
      if (v >= 0.1 && v <= max + 1e-9 && !candidates.includes(v)) candidates.push(v);
    }
    const topExp = Math.ceil(Math.log10(Math.max(1, max)));
    for (let e = topExp; e >= 0; e--) for (const m of [1, 5, 2]) add(m * Math.pow(10, e));
    add(0.5);
    for (let e = topExp; e >= 0; e--) for (const m of [15, 30, 40, 3, 4, 7]) add(m * Math.pow(10, e));
    for (const v of [3, 0.2, 0.3, 0.7, 1.5, 0.1]) add(v);
    const chosen = [0];
    for (const v of candidates) {
      const y = positionOf(v / max) * len;
      if (chosen.every((c) => Math.abs(positionOf(c / max) * len - y) >= 17)) chosen.push(v);
    }
    return chosen.sort((a, b) => a - b);
  }

  function percentLabels(len) {
    const priority = [0, 100, 5, 10, 50, 20, 2, 1, 30, 70, 15, 40, 60, 80, 90];
    const chosen = [];
    const spacing = len < 240 ? 13 : 12.5;
    for (const v of priority) {
      const y = Math.sqrt(v / 100) * len;
      if (chosen.every((c) => Math.abs(Math.sqrt(c / 100) * len - y) >= spacing)) chosen.push(v);
    }
    return chosen.sort((a, b) => a - b);
  }

  function calculate(g) {
    const rk = g.rocket;
    const st = rk.stages[rk.stageIndex];
    const dom = RS.Planets.dominant(g.bodies, rk.x, rk.y);
    const r2 = Math.max(1, (rk.x - dom.x) ** 2 + (rk.y - dom.y) ** 2);
    const gravity = dom.mu / r2;
    const mass = RS.Rocket.mass(rk);
    const maxAccel = st ? st.thrust / mass : 0;
    const fuel = !!(st && st.fuel > 0);
    const hover = st && st.thrust > 0 ? mass * gravity / st.thrust : Infinity;
    return {
      body: dom, gravity, mass, maxAccel, fuel, hover,
      insufficient: !fuel || !Number.isFinite(hover) || hover > 1,
      command: rk.throttle,
      actual: RS.Rocket.actualThrottle(rk),
    };
  }

  function update(g, real) {
    if (!root) return;
    const visible = g.state !== 'menu' && !!g.rocket;
    root.classList.toggle('hidden', !visible);
    if (!visible) { if (dragging) stopDrag(); return; }
    if (!playable() && dragging) stopDrag();
    layout();
    syncAppearance();

    info = calculate(g);
    const dt = clamp(real || 0, 0, 0.1);
    const reset = shownRocket !== g.rocket;
    if (reset) {
      shownRocket = g.rocket;
      shownMax = info.maxAccel;
      hoverShown = null;
      ticks = new Map();
      if (dragging) stopDrag();
    }
    const k = 1 - Math.exp(-dt / 0.12);
    shownMax += (info.maxAccel - shownMax) * k;
    if (Math.abs(info.maxAccel - shownMax) < 1e-6) shownMax = info.maxAccel;

    const len = bottom - top;
    const desired = new Set();
    if (shownMax > 0 && Number.isFinite(shownMax)) {
      for (const v of accelerationTicks(shownMax, len)) desired.add(v);
    }
    for (const v of desired) if (!ticks.has(v)) ticks.set(v, reset ? 1 : 0);
    for (const [v, a] of ticks) {
      const target = desired.has(v) ? 1 : 0;
      const n = a + (target - a) * (1 - Math.exp(-dt / 0.15));
      if (target === 0 && n < 0.03) ticks.delete(v);
      else ticks.set(v, n);
    }

    const hp = Number.isFinite(info.hover) ? clamp(info.hover, 0, 1) : 1;
    if (hoverShown === null || reset) hoverShown = hp;
    else hoverShown += (hp - hoverShown) * k;
    if (info.insufficient) hoverShown = 1;
    info.shownMax = shownMax;
    info.shownHover = hoverShown;
    draw();
  }

  function draw() {
    const cx = cxOf();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const active = (hovered || dragging) && playable();

    rr(0.5, 0.5, W - 1, H - 1, 9);
    ctx.fillStyle = 'rgba(8,12,28,0.86)'; ctx.fill();
    ctx.lineWidth = active ? 1.8 : 1;
    ctx.strokeStyle = active ? 'rgba(143,184,255,0.95)' : 'rgba(255,255,255,0.2)';
    ctx.stroke();

    // Biểu tượng động cơ và ngọn lửa.
    const ix = 27, iy = 22;
    ctx.fillStyle = '#aab3c5';
    poly([[ix - 6, iy - 12], [ix + 6, iy - 12], [ix + 6, iy - 3], [ix + 11, iy + 5], [ix - 11, iy + 5], [ix - 6, iy - 3]]);
    ctx.fill();
    const flameLen = 7 + 5 * info.actual;
    ctx.fillStyle = '#ff9f43';
    poly([[ix - 7, iy + 6], [ix + 7, iy + 6], [ix, iy + 6 + flameLen]]); ctx.fill();
    ctx.fillStyle = '#ffe066';
    poly([[ix - 3.5, iy + 6], [ix + 3.5, iy + 6], [ix, iy + 6 + flameLen * 0.6]]); ctx.fill();

    text('CẦN GA', 47, 15, 'left', '#8fb8ff', 12, true);
    const hint = !playable() ? (game.state === 'paused' ? 'Đang tạm dừng' : 'Không điều khiển') :
      'Kéo hoặc bấm để đặt ga';
    text(hint, 47, 32, 'left', active ? '#7ed957' : '#aab3c5', 11, false);

    const leftLabel = cx - 48, rightLabel = cx + 48;
    text('%', leftLabel, top - 16, 'right', '#aab3c5', 11, true);
    text('m/s²', rightLabel, top - 16, 'left', '#8fb8ff', 11, true);

    // Vỏ và rãnh cần gạt.
    rr(cx - 20, top - 10, 40, bottom - top + 20, 8);
    ctx.fillStyle = '#1b2540'; ctx.fill();
    ctx.strokeStyle = '#52617f'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#8492ad';
    for (const sy of [top - 5, bottom + 5]) {
      circle(cx - 14, sy, 1.8);
      circle(cx + 14, sy, 1.8);
    }
    rr(cx - 6, top - 3, 12, bottom - top + 6, 6);
    ctx.fillStyle = '#03050b'; ctx.fill();
    ctx.strokeStyle = '#303c58'; ctx.stroke();

    // Thanh lực đẩy thực tế.
    const ya = yOf(info.actual);
    if (info.actual > 0) {
      ctx.save();
      ctx.shadowColor = '#ff9f43';
      ctx.shadowBlur = 10;
      rr(cx - 3.5, ya, 7, Math.max(1, bottom - ya), 3);
      ctx.fillStyle = '#ffb347'; ctx.fill();
      ctx.restore();
    }

    const hy = yOf(hoverShown);
    const showHoverMark = hoverShown !== null;

    // Thang phần trăm bên trái: nhãn và vạch đều đặt theo p = căn bậc hai(T).
    const len = bottom - top;
    const labels = percentLabels(len);
    const labelSet = new Set(labels);
    const markSet = new Set(labels);
    const majorCandidates = [0, 1, 2, 5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const drawn = labels.slice();
    for (const v of majorCandidates) {
      if (markSet.has(v)) continue;
      if (drawn.every((c) => Math.abs(yOf(c / 100) - yOf(v / 100)) >= 4)) {
        markSet.add(v); drawn.push(v);
      }
    }
    const minor = [];
    for (const v of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.5,
      3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 19,
      22, 25, 28, 32, 35, 38, 45, 55, 65, 75, 85, 95]) {
      if (drawn.every((c) => Math.abs(yOf(c / 100) - yOf(v / 100)) >= 6)) {
        minor.push(v); drawn.push(v);
      }
    }
    for (const v of minor.concat([...markSet])) {
      const major = markSet.has(v);
      const y = yOf(v / 100);
      ctx.strokeStyle = major ? '#c5cede' : '#73809a';
      ctx.lineWidth = major ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(cx - 20, y); ctx.lineTo(cx - 20 - (major ? 11 : 6), y);
      ctx.stroke();
      if (labelSet.has(v)) {
        text(RS.fmtNum(v), leftLabel, y, 'right', v / 100 <= info.command + 1e-9 ? '#e6e9f0' : '#aab3c5', 11);
      }
    }
    info.percentLabels = labels.map((v) => ({ value: v, y: yOf(v / 100) }));

    // Thang gia tốc bên phải: các giá trị tròn đặt đúng vị trí tương ứng.
    const accelLabels = [];
    if (shownMax > 0) {
      for (const [v, alpha] of ticks) {
        const f = v / shownMax;
        if (f < -1e-9 || f > 1 + 1e-9) continue;
        const y = yOf(f);
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.strokeStyle = '#8fb8ff'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(cx + 20, y); ctx.lineTo(cx + 31, y); ctx.stroke();
        const label = RS.fmtNum(v);
        text(label, rightLabel, y, 'left', '#b9d2ff', 11);
        ctx.globalAlpha = 1;
        accelLabels.push({ value: v, fraction: f, y, label });
      }
    }
    info.accelLabels = accelLabels;

    // Vạch cân bằng trọng lực.
    if (showHoverMark) {
      const color = info.insufficient ? '#ff5c64' : '#7ed957';
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(cx - 36, hy); ctx.lineTo(cx + 36, hy); ctx.stroke();
      ctx.setLineDash([]);
      poly([[cx - 36, hy - 5], [cx - 27, hy], [cx - 36, hy + 5]]); ctx.fill();
      poly([[cx + 36, hy - 5], [cx + 27, hy], [cx + 36, hy + 5]]); ctx.fill();
      ctx.restore();
    }

    // Tay cầm.
    const yc = yOf(info.command);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    rr(cx - 34, yc - 12, 68, 24, 6);
    ctx.fillStyle = dragging ? '#e9eef8' : '#c3cbd9'; ctx.fill();
    ctx.restore();
    rr(cx - 34, yc - 12, 68, 24, 6);
    ctx.strokeStyle = active ? '#ffffff' : '#7e8aa1'; ctx.lineWidth = 1.2; ctx.stroke();
    rr(cx - 34, yc - 12, 12, 24, 4);
    ctx.fillStyle = '#65728c'; ctx.fill();
    rr(cx + 22, yc - 12, 12, 24, 4);
    ctx.fillStyle = '#65728c'; ctx.fill();
    ctx.strokeStyle = '#56627a'; ctx.lineWidth = 1;
    for (const dy of [-7, 7]) {
      ctx.beginPath(); ctx.moveTo(cx - 17, yc + dy); ctx.lineTo(cx + 17, yc + dy); ctx.stroke();
    }
    ctx.fillStyle = '#26324e';
    ctx.fillRect(cx - 22, yc - 1.2, 44, 2.4);
    ctx.fillStyle = '#dfe5f0';
    circle(cx - 28, yc, 2.2); circle(cx + 28, yc, 2.2);

    // Chỉ dấu lực đẩy thực tế vẽ sau tay cầm để vẫn thấy khi trùng vị trí.
    ctx.save();
    ctx.shadowColor = '#ff9f43'; ctx.shadowBlur = info.actual > 0 ? 7 : 0;
    ctx.fillStyle = '#ffb347';
    poly([[cx + 36, ya], [cx + 43, ya - 5], [cx + 43, ya + 5]]); ctx.fill();
    poly([[cx - 36, ya], [cx - 43, ya - 5], [cx - 43, ya + 5]]); ctx.fill();
    ctx.restore();

    // Đánh dấu lại vạch cân bằng hai bên tay cầm để không bị che hoàn toàn.
    if (showHoverMark) {
      ctx.fillStyle = info.insufficient ? '#ff5c64' : '#7ed957';
      rr(cx - 43, hy - 2, 7, 4, 1); ctx.fill();
      rr(cx + 36, hy - 2, 7, 4, 1); ctx.fill();
    }

    // Giá trị hiện tại và mức ga cân bằng.
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(10, H - 49); ctx.lineTo(W - 10, H - 49); ctx.stroke();
    const bad = info.insufficient;
    rr(8, H - 44, W - 16, 18, 4);
    ctx.fillStyle = bad ? 'rgba(110,24,34,0.97)' : 'rgba(20,62,35,0.97)'; ctx.fill();
    const hoverLabel = bad ? 'Không đủ lực' :
      'Cân bằng 1g · ' + RS.fmtNum(info.gravity) + ' m/s² · ' + RS.fmtPct(info.hover * 100);
    ctx.font = 'bold 10px "Segoe UI", Roboto, Arial, sans-serif';
    text(hoverLabel, W / 2, H - 35, 'center', bad ? '#ffe0e1' : '#d7ffc8', W < 205 ? 9 : 10, true);
    text('Lệnh ' + RS.fmtPct(info.command * 100), W * 0.27, H - 13, 'center', '#e6e9f0', 11, true);
    text('Thực tế ' + RS.fmtPct(info.actual * 100), W * 0.72, H - 13, 'center', '#ffb347', 11, true);
  }

  function toClient(v) {
    const r = canvas.getBoundingClientRect();
    return { x: r.left + cxOf(), y: r.top + yOf(v) };
  }

  RS.ThrottleLever = {
    init, update, calculate, toClient,
    mapOffset(game) {
      if (!root) return 0;
      const vw = window.innerWidth;
      const w = Math.round(vw < 900 ? 168 : clamp(vw * 0.145, 176, 224));
      return w + 8;
    },
    get info() { return info; },
    get dragging() { return dragging; },
  };
})();
