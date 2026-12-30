// rocket-sim – mốc thời gian trên đường dự đoán, tính từ thời điểm hiện tại.
(function () {
  'use strict';
  const RS = window.RS;
  const INTERVALS = [
    1, 2, 5, 10, 15, 30,
    60, 120, 300, 600, 900, 1800,
    3600, 7200, 21600, 43200,
    86400, 172800, 432000, 864000,
  ];
  let previousInterval = 0;
  let previousRocket = null;
  let lastMarkers = [];

  function label(t) {
    if (t < 60) return t + 's';
    if (t < 3600) return (t / 60) + ' phút';
    if (t < 86400) return (t / 3600) + ' giờ';
    return (t / 86400) + ' ngày';
  }

  // Thời điểm và vị trí đường dự đoán chạm bề mặt, khớp với dấu X va chạm.
  function endpoint(pred, game) {
    const pts = pred.points, last = pts[pts.length - 1];
    if (!last.hit || !pred.impact || pts.length < 2) {
      return { t: last.t, x: last.x, y: last.y, distance: last.distance };
    }
    const body = game.bodies[pred.bodyIndex];
    const hb = RS.Planets.byId(game.bodies, pred.impact.bodyId);
    if (!body || !hb) return { t: last.t, x: last.x, y: last.y, distance: last.distance };
    const prev = pts[pts.length - 2];
    const rr = RS.Terrain.surfaceRadius(hb, pred.impact.angle);
    const x = hb.x + Math.cos(pred.impact.angle) * rr - body.x;
    const y = hb.y + Math.sin(pred.impact.angle) * rr - body.y;
    if (pred._hitFraction == null) {
      const ps = game.bodies.map((b) => ({ ...b }));
      RS.Planets.update(ps, pred.t0 + prev.t);
      const pb = ps[pred.bodyIndex], ph = RS.Planets.byId(ps, hb.id);
      const ax = prev.x + pb.x - ph.x, ay = prev.y + pb.y - ph.y;
      RS.Planets.update(ps, pred.t0 + last.t);
      const bx = last.x + pb.x - ph.x, by = last.y + pb.y - ph.y;
      let lo = 0, hi = 1;
      for (let i = 0; i < 20; i++) {
        const f = (lo + hi) / 2;
        const mx = ax + (bx - ax) * f, my = ay + (by - ay) * f;
        if (Math.hypot(mx, my) < RS.Terrain.surfaceRadius(hb, Math.atan2(my, mx))) hi = f;
        else lo = f;
      }
      pred._hitFraction = hi;
    }
    const f = pred._hitFraction;
    return {
      t: prev.t + (last.t - prev.t) * f,
      x, y,
      distance: prev.distance + (last.distance - prev.distance) * f,
    };
  }

  function sample(pred, end, t) {
    const pts = pred.points;
    if (t <= pts[0].t) return { x: pts[0].x, y: pts[0].y, distance: pts[0].distance };
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].t <= t) lo = mid; else hi = mid;
    }
    const a = pts[lo];
    const b = hi === pts.length - 1 && end ? end : pts[hi];
    const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      distance: a.distance + (b.distance - a.distance) * f,
    };
  }

  function draw(ctx, pred, game, cam, w, h, L) {
    lastMarkers = [];
    const rk = game.rocket;
    if (!pred || !pred.points || pred.points.length < 2 || game.state === 'menu' || rk.crashed || rk.landed) return;
    const body = game.bodies[pred.bodyIndex];
    if (!body || body.id !== pred.bodyId) return;
    const end = endpoint(pred, game);
    const elapsed = Math.max(-RS.CONFIG.dt, game.simTime - pred.t0);
    const current = sample(pred, end, Math.max(0, elapsed));
    const remaining = end.distance - current.distance;
    if (!(remaining > 1000) || end.t <= elapsed) return;

    const sx = (x) => w / 2 + ((body.x - cam.x) + x) * cam.zoom;
    const sy = (y) => h / 2 - ((body.y - cam.y) + y) * cam.zoom;
    const minSpacing = 50;

    function candidates(interval) {
      const out = [];
      let lastX = w / 2 + (rk.x - cam.x) * cam.zoom;
      let lastY = h / 2 - (rk.y - cam.y) * cam.zoom;
      let previousVisible = false;
      for (let n = 1; n <= 2000; n++) {
        const ahead = n * interval;
        const t = elapsed + ahead;
        if (t > end.t + 1e-9) break;
        // Không vẽ tại hoặc sau điểm va chạm.
        if (pred.points[pred.points.length - 1].hit && t >= end.t - 1e-6) break;
        const p = sample(pred, end, t);
        const X = sx(p.x), Y = sy(p.y);
        if (X < 4 || X > w - 4 || Y < 4 || Y > h - 4) { previousVisible = false; continue; }
        const d = Math.hypot(X - lastX, Y - lastY);
        if ((previousVisible || out.length === 0) && d < minSpacing) continue;
        // Quỹ đạo kín quay lại: bỏ mốc của vòng sau nếu chồng lên mốc đã vẽ.
        if (out.some((o) => Math.hypot(X - o.X, Y - o.Y) < minSpacing)) continue;
        out.push({ ahead, t, X, Y, distance: p.distance });
        lastX = X; lastY = Y; previousVisible = true;
      }
      return out;
    }

    // Đếm số mốc thô trước khi loại mốc quá gần để đánh giá mật độ.
    function raw(interval) {
      let count = 0, tooClose = 0, prev = null;
      // Ước lượng thô: nếu có quá nhiều mốc thì vẫn đếm, nhưng giới hạn chi phí.
      const maxN = Math.min(2000, Math.ceil((end.t - elapsed) / interval));
      for (let n = 1; n <= maxN; n++) {
        const t = elapsed + n * interval;
        if (t >= end.t) break;
        const p = sample(pred, end, t);
        const X = sx(p.x), Y = sy(p.y);
        if (X < 4 || X > w - 4 || Y < 4 || Y > h - 4) { prev = null; continue; }
        count++;
        if (prev && Math.hypot(X - prev.X, Y - prev.Y) < minSpacing) tooClose++;
        prev = { X, Y };
      }
      return { count, tooClose };
    }

    const lastHit = pred.points[pred.points.length - 1].hit;
    let best = null, bestScore = Infinity;
    const scores = [];
    for (const interval of INTERVALS) {
      const r = raw(interval);
      let score;
      if (r.count === 0) score = 100;
      else if (r.count > 10) score = (r.count - 10) * 3;
      else if (r.count < 4) score = (4 - r.count) * 4;
      else score = Math.abs(r.count - 7) * 0.2;
      if (r.count > 1) score += 12 * r.tooClose / (r.count - 1);
      scores.push({ interval, score });
      if (score < bestScore) { bestScore = score; best = interval; }
    }
    if (previousRocket === rk && previousInterval && previousInterval !== best) {
      const old = scores.find((s) => s.interval === previousInterval);
      if (old && old.score <= bestScore + 0.75) best = previousInterval;
    }
    if (!best) return;

    // Khi tàu chậm dần hoặc cuối đường bị mờ, dùng khoảng nhỏ hơn
    // và lược bớt các mốc quá sát nhau để vẫn có đủ mốc dễ đọc.
    let markers = candidates(best);
    const readable = (list) => list.filter((m) => {
      const u = Math.max(0, Math.min(1, (m.distance - current.distance) / Math.max(1e-6, remaining)));
      const alpha = (lastHit ? 0.4 : 0) + (0.9 - (lastHit ? 0.4 : 0)) * (1 - u * u * (3 - 2 * u));
      return alpha >= 0.12;
    });
    if (readable(markers).length < 4) {
      const idx = INTERVALS.indexOf(best);
      for (let i = idx - 1; i >= 0; i--) {
        const alt = candidates(INTERVALS[i]);
        const n = readable(alt).length;
        if (n >= 4 && n <= 10) { best = INTERVALS[i]; markers = alt; break; }
        if (n > 10) break;
        if (n > readable(markers).length) { best = INTERVALS[i]; markers = alt; }
      }
    }
    previousInterval = best; previousRocket = rk;
    const occupied = [];
    if (L) {
      occupied.push(...L.blocked, ...L.occupied);
    }
    const last = pred.points[pred.points.length - 1];
    const endAlpha = last.hit ? 0.4 : 0;
    const total = Math.max(1e-6, end.distance - current.distance);

    ctx.save();
    ctx.setLineDash([]);
    ctx.font = '600 11px "Segoe UI", Roboto, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Giữ chỗ cho tất cả các chấm trước khi đặt nhãn.
    for (const m of markers) occupied.push({ x: m.X - 4, y: m.Y - 4, w: 8, h: 8 });

    for (const m of markers) {
      const u = Math.max(0, Math.min(1, (m.distance - current.distance) / total));
      const smooth = u * u * (3 - 2 * u);
      const alpha = Math.max(0, endAlpha + (0.9 - endAlpha) * (1 - smooth));
      if (alpha < 0.03) continue;

      ctx.globalAlpha = Math.min(1, alpha / 0.9);
      ctx.fillStyle = '#a8ffe0';
      ctx.strokeStyle = 'rgba(5,12,25,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(m.X, m.Y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const before = sample(pred, end, Math.max(0, m.t - 0.25));
      const after = sample(pred, end, Math.min(end.t, m.t + 0.25));
      let dx = after.x - before.x, dy = -(after.y - before.y);
      const dl = Math.hypot(dx, dy) || 1;
      dx /= dl; dy /= dl;
      const nx = -dy, ny = dx;
      const text = label(m.ahead);
      const tw = Math.ceil(ctx.measureText(text).width + 8), th = 17;
      const offsets = [];
      for (const side of [-1, 1]) {
        const support = Math.abs(nx) * tw / 2 + Math.abs(ny) * th / 2;
        offsets.push([nx * side * (support + 7), ny * side * (support + 7)]);
      }
      offsets.push([0, -th / 2 - 8], [0, th / 2 + 8], [tw / 2 + 8, 0], [-tw / 2 - 8, 0]);

      let chosen = null;
      for (const o of offsets) {
        const r = { x: m.X + o[0] - tw / 2, y: m.Y + o[1] - th / 2, w: tw, h: th };
        if (r.x < 2 || r.y < 2 || r.x + r.w > w - 2 || r.y + r.h > h - 2) continue;
        if (occupied.some((q) => RS.Guidance.overlap(r, q, 1))) continue;
        chosen = r; break;
      }
      if (chosen) {
        occupied.push(chosen);
        // Nhãn vẫn mờ dần theo đường nhưng giữ đủ rõ để đọc.
        ctx.globalAlpha = Math.min(1, 0.45 + 0.55 * ctx.globalAlpha) * Math.min(1, alpha / 0.08);
        ctx.fillStyle = 'rgba(5,12,25,0.78)';
        ctx.fillRect(chosen.x, chosen.y, chosen.w, chosen.h);
        ctx.fillStyle = '#c4ffe9';
        ctx.fillText(text, chosen.x + tw / 2, chosen.y + th / 2);
      }
      lastMarkers.push({ ahead: m.ahead, x: m.X, y: m.Y, label: chosen ? text : null, alpha, interval: best });
    }
    ctx.restore();
  }

  RS.TimeMarkers = {
    endpoint, draw, label, INTERVALS,
    get last() { return lastMarkers; },
  };
})();
