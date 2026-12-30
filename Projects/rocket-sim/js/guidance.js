// rocket-sim – chỉ dẫn tới mục tiêu của nhiệm vụ.
(function () {
  'use strict';
  const RS = window.RS;
  const COLOR = '#ff4fd8';
  const SECONDARY = '#7ed957';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function body(game, id) { return RS.Planets.byId(game.bodies, id); }

  function surfaceTarget(game, id, theta, name, kind, extra) {
    const b = body(game, id);
    const alt = (extra && extra.alt) || 0;
    const r = RS.Terrain.surfaceRadius(b, theta) + alt;
    return Object.assign({
      name, kind, body: b,
      x: b.x + Math.cos(theta) * r, y: b.y + Math.sin(theta) * r,
      vx: b.vx, vy: b.vy, moving: false,
    }, extra || {});
  }

  function padTarget(game, pad) {
    return surfaceTarget(game, pad.body, pad.theta, pad.label || 'Bãi đáp', 'pad', { pad });
  }

  function orbitTarget(game, id, altitude, name, terrainRelative) {
    const b = body(game, id), rk = game.rocket;
    const th = Math.atan2(rk.y - b.y, rk.x - b.x);
    const r = (terrainRelative ? RS.Terrain.surfaceRadius(b, th) : b.radius) + altitude;
    return { name, kind: 'orbit', body: b, altitude, moving: false,
      x: b.x + Math.cos(th) * r, y: b.y + Math.sin(th) * r, vx: b.vx, vy: b.vy };
  }

  // Chọn một vùng phẳng, an toàn làm điểm gợi ý; nhiệm vụ vẫn cho phép hạ cánh ở nơi khác.
  function suggestedSite(game, m, id) {
    m.suggestedSites = m.suggestedSites || {};
    const b = body(game, id), rk = game.rocket;
    if (id === 'earth' && b.terrain.pads.length) return padTarget(game, b.terrain.pads[0]);
    let site = m.suggestedSites[id];
    const near = RS.Planets.dominant(game.bodies, rk.x, rk.y) === b;
    if (!site || (!site.locked && near)) {
      let th0 = Math.atan2(rk.y - b.y, rk.x - b.x);
      // Nếu đang bay ngang, gợi ý một điểm phía trước theo chiều chuyển động.
      if (near && !rk.landed) {
        const vx = rk.vx - b.vx, vy = rk.vy - b.vy;
        const vt = -Math.sin(th0) * vx + Math.cos(th0) * vy;
        const orbitV = Math.sqrt(b.mu / Math.max(b.radius, Math.hypot(rk.x - b.x, rk.y - b.y)));
        if (Math.abs(vt) > orbitV * 0.4) th0 += Math.sign(vt) * 2000 / b.radius;
      }
      let best = null;
      const step = 40 / b.radius;
      for (let k = 0; k < 2000 && best === null; k++) {
        for (const dir of (k === 0 ? [1] : [1, -1])) {
          const th = th0 + dir * k * step;
          let ok = true;
          for (let j = -2; j <= 2; j++) {
            const a = th + j * 15 / b.radius;
            if (RS.Terrain.isSea(b, a) || Math.abs(RS.Terrain.slope(b, a)) > 8 * Math.PI / 180) { ok = false; break; }
          }
          if (ok) { best = th; break; }
        }
      }
      if (best === null) best = th0;
      site = m.suggestedSites[id] = { theta: best, locked: near };
    }
    return surfaceTarget(game, id, site.theta, 'Vùng đáp gợi ý', 'site', { suggested: true });
  }

  function destination(game, m, id, mode) {
    const b = body(game, id), rk = game.rocket;
    const near = RS.Planets.dominant(game.bodies, rk.x, rk.y) === b;
    if (near) {
      if (mode === 'orbit') return orbitTarget(game, id, 10000, 'Quỹ đạo ' + b.name + ' 10 km');
      return suggestedSite(game, m, id);
    }
    return { name: b.name, kind: 'body', body: b, x: b.x, y: b.y, vx: b.vx, vy: b.vy, moving: true };
  }

  function targets(game) {
    const m = game.mission;
    if (!m || game.state === 'menu') return [];
    const out = [];
    const pad = m.pad || m.padB;
    if (pad) out.push(padTarget(game, pad));

    if (m.incoming && m.incoming.alive) {
      const inc = m.incoming, b = body(game, inc.body);
      out.push({ name: inc.label || 'Vật thể lạ', kind: 'incoming', body: b,
        x: inc.x, y: inc.y, vx: inc.vx, vy: inc.vy, moving: true });
    }
    for (const t of m.targets || []) {
      if (!t.alive) continue;
      const b = body(game, t.body);
      const p = surfaceTarget(game, t.body, t.theta, t.label || 'Mục tiêu', t.kind, { alt: t.alt || 0 });
      if (t.speed) {
        const w = (t.dir || 1) * t.speed / (b.radius + (t.alt || 0));
        const r = RS.Terrain.surfaceRadius(b, t.theta) + (t.alt || 0);
        const dth = 0.5 / b.radius;
        const dr = (RS.Terrain.surfaceRadius(b, t.theta + dth) - RS.Terrain.surfaceRadius(b, t.theta - dth)) / (2 * dth);
        const c = Math.cos(t.theta), s = Math.sin(t.theta);
        p.vx += (-s * r + c * dr) * w;
        p.vy += (c * r + s * dr) * w;
        p.moving = true;
      }
      out.push(p);
    }
    if (m.city) out.push(surfaceTarget(game, m.city.body, m.city.theta, 'Thành phố', 'city', { secondary: true, color: SECONDARY }));
    if (m.station) {
      const s = m.def.stationPos(game, m);
      out.push({ name: 'Trạm vũ trụ', kind: 'station', body: body(game, m.station.body),
        x: s.x, y: s.y, vx: s.vx, vy: s.vy, moving: true });
    }

    switch (m.id) {
      case 'alt10':
        out.push(orbitTarget(game, 'earth', 10000, 'Độ cao 10 km', true)); break;
      case 'orbit': {
        const e = body(game, 'earth');
        out.push(orbitTarget(game, 'earth', e.atmosphere.height + 8000, 'Quỹ đạo Trái Đất 20 km')); break;
      }
      case 'precise-orbit':
        out.push(orbitTarget(game, 'earth', 30000, 'Quỹ đạo 30 km')); break;
      case 'moon-orbit':
        out.push(destination(game, m, 'moon', 'orbit')); break;
      case 'moon-land':
        out.push(suggestedSite(game, m, 'moon')); break;
      case 'campaign': {
        const cur = RS.CONFIG.missions[m.campaign.index];
        if (!cur) break;
        if (cur.id === 'alt10') out.push(orbitTarget(game, 'earth', 10000, 'Độ cao 10 km', true));
        else if (cur.id === 'orbit') out.push(orbitTarget(game, 'earth', 20000, 'Quỹ đạo Trái Đất 20 km'));
        else if (cur.id === 'moon') out.push(destination(game, m, 'moon', 'land'));
        else if (cur.id === 'mars') out.push(destination(game, m, 'mars', 'land'));
        else if (cur.id === 'return') out.push(destination(game, m, 'earth', 'land'));
        break;
      }
    }
    for (const t of out) {
      t.color = t.color || COLOR;
      Object.assign(t, nav(game, t));
    }
    return out;
  }

  function segmentHitsCircle(ax, ay, bx, by, cx, cy, radius) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return false;
    const u = clamp(((cx - ax) * dx + (cy - ay) * dy) / l2, 0, 1);
    return Math.hypot(ax + dx * u - cx, ay + dy * u - cy) < radius;
  }

  function nav(game, t) {
    const rk = game.rocket;
    const dx = t.x - rk.x, dy = t.y - rk.y;
    const d = Math.hypot(dx, dy);
    const dom = rk.landed && rk.landedBody ? rk.landedBody : RS.Planets.dominant(game.bodies, rk.x, rk.y);
    const ref = (t.body === dom || Math.hypot(rk.x - t.body.x, rk.y - t.body.y) < t.body.radius * 2) ? t.body : dom;

    const craftAng = Math.atan2(rk.y - ref.y, rk.x - ref.x);
    const targetAng = ref === t.body && t.kind === 'body'
      ? Math.atan2(t.y - rk.y, t.x - rk.x)
      : Math.atan2(t.y - ref.y, t.x - ref.x);
    const delta = RS.Terrain.angleDiff(targetAng, craftAng);

    // Chiều tăng góc quanh thiên thể là bên trái của người đứng trên mặt đất.
    // Khoảng cách theo cung quanh thiên thể tham chiếu, lấy đường ngắn nhất.
    // Với bệ hạ cánh dùng bán kính danh nghĩa như điều kiện xác định chạm bệ.
    const arcRadius = (t.kind === 'pad' || t.kind === 'site') ? ref.radius :
      Math.max(ref.radius, Math.hypot(rk.x - ref.x, rk.y - ref.y));
    let horizontal = -delta * arcRadius;
    // Khi mục tiêu là tâm một thiên thể và tàu đang ở gần nó, dùng phương tiếp tuyến.
    if (t.kind === 'body' && ref === t.body) horizontal = dx * Math.sin(craftAng) - dy * Math.cos(craftAng);
    // Thiên thể khác nằm phía trên đường chân trời: lấy độ lệch ngang thực tế.
    if (ref !== t.body) {
      const radial = dx * Math.cos(craftAng) + dy * Math.sin(craftAng);
      if (radial >= 0) horizontal = dx * Math.sin(craftAng) - dy * Math.cos(craftAng);
    }

    let craftAlt, targetAlt;
    if (t.kind === 'body') {
      // Chênh lệch theo phương bán kính tại vị trí tàu khi hướng tới thiên thể khác.
      const h = Math.hypot(rk.x - ref.x, rk.y - ref.y) || 1;
      targetAlt = (dx * (rk.x - ref.x) + dy * (rk.y - ref.y)) / h;
      craftAlt = 0;
    } else if (ref === t.body) {
      targetAlt = Math.hypot(t.x - t.body.x, t.y - t.body.y) - t.body.radius;
      craftAlt = Math.hypot(rk.x - ref.x, rk.y - ref.y) - ref.radius;
      if (t.kind === 'pad' || t.kind === 'site') craftAlt -= RS.Rocket.extent(rk, ref);
    } else {
      const h = Math.hypot(rk.x - ref.x, rk.y - ref.y) || 1;
      targetAlt = (dx * (rk.x - ref.x) + dy * (rk.y - ref.y)) / h;
      craftAlt = 0;
    }
    const relSpeed = Math.hypot(t.vx - rk.vx, t.vy - rk.vy);
    const closing = d > 1e-6 ? -((t.vx - rk.vx) * dx + (t.vy - rk.vy) * dy) / d : 0;
    let overPad = false, padDistance = null;
    if (t.pad) {
      const b = t.body;
      const a = Math.atan2(rk.y - b.y, rk.x - b.x);
      padDistance = Math.abs(RS.Terrain.angleDiff(t.pad.theta, a)) * b.radius;
      overPad = padDistance <= t.pad.half + 6;
    }
    let occluded = false;
    for (const b of game.bodies) {
      if (t.kind === 'body' && b === t.body) continue;
      if (segmentHitsCircle(rk.x, rk.y, t.x, t.y, b.x, b.y, b.radius + Math.min(0, b.terrain.minH))) {
        occluded = true; break;
      }
    }
    return {
      distance: d, horizontal, altitudeDiff: targetAlt - craftAlt,
      relSpeed, closing, overPad, padDistance, occluded, refBody: ref,
    };
  }

  function horizontalText(t) {
    const a = Math.abs(t.horizontal);
    if (Number.isFinite(a) && a < 1) return '0 m';
    return RS.fmtDist(a) + (t.horizontal < 0 ? ' ← bên trái' : ' → bên phải');
  }
  function signedDist(v) {
    if (Math.abs(v) < 0.5) return '0 m';
    return RS.fmtSignedDist(v);
  }

  function landingImpact(game, t) {
    const rk = game.rocket, p = game.prediction;
    if (!t || !(t.kind === 'pad' || t.kind === 'site') || rk.landed || rk.crashed || !p || !p.impact) return null;
    if (game.mission && game.mission.status !== 'active') return null;
    const b = body(game, p.impact.bodyId);
    if (!b) return null;
    const pt = RS.Terrain.surfacePoint(b, p.impact.angle);
    const offset = b === t.body
      ? -RS.Terrain.angleDiff(p.impact.angle, Math.atan2(t.y - b.y, t.x - b.x)) * b.radius
      : null;
    return { body: b, x: pt.x, y: pt.y, offset, time: Math.max(0, p.impact.t - (game.simTime - p.t0)) };
  }

  function hudHTML(game) {
    const list = targets(game);
    if (!list.length) return '';
    const t = list[0];
    const rows = [];
    if (t.pad) {
      rows.push(['Tới tâm bệ', horizontalText(t)]);
      rows.push(['Vị trí so với bệ', t.overPad ? '✔ Đang trên bệ' : 'Chưa ở trên bệ']);
      rows.push(['Đường thẳng tới mục tiêu', RS.fmtDist(t.distance)]);
    } else {
      rows.push(['Khoảng cách', RS.fmtDist(t.distance)]);
      rows.push(['Theo phương ngang', horizontalText(t)]);
    }
    rows.push(['Độ cao mục tiêu − tàu', signedDist(t.altitudeDiff)]);
    const cl = t.closing;
    rows.push(['Tốc độ tiếp cận', !Number.isFinite(cl) ? '—' : Math.abs(cl) < 0.05 ? RS.fmtSpeed(0) :
      (cl > 0 ? '' : '−') + RS.fmtSpeed(Math.abs(cl)) + (cl > 0 ? ' (lại gần)' : ' (xa ra)')]);
    if (t.moving) rows.push(['Vận tốc tương đối', RS.fmtSpeed(t.relSpeed)]);
    if (t.occluded) rows.push(['Đường bay thẳng', 'Bị hành tinh che – bay vòng']);
    const imp = landingImpact(game, t);
    if (imp && imp.offset !== null) {
      const a = Math.abs(imp.offset);
      const on = t.pad && a <= t.pad.half + 6;
      rows.push(['Điểm chạm đất dự đoán', on ? '✔ Trên bệ' :
        RS.fmtDist(a) + (imp.offset < 0 ? ' ← trái bệ' : ' → phải bệ')]);
    }
    for (const s of list.slice(1)) {
      rows.push([s.name, RS.fmtDist(s.distance) + (s.horizontal < 0 ? ' ←' : ' →')]);
    }
    return '<div class="title">MỤC TIÊU: ' + t.name + '</div>' +
      rows.map((r) => '<div class="row"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>').join('');
  }

  // ---------- bố trí nhãn ----------
  function rect(x, y, w, h) { return { x, y, w, h }; }
  function overlap(a, b, pad) {
    pad = pad || 0;
    return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x &&
      a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
  }
  function inside(r, x, y) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

  // xếp bản đồ ngay dưới các bảng nhiệm vụ và mục tiêu.
  function mapLayout(game, w, h, list) {
    const gap = 7;
    const column = document.getElementById('right-panels');
    const c = column ? column.getBoundingClientRect() : null;
    const offset = RS.ThrottleLever ? RS.ThrottleLever.mapOffset(game) : 0;
    const width = c && c.width > 0 ? c.width : 170;
    const x = c && c.width > 0 ? c.left : w - width - 12 - offset;
    const y = c && c.height > 0 ? c.bottom + gap : 8;
    const hasLocal = w >= 800 && h >= 500 && (list || targets(game)).length > 0;
    const count = hasLocal ? 2 : 1;
    const preferred = h >= 1000 ? 190 : h >= 850 ? 165 : 150;
    const available = h - 8 - y - gap * (count - 1);
    const mh = Math.max(40, Math.min(preferred, Math.floor(available / count)));
    const local = hasLocal ? rect(x, y, width, mh) : null;
    const main = rect(x, hasLocal ? y + mh + gap : y, width, mh);
    return { local, main };
  }

  function localMapRect(game, w, h) { return mapLayout(game, w, h).local; }

  function obstacles(game, w, h, showRulers) {
    const out = [];
    for (const id of ['hud', 'missions', 'h-target', 'help', 'h-warnings', 'toast', 'landed', 'throttle-lever']) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push(rect(r.left - 3, r.top - 3, r.width + 6, r.height + 6));
    }
    const maps = mapLayout(game, w, h);
    out.push(maps.main);
    if (maps.local) out.push(maps.local);
    if (showRulers && RS.Render && RS.Render.rulerRects) {
      for (const r of RS.Render.rulerRects) out.push(r);
    }
    return out;
  }

  function edgePoint(cx, cy, ux, uy, w, h, margin) {
    let t = Infinity;
    if (ux > 1e-9) t = Math.min(t, (w - margin - cx) / ux);
    else if (ux < -1e-9) t = Math.min(t, (margin - cx) / ux);
    if (uy > 1e-9) t = Math.min(t, (h - margin - cy) / uy);
    else if (uy < -1e-9) t = Math.min(t, (margin - cy) / uy);
    if (!Number.isFinite(t)) t = 0;
    return { x: clamp(cx + ux * t, margin, w - margin), y: clamp(cy + uy * t, margin, h - margin) };
  }

  function labelSize(ctx, lines) {
    let width = 0;
    for (const l of lines) width = Math.max(width, ctx.measureText(l).width);
    return { w: Math.ceil(width + 12), h: lines.length * 15 + 6 };
  }

  function drawLabel(ctx, r, lines, color) {
    ctx.fillStyle = 'rgba(8,10,28,0.84)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(r.x, r.y, r.w, r.h, 4);
    else ctx.rect(r.x, r.y, r.w, r.h);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, r.x + r.w / 2, r.y + 3 + 7.5 + i * 15));
  }

  function drawArrow(ctx, x, y, ang, color, size) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(5,6,15,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, -size * 0.72);
    ctx.lineTo(-size * 0.3, 0); ctx.lineTo(-size * 0.7, size * 0.72);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // Tính vị trí các chỉ dẫn, ưu tiên mục tiêu nhiệm vụ trước mũi tên thiên thể.
  function layout(ctx, game, cam, w, h, showRulers) {
    const list = targets(game);
    const blocked = obstacles(game, w, h, showRulers);
    const occupied = [];
    const items = [];
    const valid = (r) => r.x >= 2 && r.y >= 2 && r.x + r.w <= w - 2 && r.y + r.h <= h - 2 &&
      !blocked.some((b) => overlap(r, b)) && !occupied.some((b) => overlap(r, b, 3));
    ctx.save();
    ctx.font = 'bold 12px "Segoe UI", Roboto, Arial, sans-serif';

    const rk = game.rocket;
    const ox = w / 2 + (rk.x - cam.x) * cam.zoom;
    const oy = h / 2 - (rk.y - cam.y) * cam.zoom;
    const cx = ox >= 0 && ox <= w ? ox : w / 2;
    const cy = oy >= 0 && oy <= h ? oy : h / 2;

    for (const t of list) {
      const X = w / 2 + (t.x - cam.x) * cam.zoom;
      const Y = h / 2 - (t.y - cam.y) * cam.zoom;
      const hidden = blocked.some((b) => inside(b, X, Y));
      const visible = X >= 4 && X <= w - 4 && Y >= 4 && Y <= h - 4 && !hidden;
      const lines = [t.name + ' · ' + RS.fmtDist(t.distance)];
      if (t.moving) lines.push('Tương đối ' + RS.fmtSpeed(t.relSpeed));
      if (t.occluded) lines.push('Bên kia hành tinh');
      const dsx = X - cx, dsy = Y - cy;
      const dl = Math.hypot(dsx, dsy);
      const ux = dl > 1e-6 ? dsx / dl : 0, uy = dl > 1e-6 ? dsy / dl : -1;

      if (visible) {
        let radius = 23;
        if (t.pad) radius = clamp(t.pad.half * cam.zoom + 6, 23, 100);
        if (t.kind === 'body') radius = clamp(t.body.radius * cam.zoom + 8, 23, Math.max(w, h));
        if (t.kind === 'station') radius = Math.max(23, 30 * cam.zoom);
        if (t.kind === 'ship') radius = Math.max(23, Math.min(90, 46 * cam.zoom));
        if (t.kind === 'bunker') radius = Math.max(23, Math.min(90, 30 * cam.zoom));
        const sz = labelSize(ctx, lines);
        const vertical = Math.min(radius, 110);
        const candidates = [
          [X - sz.w / 2, Y - vertical - sz.h - 6],
          [X - sz.w / 2, Y + vertical + 6],
          [X + radius + 8, Y - sz.h / 2],
          [X - radius - sz.w - 8, Y - sz.h / 2],
        ];
        for (let k = 1; k <= 8; k++) {
          candidates.push([X - sz.w / 2, Y - vertical - sz.h - 6 - k * (sz.h + 4)]);
          candidates.push([X - sz.w / 2, Y + vertical + 6 + k * (sz.h + 4)]);
          candidates.push([X + radius + 8 + k * 30, Y - sz.h / 2 - k * 12]);
          candidates.push([X - radius - sz.w - 8 - k * 30, Y - sz.h / 2 - k * 12]);
        }
        let chosen = null;
        for (const c of candidates) {
          const r = rect(clamp(c[0], 3, Math.max(3, w - sz.w - 3)), clamp(c[1], 3, Math.max(3, h - sz.h - 3)), sz.w, sz.h);
          if (valid(r)) { chosen = r; break; }
        }
        if (!chosen) chosen = findFree(X, Y, sz, w, h, valid, candidates[0]);
        occupied.push(chosen);
        if (radius < 110) occupied.push(rect(X - radius, Y - radius, radius * 2, radius * 2));
        items.push({ t, visible: true, X, Y, radius, lines, label: chosen, ux, uy });
        continue;
      }

      // Mục tiêu nằm trên màn hình nhưng bị HUD che: đặt chỉ dẫn ngay cạnh HUD.
      const onCanvas = X >= 0 && X <= w && Y >= 0 && Y <= h;
      const sz = labelSize(ctx, lines);
      const candidates = [];
      if (onCanvas) {
        for (const b of blocked) {
          if (!inside(b, X, Y)) continue;
          candidates.push([b.x + b.w + 18, Y], [b.x - 18, Y], [X, b.y + b.h + 18], [X, b.y - 18]);
        }
      } else {
        // Kéo vị trí vào trong từ mép theo hướng tới mục tiêu để tránh thước và HUD.
        for (let inset = 22; inset <= 420; inset += 8) {
          const e = edgePoint(cx, cy, ux, uy, w, h, 20);
          const len = Math.hypot(e.x - cx, e.y - cy);
          const back = inset - 20;
          if (back < len) candidates.push([e.x - ux * back, e.y - uy * back]);
        }
        // Dịch dọc theo mép nếu đường thẳng vẫn vướng.
        const e = edgePoint(cx, cy, ux, uy, w, h, 30);
        for (let k = 1; k <= 20; k++) {
          for (const sign of [-1, 1]) {
            for (const inset of [0, 40, 90, 150, 230]) {
              candidates.push([e.x - uy * k * 22 * sign - ux * inset, e.y + ux * k * 22 * sign - uy * inset]);
            }
          }
        }
      }

      let chosen = null;
      for (const c of candidates) {
        const ax = c[0], ay = c[1];
        if (ax < 16 || ax > w - 16 || ay < 16 || ay > h - 16) continue;
        const ar = rect(ax - 14, ay - 14, 28, 28);
        if (!valid(ar)) continue;
        let au = ux, av = uy;
        if (onCanvas || Math.hypot(ax - (candidates[0] || c)[0], ay - (candidates[0] || c)[1]) > 60) {
          const vx = X - ax, vy = Y - ay, vl = Math.hypot(vx, vy) || 1;
          au = vx / vl; av = vy / vl;
        }
        // Đặt nhãn ở phía trong màn hình, sau mũi tên.
        const labelCandidates = [];
        const dirs = [[-au, -av], [0, 1], [0, -1], [-1, 0], [1, 0]];
        for (const d of dirs) {
          const support = Math.abs(d[0]) * sz.w / 2 + Math.abs(d[1]) * sz.h / 2;
          const lx = ax + d[0] * (support + 18), ly = ay + d[1] * (support + 18);
          labelCandidates.push(rect(lx - sz.w / 2, ly - sz.h / 2, sz.w, sz.h));
        }
        for (const l of labelCandidates) {
          if (valid(l) && !overlap(l, ar)) { chosen = { ax, ay, au, av, label: l, ar }; break; }
        }
        if (chosen) break;
      }
      if (!chosen) {
        const e = edgePoint(cx, cy, ux, uy, w, h, 30);
        const l = findFree(e.x, e.y, sz, w, h, valid, [e.x - sz.w / 2, e.y - sz.h / 2]);
        chosen = { ax: e.x, ay: e.y, au: ux, av: uy, label: l, ar: rect(e.x - 14, e.y - 14, 28, 28) };
      }
      occupied.push(chosen.ar, chosen.label);
      items.push({ t, visible: false, X, Y, ax: chosen.ax, ay: chosen.ay,
        ux: chosen.au, uy: chosen.av, lines, label: chosen.label });
    }

    // Mũi tên thiên thể: tránh các chỉ dẫn mục tiêu.
    const bodyArrows = [];
    const targetBodyIds = new Set(list.filter((t) => t.kind === 'body').map((t) => t.body.id));
    ctx.font = '11px sans-serif';
    for (const b of game.bodies) {
      const sx = w / 2 + (b.x - cam.x) * cam.zoom;
      const sy = h / 2 - (b.y - cam.y) * cam.zoom;
      const r = b.radius * cam.zoom;
      if (sx + r >= 0 && sx - r <= w && sy + r >= 0 && sy - r <= h) continue;
      // Thiên thể đang là mục tiêu đã có chỉ dẫn riêng.
      if (targetBodyIds.has(b.id)) continue;
      const ang = Math.atan2(sy - h / 2, sx - w / 2);
      const ux = Math.cos(ang), uy = Math.sin(ang);
      const text = b.name + ' ' + RS.fmtDist(Math.hypot(b.x - cam.x, b.y - cam.y) - b.radius);
      const tw = ctx.measureText(text).width + 8;
      const e = edgePoint(w / 2, h / 2, ux, uy, w, h, 28);
      let chosen = null, fallback = null;
      for (let k = 0; k < 45 && !chosen; k++) {
        const step = Math.ceil(k / 2), sign = k % 2 ? 1 : -1;
        for (const inset of [0, 35, 75]) {
          const ax = e.x - uy * step * 24 * sign - ux * inset;
          const ay = e.y + ux * step * 24 * sign - uy * inset;
          // Chọn vị trí nhãn sát mũi tên, tránh để nhãn chồng lên mũi tên.
          const placements = [];
          for (const d of [[-ux, -uy], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const support = Math.abs(d[0]) * tw / 2 + Math.abs(d[1]) * 9;
            placements.push([ax + d[0] * (support + 10), ay + d[1] * (support + 10)]);
          }
          let [lx, ly] = placements[0];
          for (const pl of placements) {
            const rr = rect(pl[0] - tw / 2, pl[1] - 9, tw, 18);
            const arrow = rect(ax - 12, ay - 12, 24, 24);
            if (valid(rr) && !overlap(rr, arrow)) { [lx, ly] = pl; break; }
          }
          const ar = rect(ax - 12, ay - 12, 24, 24);
          const lr = rect(lx - tw / 2, ly - 9, tw, 18);
          if (k === 0 && inset === 0) fallback = { b, ax, ay, ang, text, lr };
          if (ax < 12 || ax > w - 12 || ay < 12 || ay > h - 12) continue;
          if (valid(ar) && valid(lr)) { chosen = { b, ax, ay, ang, text, lr }; break; }
        }
      }
      chosen = chosen || fallback;
      if (chosen) {
        occupied.push(rect(chosen.ax - 12, chosen.ay - 12, 24, 24), chosen.lr);
        bodyArrows.push(chosen);
      }
    }
    ctx.restore();
    return { items, bodyArrows, blocked, occupied };
  }

  function findFree(x, y, sz, w, h, valid, fallback) {
    for (let ring = 1; ring < 24; ring++) {
      const n = ring * 8;
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2;
        const r = rect(x + Math.cos(a) * ring * 28 - sz.w / 2, y + Math.sin(a) * ring * 28 - sz.h / 2, sz.w, sz.h);
        if (valid(r)) return r;
      }
    }
    return rect(clamp(fallback[0], 2, Math.max(2, w - sz.w - 2)), clamp(fallback[1], 2, Math.max(2, h - sz.h - 2)), sz.w, sz.h);
  }

  function drawBodyArrows(ctx, L) {
    ctx.save();
    for (const a of L.bodyArrows) {
      ctx.save();
      ctx.translate(a.ax, a.ay);
      ctx.rotate(a.ang);
      ctx.fillStyle = a.b.color;
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(5,8,20,0.65)';
      ctx.fillRect(a.lr.x, a.lr.y, a.lr.w, a.lr.h);
      ctx.fillStyle = '#fff';
      ctx.fillText(a.text, a.lr.x + a.lr.w / 2, a.lr.y + a.lr.h / 2);
    }
    ctx.restore();
  }

  // Đường nối mờ và vòng quỹ đạo mục tiêu, vẽ dưới các nhãn.
  function drawPaths(ctx, game, cam, w, h) {
    if (game.state === 'menu' || game.rocket.crashed) return;
    const list = targets(game), rk = game.rocket, z = cam.zoom;
    ctx.save();
    for (const t of list) {
      if (t.kind === 'orbit') {
        const b = t.body;
        let r = Math.hypot(t.x - b.x, t.y - b.y);
        if (game.mission.id !== 'alt10' && !(game.mission.id === 'campaign' && game.mission.campaign.index === 0)) {
          ctx.strokeStyle = 'rgba(255,79,216,0.30)';
        } else ctx.strokeStyle = 'rgba(255,79,216,0.18)';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 7]);
        ctx.beginPath();
        ctx.arc(w / 2 + (b.x - cam.x) * z, h / 2 - (b.y - cam.y) * z, r * z, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (!t.secondary && z < 0.15 && game.mission.status === 'active') {
        ctx.strokeStyle = 'rgba(255,79,216,0.35)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 8]);
        ctx.beginPath();
        ctx.moveTo(w / 2 + (rk.x - cam.x) * z, h / 2 - (rk.y - cam.y) * z);
        ctx.lineTo(w / 2 + (t.x - cam.x) * z, h / 2 - (t.y - cam.y) * z);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function draw(ctx, game, cam, w, h, L) {
    if (game.state === 'menu') return;
    ctx.save();
    ctx.font = 'bold 12px "Segoe UI", Roboto, Arial, sans-serif';
    const primary = L.items.length ? L.items[0].t : null;
    const imp = landingImpact(game, primary);
    if (imp) {
      const X = w / 2 + (imp.x - cam.x) * cam.zoom;
      const Y = h / 2 - (imp.y - cam.y) * cam.zoom;
      if (X > 0 && X < w && Y > 0 && Y < h) {
        const good = primary.pad && imp.offset !== null && Math.abs(imp.offset) <= primary.pad.half + 6;
        const color = good ? '#7ed957' : '#ffe066';
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(X, Y, 9, 0, Math.PI * 2);
        ctx.moveTo(X - 14, Y); ctx.lineTo(X + 14, Y); ctx.moveTo(X, Y - 14); ctx.lineTo(X, Y + 14); ctx.stroke();
        const text = 'Chạm đất dự đoán' + (imp.offset === null ? '' :
          good ? ' · trên bệ' : ' · ' + RS.fmtDist(Math.abs(imp.offset)) + (imp.offset < 0 ? ' ←' : ' →'));
        ctx.font = 'bold 11px "Segoe UI", Roboto, Arial, sans-serif';
        const sz = labelSize(ctx, [text]);
        const candidates = [[X + 14, Y + 12], [X - sz.w - 14, Y + 12], [X + 14, Y - sz.h - 12], [X - sz.w - 14, Y - sz.h - 12]];
        const valid = (r) => r.x >= 2 && r.y >= 2 && r.x + r.w <= w - 2 && r.y + r.h <= h - 2 &&
          !L.blocked.some((b) => overlap(r, b)) && !L.occupied.some((b) => overlap(r, b, 2));
        let l = null;
        for (const c of candidates) { const r = rect(c[0], c[1], sz.w, sz.h); if (valid(r)) { l = r; break; } }
        if (!l) l = findFree(X, Y, sz, w, h, valid, candidates[0]);
        drawLabel(ctx, l, [text], color);
        L.occupied.push(l);
      }
    }

    ctx.font = 'bold 12px "Segoe UI", Roboto, Arial, sans-serif';
    for (const it of L.items) {
      const t = it.t, c = t.color;
      if (it.visible) {
        const R = it.radius, k = Math.min(10, R * 0.45);
        ctx.strokeStyle = c; ctx.lineWidth = 2;
        if (R <= 110) {
          ctx.beginPath();
          for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
            ctx.moveTo(it.X + sx * (R - k), it.Y + sy * R);
            ctx.lineTo(it.X + sx * R, it.Y + sy * R);
            ctx.lineTo(it.X + sx * R, it.Y + sy * (R - k));
          }
          ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(it.X, it.Y, 12, 0, Math.PI * 2); ctx.stroke();
        }
      } else {
        drawArrow(ctx, it.ax, it.ay, Math.atan2(it.uy, it.ux), c, t.secondary ? 10 : 13);
      }
      drawLabel(ctx, it.label, it.lines, c);
    }
    ctx.restore();
  }

  function diamond(ctx, x, y, color, size) {
    ctx.fillStyle = 'rgba(8,10,28,0.9)';
    ctx.strokeStyle = color; ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y - size); ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size); ctx.lineTo(x - size, y); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }

  function drawMinimap(ctx, game, cx, cy, s, mx, my, size, maps) {
    const list = targets(game);
    if (!list.length) return;
    maps = maps || mapLayout(game, game._viewW || window.innerWidth, game._viewH || window.innerHeight, list);
    const mr = maps.main;
    ctx.save();
    ctx.beginPath(); ctx.rect(mr.x, mr.y + 17, mr.w, Math.max(0, mr.h - 17)); ctx.clip();
    for (const t of list) {
      const x = clamp(cx + t.x * s, mr.x + 5, mr.x + mr.w - 5);
      const y = clamp(cy - t.y * s, mr.y + 22, mr.y + mr.h - 5);
      diamond(ctx, x, y, t.color, t.secondary ? 3.5 : 4.5);
    }
    ctx.restore();

    // Bản đồ cục bộ giúp phân biệt tàu và mục tiêu gần nhau, vì bản đồ toàn hệ quá nhỏ.
    const lr = maps.local;
    if (!lr) return;
    const rk = game.rocket;
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    for (const t of list) {
      const x = t.x - rk.x, y = t.y - rk.y;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const span = Math.max(1000, maxX - minX, maxY - minY) * 1.35;
    const head = 16;
    const innerH = Math.max(1, lr.h - head);
    const scale = Math.min(lr.w / Math.max(1000, maxX - minX), innerH / Math.max(1000, maxY - minY)) / 1.35;
    const shownSpan = Math.min(lr.w, innerH) / scale;
    const ox = (minX + maxX) / 2, oy = (minY + maxY) / 2;
    const px = (x) => lr.x + lr.w / 2 + ((x - rk.x) - ox) * scale;
    const py = (y) => lr.y + head + innerH / 2 - ((y - rk.y) - oy) * scale;
    function frame() {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(lr.x + 0.5, lr.y + 0.5, lr.w - 1, lr.h - 1, 6);
      else ctx.rect(lr.x, lr.y, lr.w, lr.h);
    }
    ctx.save();
    frame();
    ctx.fillStyle = 'rgb(8,12,28)'; ctx.fill();
    ctx.clip();
    for (const b of game.bodies) {
      const bx = px(b.x), by = py(b.y);
      const br = Math.max(1.5, b.radius * scale);
      ctx.fillStyle = b.color;
      ctx.globalAlpha = 0.65;
      // Vẽ địa hình dưới dạng đa giác để khớp bề mặt khi xem gần.
      if (br > 150) {
        ctx.beginPath();
        const a0 = Math.atan2(rk.y - b.y, rk.x - b.x);
        for (let i = 0; i < 360; i++) {
          // Phân bố mẫu dày hơn quanh vị trí tàu.
          const u = (i / 359) * 2 - 1;
          const a = a0 + Math.sign(u) * Math.pow(Math.abs(u), 3) * Math.PI;
          const r = RS.Terrain.surfaceRadius(b, a);
          const x = bx + Math.cos(a) * r * scale, y = by - Math.sin(a) * r * scale;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (RS.TargetPath) RS.TargetPath.drawLocal(ctx, game, lr, px, py);
    const rx = px(rk.x), ry = py(rk.y);
    const t0 = list[0];
    ctx.strokeStyle = 'rgba(255,79,216,0.55)'; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(px(t0.x), py(t0.y)); ctx.stroke();
    ctx.setLineDash([]);
    const imp = landingImpact(game, t0);
    if (imp) {
      const x = px(imp.x), y = py(imp.y);
      ctx.strokeStyle = '#ffe066'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.stroke();
    }
    for (const t of list) diamond(ctx, px(t.x), py(t.y), t.color, t.secondary ? 4 : 5);
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.arc(rx, ry, 3, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = 'rgba(5,8,20,0.75)'; ctx.fillRect(lr.x, lr.y, lr.w, head);
    ctx.fillStyle = COLOR; ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('◆ Mục tiêu · ' + RS.fmtDist(shownSpan), lr.x + 6, lr.y + 8);
    frame();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,79,216,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }

  RS.Guidance = {
    COLOR, targets, hudHTML, layout, draw, drawPaths, drawBodyArrows, drawMinimap,
    overlap, localMapRect, mapLayout,
    lastLayout: null,
  };
})();
