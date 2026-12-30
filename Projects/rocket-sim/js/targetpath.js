// rocket-sim – đường đi dự đoán của mục tiêu di chuyển.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const COLOR = '#ff4fd8';
  let current = [];
  const intervals = new WeakMap();

  function rocketEnd(pred, game) {
    return RS.TimeMarkers.endpoint(pred, game);
  }

  // Nội suy tuyến tính trên các bước đều 1.5 s của đường tên lửa.
  function rocketAt(pred, end, t) {
    const pts = pred.points;
    if (t <= 0) return pts[0];
    if (t >= end.t) return end;
    let i = Math.min(pts.length - 2, Math.max(0, Math.floor(t / C.prediction.dt)));
    while (i > 0 && pts[i].t > t) i--;
    while (i + 1 < pts.length - 1 && pts[i + 1].t < t) i++;
    const a = pts[i];
    const b = i + 1 === pts.length - 1 ? end : pts[i + 1];
    const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  function simulate(game, t, ballistic, horizon) {
    const out = [];
    const e = RS.Planets.byId(game.bodies, t.body);
    let x = 0, y = 0, vx = 0, vy = 0;
    let theta = t.theta, dir = t.dir || 1;
    const sim = game.bodies.map((b) => ({ ...b }));
    const refIndex = game._targetRef;
    function add(time) {
      let lx, ly;
      if (ballistic) {
        lx = x - sim[game.bodies.indexOf(e)].x;
        ly = y - sim[game.bodies.indexOf(e)].y;
      } else {
        const r = RS.Terrain.surfaceRadius(e, theta) + (t.alt || 0);
        lx = Math.cos(theta) * r; ly = Math.sin(theta) * r;
      }
      RS.Planets.update(sim, game.simTime + time);
      const homeIndex = game.bodies.indexOf(e);
      const wx = sim[homeIndex].x + lx, wy = sim[homeIndex].y + ly;
      const rx = wx - sim[refIndex].x, ry = wy - sim[refIndex].y;
      out.push({ t: time, x: rx, y: ry });
    }

    if (ballistic) {
      x = t.x; y = t.y; vx = t.vx; vy = t.vy;
    }
    add(0);
    let time = 0;
    const step = ballistic ? 0.05 : 1;
    let ended = false;
    while (time < horizon - 1e-9 && !ended) {
      const dt = Math.min(step, horizon - time);
      if (ballistic) {
        RS.Planets.update(sim, game.simTime + time);
        const g = { ax: 0, ay: 0 };
        RS.Physics.gravity(sim, x, y, g);
        vx += g.ax * dt; vy += g.ay * dt;
        x += vx * dt; y += vy * dt;
      } else {
        // Tàu quay đầu khi phía trước là bờ; chia nhỏ bước để bám chuyển động thật.
        if (t.kind === 'ship') {
          const next = theta + dir * t.speed * dt / (e.radius + (t.alt || 0));
          // Nếu cả đoạn đi tới đều là biển thì dùng bước lớn.
          let crossed = !RS.Terrain.isSea(e, next + dir * 400 / e.radius) ||
            !RS.Terrain.isSea(e, theta + dir * 400 / e.radius);
          if (!crossed) theta = next;
          else {
            const n = Math.max(1, Math.ceil(dt / 0.1));
            for (let k = 0; k < n; k++) {
              theta += dir * t.speed * (dt / n) / (e.radius + (t.alt || 0));
              if (!RS.Terrain.isSea(e, theta + dir * 400 / e.radius)) dir *= -1;
            }
          }
        } else {
          theta += dir * t.speed * dt / (e.radius + (t.alt || 0));
        }
      }
      time += dt;
      if (ballistic) {
        RS.Planets.update(sim, game.simTime + time);
        const sea = RS.Planets.byId(sim, e.id);
        if (RS.Terrain.altitude(sea, x, y) <= 0) {
          const prev = out[out.length - 1];
          // Dừng chính xác tại bề mặt bằng phép chia đôi gần đúng theo đoạn cuối.
          ended = true;
          // Tính lại vị trí trước trong hệ quy chiếu của Trái Đất.
          RS.Planets.update(sim, game.simTime + prev.t);
          const pe = sim[game.bodies.indexOf(e)], pr = sim[refIndex];
          const px = prev.x + pr.x - pe.x, py = prev.y + pr.y - pe.y;
          const cx = x - sea.x, cy = y - sea.y;
          let lo = 0, hi = 1;
          for (let k = 0; k < 16; k++) {
            const f = (lo + hi) / 2;
            const mx = px + (cx - px) * f, my = py + (cy - py) * f;
            if (Math.hypot(mx, my) <= RS.Terrain.surfaceRadius(e, Math.atan2(my, mx))) hi = f;
            else lo = f;
          }
          const f = hi;
          const lx = px + (cx - px) * f, ly = py + (cy - py) * f;
          time = prev.t + (time - prev.t) * f;
          RS.Planets.update(sim, game.simTime + time);
          const he = sim[game.bodies.indexOf(e)], hr = sim[refIndex];
          out.push({ t: time, x: he.x + lx - hr.x, y: he.y + ly - hr.y });
          break;
        }
      }
      if (!ballistic || time - out[out.length - 1].t >= 0.25 - 1e-9 || time >= horizon - 1e-9) add(time);
    }
    return out;
  }

  function at(points, t) {
    if (t <= 0) return points[0];
    const last = points[points.length - 1];
    if (t >= last.t) return last;
    let lo = 0, hi = points.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (points[m].t <= t) lo = m; else hi = m;
    }
    const a = points[lo], b = points[hi];
    const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
    return { t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  const cache = new WeakMap();

  function prepare(game) {
    current = [];
    const m = game.mission, rk = game.rocket;
    if (!m || game.state === 'menu' || m.status !== 'active' || rk.crashed) return;
    const list = [];
    for (const t of m.targets || []) if (t.alive && t.speed) list.push({ t, ballistic: false });
    if (m.incoming && m.incoming.alive) list.push({ t: m.incoming, ballistic: true });
    if (!list.length) return;

    const pred = game.prediction;
    const flying = !!(pred && pred.points && pred.points.length > 1 && !rk.landed && pred.rocket === rk);
    let ref;
    if (flying) ref = game.bodies[pred.bodyIndex];
    if (!ref) ref = RS.Planets.dominant(game.bodies, rk.x, rk.y);
    const elapsed = flying ? Math.max(0, game.simTime - pred.t0) : 0;
    const end = flying ? rocketEnd(pred, game) : null;
    const horizon = flying ? Math.max(0, end.t - elapsed) : C.prediction.steps * C.prediction.dt;
    if (horizon <= 0) return;

    for (const item of list) {
      const t = item.t;
      let c = cache.get(t);
      const cachedAge = c ? game.simTime - c.time : Infinity;
      // Dùng lại kết quả mô phỏng trong thời gian rất ngắn để giữ hiệu năng.
      let fresh = c && c.ref === ref && c.bodies === game.bodies &&
        cachedAge >= -1e-6 && cachedAge < (item.ballistic ? 0.5 : 3.0) &&
        (c.ended || c.horizon - cachedAge >= horizon - 0.01) &&
        (item.ballistic || t.dir === undefined || c.dir === (t.dir || 1));
      if (!fresh) {
        game._targetRef = game.bodies.indexOf(ref);
        const pts = simulate(game, t, item.ballistic, horizon + (item.ballistic ? 0.5 : 3.0));
        delete game._targetRef;
        c = {
          time: game.simTime, ref, bodies: game.bodies, points: pts,
          dir: t.dir || 1, horizon: horizon + (item.ballistic ? 0.5 : 3.0),
          ended: pts[pts.length - 1].t < horizon + 0.19
        };
        cache.set(t, c);
      }
      const age = Math.max(0, game.simTime - c.time);
      const available = Math.min(horizon, c.points[c.points.length - 1].t - age);
      if (available <= 0) continue;

      // Điểm hiện tại lấy trực tiếp từ trạng thái đã nội suy.
      const tp = item.ballistic ? t : RS.Missions.targetPos(game, t);
      const start = { t: 0, x: tp.x - ref.x, y: tp.y - ref.y };
      const points = [start];
      for (const p of c.points) {
        const tm = p.t - age;
        if (tm > 0 && tm < available) points.push({ t: tm, x: p.x, y: p.y });
      }
      const final = at(c.points, available + age);
      points.push({ t: available, x: final.x, y: final.y });

      let meet = null;
      if (flying) {
        if (!item.ballistic && !t.alt && pred.impact) {
          const tm = Math.max(0, end.t - elapsed);
          if (tm <= available + 1e-6) meet = { t: tm, kind: 'impact' };
        }
        if (!meet) {
          // Tìm thời điểm khoảng cách giữa hai đường dự đoán nhỏ nhất.
          let best = Infinity, bt = 0;
          const dist = (tm) => {
            const r = rocketAt(pred, end, elapsed + tm);
            const p = at(c.points, age + tm);
            return Math.hypot(r.x - p.x, r.y - p.y);
          };
          const n = Math.max(1, Math.ceil(available / Math.min(1, Math.max(0.25, available / 600))));
          for (let i = 0; i <= n; i++) {
            const tm = available * i / n;
            const d = dist(tm);
            if (d < best) { best = d; bt = tm; }
          }
          let lo = Math.max(0, bt - available / n), hi = Math.min(available, bt + available / n);
          for (let k = 0; k < 18; k++) {
            const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
            if (dist(m1) < dist(m2)) hi = m2; else lo = m1;
          }
          bt = (lo + hi) / 2;
          meet = { t: bt, kind: 'closest' };
        }
        const p = at(points, meet.t);
        const r = rocketAt(pred, end, elapsed + meet.t);
        meet.x = p.x; meet.y = p.y; meet.rx = r.x; meet.ry = r.y;
        meet.distance = Math.hypot(p.x - r.x, p.y - r.y);
      }
      current.push({ target: t, ref, points, horizon: available, rocketHorizon: horizon, meet });
    }
  }

  function clipSegment(a, b, w, h) {
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const ps = [-dx, dx, -dy, dy];
    const qs = [a.x + 20, w + 20 - a.x, a.y + 20, h + 20 - a.y];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(ps[i]) < 1e-12) { if (qs[i] < 0) return null; }
      else {
        const r = qs[i] / ps[i];
        if (ps[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
        else { if (r < t0) return null; if (r < t1) t1 = r; }
      }
    }
    return [
      { x: a.x + dx * t0, y: a.y + dy * t0 },
      { x: a.x + dx * t1, y: a.y + dy * t1 }
    ];
  }

  function drawLines(ctx, game, cam, w, h) {
    prepare(game);
    if (!current.length) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const path of current) {
      const P = (p) => ({
        x: w / 2 + ((path.ref.x - cam.x) + p.x) * cam.zoom,
        y: h / 2 - ((path.ref.y - cam.y) + p.y) * cam.zoom,
      });
      ctx.strokeStyle = COLOR;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2;
      ctx.setLineDash([9, 5]);
      ctx.lineDashOffset = 0;
      ctx.beginPath();
      let last = null, lastDraw = null;
      for (let i = 1; i < path.points.length; i++) {
        const A = P(path.points[i - 1]), B = P(path.points[i]);
        const s = clipSegment(A, B, w, h);
        if (!s) { last = null; continue; }
        if (last && Math.hypot(last.x - s[0].x, last.y - s[0].y) < 0.01) {
          // Gộp các đoạn rất ngắn để giữ nhịp nét đứt.
          if (i < path.points.length - 1 && Math.hypot(s[1].x - lastDraw.x, s[1].y - lastDraw.y) < 3) {
            last = s[1]; continue;
          }
        } else {
          ctx.moveTo(s[0].x, s[0].y);
        }
        ctx.lineTo(s[1].x, s[1].y);
        last = s[1]; lastDraw = s[1];
      }
      ctx.stroke();

      if (path.meet) {
        const m = path.meet;
        const a = P(m), b = P({ x: m.rx, y: m.ry });
        const s = clipSegment(a, b, w, h);
        if (s && Math.hypot(a.x - b.x, a.y - b.y) > 12) {
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([2, 5]);
          ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  function placeLabel(ctx, text, X, Y, occupied, w, h, special, reserved) {
    const tw = Math.ceil(ctx.measureText(text).width + 10), th = 18;
    const candidates = [
      [0, -17], [0, 17], [tw / 2 + 11, 0], [-tw / 2 - 11, 0],
      [tw / 2 + 9, -18], [-tw / 2 - 9, -18], [tw / 2 + 9, 18], [-tw / 2 - 9, 18]
    ];
    for (let ring = 1; ring <= 3; ring++) {
      const dist = 25 + ring * 22;
      for (let k = 0; k < 16; k++) {
        const ang = -Math.PI / 2 + k * Math.PI / 8;
        candidates.push([Math.cos(ang) * (dist + tw * 0.35), Math.sin(ang) * dist]);
      }
    }
    function search(list) {
      for (const o of candidates) {
        const r = { x: X + o[0] - tw / 2, y: Y + o[1] - th / 2, w: tw, h: th };
        if (r.x < 2 || r.y < 2 || r.x + tw > w - 2 || r.y + th > h - 2) continue;
        if (list.some((q) => RS.Guidance.overlap(r, q, 1))) continue;
        occupied.push(r);
        return r;
      }
      return null;
    }
    const found = search(occupied);
    if (found || !reserved) return found;
    return search(reserved);
  }

  function drawMarkers(ctx, game, w, h, L) {
    if (!current.length) return;
    const camera = shakeCamera || game.cam;
    const occupied = L ? L.blocked.concat(L.occupied) : [];
    const ownLabels = [];
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = '600 11px "Segoe UI", Roboto, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    function label(text, X, Y, special) {
      const fallback = L ? L.blocked.concat(ownLabels) : ownLabels;
      const hidden = L && L.blocked.some((b) => X >= b.x && X <= b.x + b.w && Y >= b.y && Y <= b.y + b.h);
      if (hidden) return null;
      const r = placeLabel(ctx, text, X, Y, occupied, w, h, special, fallback);
      if (!r) return null;
      ownLabels.push(r);
      if (L) L.occupied.push(r);
      ctx.fillStyle = special ? 'rgba(65,12,65,0.92)' : 'rgba(5,12,25,0.8)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = special ? '#ffffff' : '#ff9ced';
      ctx.fillText(text, r.x + r.w / 2, r.y + r.h / 2);
      const lx = Math.max(r.x, Math.min(X, r.x + r.w));
      const ly = Math.max(r.y, Math.min(Y, r.y + r.h));
      if (Math.hypot(lx - X, ly - Y) > 28) {
        ctx.strokeStyle = 'rgba(255,79,216,0.7)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(lx, ly); ctx.stroke();
      }
      return text;
    }

    for (const path of current) {
      const P = (p) => ({
        x: w / 2 + ((path.ref.x - camera.x) + p.x) * camera.zoom,
        y: h / 2 - ((path.ref.y - camera.y) + p.y) * camera.zoom,
      });
      const inside = (p) => p.x >= 4 && p.x <= w - 4 && p.y >= 4 && p.y <= h - 4;
      path.markers = [];
      if (path.meet) {
        const m = P(path.meet);
        if (inside(m)) {
          ctx.strokeStyle = 'rgba(5,12,25,0.8)'; ctx.lineWidth = 4.5;
          ctx.beginPath(); ctx.arc(m.x, m.y, 9, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = COLOR; ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.arc(m.x, m.y, 9, 0, Math.PI * 2); ctx.stroke();
          occupied.push({ x: m.x - 10, y: m.y - 10, w: 20, h: 20 });
          const text = (path.meet.kind === 'impact' ? 'Mục tiêu lúc rơi · ' : 'Gần nhất · ') + RS.fmtTime(path.meet.t);
          path.meet.label = label(text, m.x, m.y, true);
        }
      }

      let visibleLength = 0;
      let lastPoint = P(path.points[0]);
      for (let i = 1; i < path.points.length; i++) {
        const q = P(path.points[i]);
        if (inside(q) || inside(lastPoint)) {
          const seg = clipSegment(lastPoint, q, w, h);
          if (seg) visibleLength += Math.hypot(seg[1].x - seg[0].x, seg[1].y - seg[0].y);
        }
        lastPoint = q;
      }
      // Đường ngắn vẫn cần vài mốc đều nhau để đọc được chuyển động.
      const spacing = Math.max(18, Math.min(55, visibleLength / 4));
      let best = null, bestScore = Infinity;
      const scores = [];
      for (const interval of RS.TimeMarkers.INTERVALS) {
        const max = Math.floor(path.horizon / interval + 1e-9);
        if (max > 1500) continue;
        let count = 0, close = 0, prev = null;
        for (let n = 1; n <= max; n++) {
          const p = P(at(path.points, n * interval));
          if (!inside(p)) { prev = null; continue; }
          count++;
          if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < spacing) close++;
          prev = p;
        }
        let score = count === 0 ? 100 : count > 10 ? (count - 10) * 3 :
          count < 4 ? (4 - count) * 4 : Math.abs(count - 7) * 0.2;
        if (count > 1) score += 12 * close / (count - 1);
        if (interval === 2) score += 2;
        if (interval === 1) score += 4;
        scores.push({ interval, score });
        if (score < bestScore) { bestScore = score; best = interval; }
      }
      const oldInterval = intervals.get(path.target);
      const old = scores.find((s) => s.interval === oldInterval);
      if (old && old.score <= bestScore + 0.75) best = oldInterval;
      intervals.set(path.target, best);
      path.interval = best;

      for (let n = 1; best && n * best <= path.horizon + 1e-9 && n <= 1500; n++) {
        const t = n * best;
        const p = P(at(path.points, t));
        if (!inside(p)) continue;
        // Chỉ bỏ mốc trùng vị trí, ví dụ khi tàu quay đầu đi lại đường cũ.
        if (path.markers.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < 8)) continue;
        if (path.meet) {
          const m = P(path.meet);
          if (Math.hypot(m.x - p.x, m.y - p.y) < 5) continue;
        }
        ctx.fillStyle = COLOR;
        ctx.strokeStyle = 'rgba(5,12,25,0.85)'; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        occupied.push({ x: p.x - 4, y: p.y - 4, w: 8, h: 8 });
        const text = RS.fmtTime(t);
        path.markers.push({ t, x: p.x, y: p.y, label: label(text, p.x, p.y, false) });
      }
    }
    ctx.restore();
  }

  let shakeCamera = null;
  function draw(ctx, game, cam, w, h) {
    shakeCamera = cam;
    drawLines(ctx, game, cam, w, h);
  }

  // Vẽ cùng đường đi lên bản đồ cục bộ.
  function drawLocal(ctx, game, lr, px, py) {
    if (!current.length) return;
    ctx.save();
    ctx.strokeStyle = COLOR; ctx.lineWidth = 1.6; ctx.setLineDash([4, 3]);
    for (const path of current) {
      ctx.beginPath();
      let lx = 0, ly = 0;
      for (let i = 0; i < path.points.length; i++) {
        const p = path.points[i];
        const x = px(path.ref.x + p.x), y = py(path.ref.y + p.y);
        if (i === 0) ctx.moveTo(x, y);
        else if (i === path.points.length - 1 || Math.abs(x - lx) + Math.abs(y - ly) >= 3) ctx.lineTo(x, y);
        else continue;
        lx = x; ly = y;
      }
      ctx.stroke();
      if (path.meet) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(px(path.ref.x + path.meet.x), py(path.ref.y + path.meet.y), 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([4, 3]);
      }
    }
    ctx.restore();
  }

  RS.TargetPath = {
    draw, drawMarkers, drawLocal,
    get last() { return current; },
  };
})();
