// rocket-sim – vẽ canvas. Mọi thứ được vẽ tương đối so với vị trí camera.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;

  // Nền sao cố định theo màn hình, có parallax nhẹ theo camera.
  const stars = [];
  for (let i = 0; i < 350; i++) {
    stars.push({ x: Math.random(), y: Math.random(), s: Math.random() * 1.6 + 0.3, b: Math.random() * 0.6 + 0.4, p: Math.random() * 0.3 + 0.05 });
  }

  function drawStars(ctx, w, h, cam) {
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, w, h);
    for (const st of stars) {
      let sx = (st.x * w - cam.x * cam.zoom * st.p * 0.002) % w;
      let sy = (st.y * h + cam.y * cam.zoom * st.p * 0.002) % h;
      if (sx < 0) sx += w;
      if (sy < 0) sy += h;
      ctx.globalAlpha = st.b;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx, sy, st.s, st.s);
    }
    ctx.globalAlpha = 1;
  }

  function drawBody(ctx, b, cam, w, h) {
    const sx = w / 2 + (b.x - cam.x) * cam.zoom;
    const sy = h / 2 - (b.y - cam.y) * cam.zoom;
    const r = b.radius * cam.zoom;
    if (sx + r * 1.4 < 0 || sx - r * 1.4 > w || sy + r * 1.4 < 0 || sy - r * 1.4 > h) return;
    if (b.atmosphere) {
      const ra = (b.radius + b.atmosphere.height) * cam.zoom;
      const g = ctx.createRadialGradient(sx, sy, r * 0.95, sx, sy, Math.max(ra, r + 2));
      g.addColorStop(0, b.atmoColor + '0.55)');
      g.addColorStop(1, b.atmoColor + '0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(ra, r + 2), 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = b.color;
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(r, 1.5), 0, Math.PI * 2); ctx.fill();
    // vài mảng "đất" cho có chi tiết
    if (r > 12) {
      ctx.save();
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = b.landColor;
      const seed = b.radius;
      for (let i = 0; i < 7; i++) {
        const a = i * 2.4 + seed;
        const d = r * (0.3 + 0.5 * ((i * 37) % 10) / 10);
        ctx.beginPath();
        ctx.arc(sx + Math.cos(a) * d, sy + Math.sin(a) * d, r * (0.12 + 0.08 * (i % 3)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (r > 20) {
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.name, sx, sy - r - 8);
    }
  }

  function drawOrbits(ctx, bodies, cam, w, h) {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (const b of bodies) {
      if (!b.orbit) continue;
      const p = RS.Planets.byId(bodies, b.orbit.parent);
      const sx = w / 2 + (p.x - cam.x) * cam.zoom;
      const sy = h / 2 - (p.y - cam.y) * cam.zoom;
      const r = b.orbit.radius * cam.zoom;
      if (r < 3 || r > 1e6) continue;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke();
    }
  }

  function drawRocket(ctx, rk, cam, w, h) {
    const sx = w / 2 + (rk.x - cam.x) * cam.zoom;
    const sy = h / 2 - (rk.y - cam.y) * cam.zoom;
    const stagesLeft = rk.stages.length - rk.stageIndex;
    const lenM = C.rocket.length * (stagesLeft >= 2 ? 1 : 0.6);
    let L = lenM * cam.zoom;
    let W = C.rocket.width * cam.zoom;
    const tiny = L < 10;
    ctx.save();
    ctx.translate(sx, sy);
    if (tiny) {
      // Ở xa: vẽ dấu tam giác dễ thấy
      ctx.rotate(-rk.angle);
      ctx.fillStyle = '#ffe066';
      ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-5, -5); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
      ctx.restore();
      return;
    }
    ctx.rotate(-rk.angle); // canvas y hướng xuống
    const st = rk.stages[rk.stageIndex];
    if (!rk.crashed && st && rk.throttle > 0 && st.fuel > 0 && !rk.landed || (!rk.crashed && st && rk.throttle > 0 && st.fuel > 0 && rk.landed)) {
      const fl = L * (0.3 + 0.7 * rk.throttle) * (0.85 + Math.random() * 0.3);
      const g = ctx.createLinearGradient(-L / 2, 0, -L / 2 - fl, 0);
      g.addColorStop(0, 'rgba(255,240,160,0.95)');
      g.addColorStop(0.5, 'rgba(255,150,40,0.8)');
      g.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-L / 2, -W * 0.4); ctx.lineTo(-L / 2 - fl, 0); ctx.lineTo(-L / 2, W * 0.4);
      ctx.closePath(); ctx.fill();
    }
    if (rk.crashed) {
      ctx.fillStyle = 'rgba(255,120,30,0.8)';
      ctx.beginPath(); ctx.arc(0, 0, L * 0.8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    // thân
    ctx.fillStyle = '#e8e8ee';
    ctx.fillRect(-L / 2, -W / 2, L * 0.75, W);
    if (stagesLeft >= 2) {
      ctx.fillStyle = '#c9ccd6';
      ctx.fillRect(-L / 2, -W / 2, L * 0.45, W);
      ctx.strokeStyle = '#555';
      ctx.beginPath(); ctx.moveTo(-L / 2 + L * 0.45, -W / 2); ctx.lineTo(-L / 2 + L * 0.45, W / 2); ctx.stroke();
    }
    // mũi
    ctx.fillStyle = '#d64545';
    ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.lineTo(L * 0.25, -W / 2); ctx.lineTo(L * 0.25, W / 2); ctx.closePath(); ctx.fill();
    // cánh
    ctx.fillStyle = '#b03030';
    ctx.beginPath(); ctx.moveTo(-L / 2 + L * 0.18, -W / 2); ctx.lineTo(-L / 2, -W * 1.1); ctx.lineTo(-L / 2, -W / 2); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-L / 2 + L * 0.18, W / 2); ctx.lineTo(-L / 2, W * 1.1); ctx.lineTo(-L / 2, W / 2); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawPrediction(ctx, pts, cam, w, h) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    const n = pts.length;
    for (let i = 1; i < n; i++) {
      const a = pts[i - 1], b = pts[i];
      ctx.strokeStyle = 'rgba(120,255,200,' + (0.8 * (1 - i / n) + 0.1).toFixed(3) + ')';
      ctx.beginPath();
      ctx.moveTo(w / 2 + (a.x - cam.x) * cam.zoom, h / 2 - (a.y - cam.y) * cam.zoom);
      ctx.lineTo(w / 2 + (b.x - cam.x) * cam.zoom, h / 2 - (b.y - cam.y) * cam.zoom);
      ctx.stroke();
    }
    const last = pts[n - 1];
    if (last.hit) {
      const lx = w / 2 + (last.x - cam.x) * cam.zoom, ly = h / 2 - (last.y - cam.y) * cam.zoom;
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255,90,90,0.9)';
      ctx.beginPath(); ctx.moveTo(lx - 6, ly - 6); ctx.lineTo(lx + 6, ly + 6); ctx.moveTo(lx + 6, ly - 6); ctx.lineTo(lx - 6, ly + 6); ctx.stroke();
    }
    ctx.restore();
  }

  function drawOffscreenArrows(ctx, bodies, cam, w, h) {
    const margin = 28;
    for (const b of bodies) {
      const sx = w / 2 + (b.x - cam.x) * cam.zoom;
      const sy = h / 2 - (b.y - cam.y) * cam.zoom;
      const r = b.radius * cam.zoom;
      if (sx + r >= 0 && sx - r <= w && sy + r >= 0 && sy - r <= h) continue;
      const dx = sx - w / 2, dy = sy - h / 2;
      const ang = Math.atan2(dy, dx);
      // giao với mép màn hình
      const hw = w / 2 - margin, hh = h / 2 - margin;
      const t = Math.min(hw / Math.max(Math.abs(Math.cos(ang)), 1e-6), hh / Math.max(Math.abs(Math.sin(ang)), 1e-6));
      const ax = w / 2 + Math.cos(ang) * t, ay = h / 2 + Math.sin(ang) * t;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#fff';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      const dist = Math.hypot(b.x - cam.x, b.y - cam.y) - b.radius;
      ctx.fillText(b.name + ' ' + RS.fmtDist(dist), ax - Math.cos(ang) * 26, ay - Math.sin(ang) * 26 + 4);
    }
  }

  function drawMinimap(ctx, game, w, h) {
    const size = 170;
    const mx = w - size - 12, my = h - size - 12;
    ctx.save();
    ctx.fillStyle = 'rgba(5,8,20,0.7)';
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(mx, my, size, size);
    ctx.strokeRect(mx, my, size, size);
    const bodies = game.bodies;
    let ext = 0;
    for (const b of bodies) if (b.orbit) ext = Math.max(ext, b.orbit.radius + b.radius);
    ext = Math.max(ext, Math.hypot(game.rocket.x, game.rocket.y)) * 1.1;
    const s = (size / 2) / ext;
    const cx = mx + size / 2, cy = my + size / 2;
    for (const b of bodies) {
      if (b.orbit) {
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.beginPath(); ctx.arc(cx, cy, b.orbit.radius * s, 0, Math.PI * 2); ctx.stroke();
      }
    }
    for (const b of bodies) {
      ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.arc(cx + b.x * s, cy - b.y * s, Math.max(2, b.radius * s), 0, Math.PI * 2); ctx.fill();
    }
    const rk = game.rocket;
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.arc(cx + rk.x * s, cy - rk.y * s, 2.5, 0, Math.PI * 2); ctx.fill();
    // khung nhìn camera
    const vw = (w / game.cam.zoom) * s, vh = (h / game.cam.zoom) * s;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect(cx + game.cam.x * s - vw / 2, cy - game.cam.y * s - vh / 2, Math.min(vw, size), Math.min(vh, size));
    ctx.restore();
  }

  function drawPad(ctx, bodies, cam, w, h) {
    const e = RS.Planets.byId(bodies, 'earth');
    const px = e.x, py = e.y + e.radius;
    const sx = w / 2 + (px - cam.x) * cam.zoom;
    const sy = h / 2 - (py - cam.y) * cam.zoom;
    const pw = 30 * cam.zoom;
    if (pw < 2) return;
    ctx.fillStyle = '#777';
    ctx.fillRect(sx - pw / 2, sy - 2 * cam.zoom, pw, 2 * cam.zoom);
  }

  RS.Render = {
    draw(ctx, game, w, h) {
      const cam = game.cam;
      drawStars(ctx, w, h, cam);
      drawOrbits(ctx, game.bodies, cam, w, h);
      for (const b of game.bodies) drawBody(ctx, b, cam, w, h);
      drawPad(ctx, game.bodies, cam, w, h);
      if (game.state !== 'menu') drawPrediction(ctx, game.prediction, cam, w, h);
      drawRocket(ctx, game.rocket, cam, w, h);
      drawOffscreenArrows(ctx, game.bodies, cam, w, h);
      drawMinimap(ctx, game, w, h);
    },
  };
})();
