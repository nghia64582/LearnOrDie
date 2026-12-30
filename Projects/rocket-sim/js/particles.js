// rocket-sim – hạt vụ nổ. Toạ độ và vận tốc lưu tương đối so với thiên thể.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const E = C.explosion;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + (b - a) * Math.random();
  const DEBRIS_COLORS = ['#e8e8ee', '#c9ccd6', '#d64545', '#b03030', '#8d8f99'];
  const PATTERN = ['fire', 'spark', 'smoke', 'debris', 'fire', 'spark', 'debris', 'smoke', 'spark', 'fire'];

  const FIRE = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    let r, g, b;
    if (t < 0.5) {
      const u = t / 0.5;
      r = 255; g = 235 - 100 * u; b = 120 - 100 * u;
    } else {
      const u = (t - 0.5) / 0.5;
      r = 255 - 55 * u; g = 135 - 105 * u; b = 20;
    }
    FIRE.push('rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')');
  }

  function fresh() {
    return { list: [], bursts: [], lastBurst: null };
  }
  let S = fresh();

  function intensity(speed) {
    const lo = C.landing.destroySpeed;
    return clamp((speed - lo) / Math.max(1e-6, E.fullCountSpeed - lo), 0, 1);
  }

  function frameOf(b, rk) {
    const dx = rk.x - b.x, dy = rk.y - b.y;
    const d = Math.hypot(dx, dy);
    return { d, ux: d > 1e-9 ? dx / d : 0, uy: d > 1e-9 ? dy / d : 1 };
  }

  function makeRoom(n) {
    const extra = S.list.length + n - E.maxParticles;
    if (extra > 0) S.list.splice(0, Math.min(extra, S.list.length));
  }

  function spawn(game, ev, small) {
    const rk = game.rocket;
    const impact = ev.impact || null;
    const b = (impact && RS.Planets.byId(game.bodies, impact.body)) ||
      (ev.body && RS.Planets.byId(game.bodies, ev.body)) ||
      RS.Planets.dominant(game.bodies, rk.x, rk.y);
    const surface = !!(impact || small);
    const speed = impact ? impact.speed : small ? ev.speed :
      Math.hypot(rk.vx - b.vx, rk.vy - b.vy);
    const f = frameOf(b, rk);
    const ux = f.ux, uy = f.uy;
    const tx = -uy, ty = ux;
    const terrH = RS.Terrain ? RS.Terrain.surfaceHeight(b, Math.atan2(uy, ux)) : 0;
    const origin = surface ? b.radius + terrH : Math.max(b.radius + terrH, f.d);
    const water = !!(impact && impact.water);
    const t = intensity(speed);
    let count = small ? Math.round(E.hardLandingCount) :
      Math.round(E.minCount + (E.maxCount - E.minCount) * t);
    count = clamp(count, 0, E.maxParticles);
    makeRoom(count);

    const base = small
      ? Math.max(2, Math.min(speed, C.landing.destroySpeed)) * E.hardLandingSpeedFactor
      : Math.min(E.maxBaseSpeed, Math.max(speed, E.minBaseSpeed) * E.speedFactor);

    let maxSpeed = 0, sumSpeed = 0;
    for (let i = 0; i < count; i++) {
      let kind = small ? (i % 3 === 2 ? 'spark' : 'dust') : PATTERN[i % PATTERN.length];
      if (water && !small) kind = i % 3 === 0 ? 'splash' : i % 3 === 1 ? 'drop' : 'foam';
      let angle;
      let slides = false;
      if (!surface) {
        angle = rand(0, Math.PI * 2);
      } else if (Math.random() < E.surfaceSkimFraction) {
        // Một phần hạt bắn xuống mặt đất rồi nảy lên hoặc trượt dọc bề mặt.
        const low = rand(0.03, 0.3);
        angle = Math.random() < 0.5 ? -low : Math.PI + low;
        slides = Math.random() < 0.5;
      } else {
        angle = rand(0.04, Math.PI - 0.04);
      }
      const c = Math.cos(angle), s = Math.sin(angle);
      const dx = tx * c + ux * s, dy = ty * c + uy * s;

      const kindFactor = small ? rand(0.5, 1.2) : (E.kindSpeed[kind] ?? 0.6);
      const v = base * kindFactor * rand(E.spread[0], E.spread[1]);
      const lr = small ? E.lifetime.dust : (E.lifetime[kind] || E.lifetime.dust);
      const life = rand(lr[0], lr[1]);

      // Xuất phát ngay tại điểm chạm, hơi lệch ra phía trên mặt đất.
      const jitter = rand(0, small ? 1.5 : 2 + 3 * t);
      const along = rand(-1, 1) * (small ? 1.5 : 2);
      let x = ux * (origin + (surface ? 0.2 : 0)) + dx * jitter * (s > 0 || !surface ? 1 : 0) + tx * along;
      let y = uy * (origin + (surface ? 0.2 : 0)) + dy * jitter * (s > 0 || !surface ? 1 : 0) + ty * along;
      if (!surface) {
        x = ux * origin + dx * jitter;
        y = uy * origin + dy * jitter;
      }
      const rr = Math.hypot(x, y);
      if (rr > 1e-9) {
        const ground = surfR(b, x / rr, y / rr);
        if (rr < ground) { x *= ground / rr; y *= ground / rr; }
      }

      let size;
      if (kind === 'smoke') size = rand(4, 8);
      else if (kind === 'dust') size = rand(1.5, 3);
      else if (kind === 'fire') size = rand(2.5, 5.5);
      else if (kind === 'debris') size = rand(1.2, 3.2);
      else size = rand(0.7, 1.5);
      if (!small) size *= 1 + 0.6 * t;

      const grey = Math.round(rand(105, 155));
      let color = null;
      if (kind === 'smoke') color = 'rgb(' + grey + ',' + grey + ',' + (grey + 4) + ')';
      else if (kind === 'debris') color = DEBRIS_COLORS[Math.floor(Math.random() * DEBRIS_COLORS.length)];
      else if (kind === 'dust') color = b.id === 'earth' ? '#c8b99a' : b.id === 'mars' ? '#e0a080' : '#d0d0d0';
      if (kind === 'splash' || kind === 'foam') color = '#e8f6ff';
      if (kind === 'drop') color = '#6fb6e8';

      S.list.push({
        bodyId: b.id, kind, x, y, vx: dx * v, vy: dy * v,
        age: 0, life, size, color,
        rot: rand(0, Math.PI * 2), spin: rand(-12, 12),
        bounces: 0, slides, state: 'air',
      });
      if (v > maxSpeed) maxSpeed = v;
      sumSpeed += v;
    }

    if (!small) {
      S.bursts.push({
        bodyId: b.id, x: ux * Math.max(origin, b.radius), y: uy * Math.max(origin, b.radius),
        ux, uy, surface, age: 0,
        radius: E.flashRadius * (1 + 1.6 * t),
        shake: E.shake.enabled ? E.shake.min + (E.shake.max - E.shake.min) * t : 0,
      });
      if (S.bursts.length > 8) S.bursts.shift();
      S.lastBurst = { body: b.id, impactSpeed: speed, count, maxSpeed, avgSpeed: count ? sumSpeed / count : 0, surface };
    }
  }

  function surfR(b, ux, uy) {
    return b.radius + (RS.Terrain ? RS.Terrain.surfaceHeight(b, Math.atan2(uy, ux)) : 0);
  }
  function placeT(p, b, ux, uy) {
    const rr = surfR(b, ux, uy);
    p.x = ux * rr;
    p.y = uy * rr;
  }

  function keepAboveGround(p, b) {
    const r = Math.hypot(p.x, p.y);
    const ux = r > 1e-9 ? p.x / r : 0, uy = r > 1e-9 ? p.y / r : 1;
    const ground = surfR(b, ux, uy);
    if (p.state === 'settled' || p.state === 'sliding') placeT(p, b, ux, uy);
    else if (r < ground) placeT(p, b, ux, uy);
  }

  function groundStep(p, b, dt) {
    const r = Math.hypot(p.x, p.y) || 1;
    let a = Math.atan2(p.y, p.x);
    const ux = p.x / r, uy = p.y / r;
    let vt = -p.vx * uy + p.vy * ux;
    const decel = E.groundFriction * dt;
    if (Math.abs(vt) <= decel + 0.2) {
      p.vx = p.vy = 0;
      p.spin = 0;
      p.state = 'settled';
      return;
    }
    vt -= Math.sign(vt) * decel;
    a += vt * dt / b.radius;
    const nx = Math.cos(a), ny = Math.sin(a);
    placeT(p, b, nx, ny);
    p.vx = -ny * vt;
    p.vy = nx * vt;
    p.spin *= Math.exp(-4 * dt);
    p.rot += p.spin * dt;
  }

  function step(bodies, dt) {
    const list = S.list;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      const b = RS.Planets.byId(bodies, p.bodyId);
      if (!b) continue;
      list[n++] = p;
      if (p.state === 'settled' || p.state === 'sliding') {
        if (p.state === 'sliding') groundStep(p, b, dt);
        keepAboveGround(p, b);
        continue;
      }

      let r = Math.hypot(p.x, p.y) || 1;
      let ux = p.x / r, uy = p.y / r;
      const rho = RS.Planets.density(b, r - surfR(b, ux, uy));

      if (E.gravity) {
        const g = b.mu / Math.max(r * r, b.radius * b.radius);
        const light = p.kind === 'smoke' || p.kind === 'dust';
        const scale = light ? (rho > 0 ? 0.05 : 0.35) : p.kind === 'fire' ? 0.5 : 1;
        p.vx -= ux * g * scale * dt;
        p.vy -= uy * g * scale * dt;
        // Khói trong khí quyển hơi bay lên.
        if (p.kind === 'smoke' && rho > 0) {
          p.vx += ux * 3 * rho * dt;
          p.vy += uy * 3 * rho * dt;
        }
      }
      if (E.drag && rho > 0) {
        const f = Math.exp(-rho * (E.dragRates[p.kind] || 1) * dt);
        p.vx *= f;
        p.vy *= f;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;

      r = Math.hypot(p.x, p.y);
      const ground = surfR(b, p.x / (r || 1), p.y / (r || 1));
      if (r < ground) {
        if (r > 1e-9) { ux = p.x / r; uy = p.y / r; }
        placeT(p, b, ux, uy);
        const vn = p.vx * ux + p.vy * uy;
        let vt = -p.vx * uy + p.vy * ux;
        if (vn < 0) {
          if (p.kind === 'smoke' || p.kind === 'dust' || p.kind === 'splash' || p.kind === 'foam') {
            p.state = 'sliding';
            p.vx = -uy * vt * 0.6;
            p.vy = ux * vt * 0.6;
          } else if (!p.slides && -vn > 3 && p.bounces < 3) {
            const out = -vn * E.bounce;
            vt *= 0.78;
            p.bounces++;
            p.spin *= -0.65;
            p.vx = ux * out - uy * vt;
            p.vy = uy * out + ux * vt;
          } else {
            p.state = 'sliding';
            vt *= 0.85;
            p.vx = -uy * vt;
            p.vy = ux * vt;
            if (p.kind === 'spark' && Math.abs(vt) < 2) {
              p.vx = p.vy = 0;
              p.state = 'settled';
            }
          }
        }
      }
    }
    list.length = n;

    let m = 0;
    for (const burst of S.bursts) {
      burst.age += dt;
      if (burst.age < Math.max(E.shockwaveDuration, E.shake.duration, E.flashDuration)) S.bursts[m++] = burst;
    }
    S.bursts.length = m;
  }

  // Cắt bỏ phần hạt bị vẽ lấn xuống dưới bề mặt thiên thể.
  function clipOutside(ctx, b, cam, w, h) {
    const sx = w / 2 + (b.x - cam.x) * cam.zoom;
    const sy = h / 2 - (b.y - cam.y) * cam.zoom;
    const r = (b.radius + Math.min(0, b.terrain ? b.terrain.minH : 0) - 5) * cam.zoom;
    ctx.beginPath();
    ctx.rect(-50, -50, w + 100, h + 100);
    if (r > 1.5 && sx + r > -50 && sx - r < w + 50 && sy + r > -50 && sy - r < h + 50) {
      ctx.moveTo(sx + r, sy);
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
    }
    ctx.clip('evenodd');
  }

  function drawParticle(ctx, p, b, cam, w, h) {
    const sx = w / 2 + (((b.x - cam.x) + (p.x))) * cam.zoom;
    const sy = h / 2 - (((b.y - cam.y) + (p.y))) * cam.zoom;
    const u = clamp(p.age / p.life, 0, 1);
    let size = p.size;
    if (p.kind === 'smoke') size *= 1 + 2.8 * u;
    else if (p.kind === 'dust') size *= 1 + 1.8 * u;
    else if (p.kind === 'fire') size *= (1 + 0.8 * Math.sin(Math.PI * Math.min(1, u * 1.5))) * (1 - 0.55 * u);

    let px = size * cam.zoom;
    const maxPx = p.kind === 'smoke' ? 70 : p.kind === 'fire' ? 28 : 14;
    const minPx = p.kind === 'spark' ? 1.4 : 1.8;
    px = clamp(px, Math.min(minPx, 1.8), maxPx);
    if (sx + px < 0 || sx - px > w || sy + px < 0 || sy - px > h) return;

    if (p.kind === 'smoke' || p.kind === 'dust') {
      const fadeIn = Math.min(1, 0.35 + u * 8);
      ctx.globalAlpha = (p.kind === 'smoke' ? 0.48 : 0.42) * fadeIn * (1 - u);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(sx, sy, px, 0, Math.PI * 2); ctx.fill();
    } else if (p.kind === 'fire') {
      ctx.globalAlpha = u < 0.65 ? 0.95 : Math.max(0, (1 - u) / 0.35) * 0.95;
      ctx.fillStyle = FIRE[Math.round(u * 32)];
      ctx.beginPath(); ctx.arc(sx, sy, px, 0, Math.PI * 2); ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.globalAlpha = 1 - u * u;
      ctx.fillStyle = FIRE[Math.round(u * 32)];
      ctx.fillRect(sx - px / 2, sy - px / 2, px * 1.4, px * 1.4);
    } else {
      ctx.globalAlpha = u < 0.75 ? 1 : (1 - u) / 0.25;
      ctx.fillStyle = p.color;
      // Tính vùng bao ngoài để mảnh vỡ nằm trên mặt đất vẫn hiện đủ.
      let dx = 0, dy = 0;
      const r = Math.hypot(p.x, p.y) || 1;
      const altPx = (r - surfR(b, p.x / r, p.y / r)) * cam.zoom;
      const half = px * 0.65;
      if (altPx < half) {
        dx = (p.x / r) * (half - altPx);
        dy = -(p.y / r) * (half - altPx);
      }
      const c = Math.cos(p.rot), s = Math.sin(p.rot);
      const hw = px / 2, hh = px / 3;
      const cx = sx + dx, cy = sy + dy;
      ctx.beginPath();
      ctx.moveTo(cx - hw * c + hh * s, cy - hw * s - hh * c);
      ctx.lineTo(cx + hw * c + hh * s, cy + hw * s - hh * c);
      ctx.lineTo(cx + hw * c - hh * s, cy + hw * s + hh * c);
      ctx.lineTo(cx - hw * c - hh * s, cy - hw * s + hh * c);
      ctx.closePath();
      ctx.fill();
    }
  }

  RS.Particles = {
    get list() { return S.list; },
    get bursts() { return S.bursts; },
    get lastBurst() { return S.lastBurst; },

    clear() { S = fresh(); },

    explode(game, ev) { spawn(game, ev, false); },

    // Khói đuôi khi đốt động cơ trong khí quyển.
    trail(game, x, y, b, dx, dy) {
      if (S.list.length > E.maxParticles) return;
      const col = 170 + Math.floor(Math.random() * 50);
      S.list.push({
        bodyId: b.id, kind: 'smoke', x: x - b.x, y: y - b.y,
        vx: dx * rand(4, 14) + rand(-4, 4), vy: dy * rand(4, 14) + rand(-4, 4),
        age: 0, life: rand(1.2, 2.4), size: rand(1.2, 2.4),
        color: 'rgb(' + col + ',' + col + ',' + col + ')',
        rot: 0, spin: 0, bounces: 0, slides: false, state: 'air',
      });
    },

    // Nổ phá hủy mục tiêu tại toạ độ thế giới (x, y).
    burstAt(game, b, x, y, speed) {
      const rk = game.rocket;
      const save = { x: rk.x, y: rk.y };
      rk.x = x; rk.y = y;
      spawn(game, { impact: { body: b.id, speed: speed || 120 } }, false);
      rk.x = save.x; rk.y = save.y;
    },
    hardLanding(game, ev) { spawn(game, ev, true); },

    update(game, dt) {
      if (!(dt > 0)) return;
      if (!S.list.length && !S.bursts.length) return;
      // Gộp thời gian mô phỏng thành các bước con giới hạn để giữ hiệu năng khi tua nhanh.
      const maxLife = Math.max(...Object.values(E.lifetime).map((a) => a[1]), E.shockwaveDuration, E.shake.duration, E.flashDuration);
      if (dt >= maxLife) {
        S.list.length = 0;
        S.bursts.length = 0;
        return;
      }
      const n = Math.min(E.maxSubsteps, Math.max(1, Math.ceil(dt / (1 / 60))));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        step(game.bodies, h);
        if (!S.list.length && !S.bursts.length) break;
      }
    },

    shake(out) {
      out.x = 0; out.y = 0;
      if (!E.shake.enabled) return out;
      for (const b of S.bursts) {
        if (b.age >= E.shake.duration) continue;
        const k = 1 - b.age / E.shake.duration;
        const amp = b.shake * k * k;
        out.x += amp * Math.sin(b.age * 91 + 1.3);
        out.y += amp * Math.cos(b.age * 73 + 0.4);
      }
      return out;
    },

    draw(ctx, game, cam, w, h) {
      if (!S.list.length && !S.bursts.length) return;
      for (const b of game.bodies) {
        let any = false;
        for (let i = 0; i < S.list.length; i++) if (S.list[i].bodyId === b.id) { any = true; break; }
        if (!any) for (const burst of S.bursts) if (burst.bodyId === b.id) { any = true; break; }
        if (!any) continue;
        ctx.save();
        clipOutside(ctx, b, cam, w, h);

        for (let pass = 0; pass < 3; pass++) {
          for (let i = 0; i < S.list.length; i++) {
            const p = S.list[i];
            if (p.bodyId !== b.id) continue;
            const layer = p.kind === 'smoke' || p.kind === 'dust' ? 0 : p.kind === 'debris' ? 2 : 1;
            if (layer === pass) drawParticle(ctx, p, b, cam, w, h);
          }
        }

        for (const burst of S.bursts) {
          if (burst.bodyId !== b.id) continue;
          const sx = w / 2 + (((b.x - cam.x) + (burst.x))) * cam.zoom;
          const sy = h / 2 - (((b.y - cam.y) + (burst.y))) * cam.zoom;
          if (burst.age < E.shockwaveDuration) {
            const u = burst.age / E.shockwaveDuration;
            const radius = Math.max(1, burst.radius * 2.8 * cam.zoom * (1 - (1 - u) * (1 - u)));
            ctx.globalAlpha = 0.75 * (1 - u);
            ctx.strokeStyle = '#ffd9a0';
            ctx.lineWidth = 1 + 3 * (1 - u);
            ctx.beginPath(); ctx.arc(sx, sy, radius, 0, Math.PI * 2); ctx.stroke();
          }
          if (burst.age < E.flashDuration) {
            const u = burst.age / E.flashDuration;
            const radius = Math.max(1, burst.radius * cam.zoom * (0.65 + 0.6 * u));
            ctx.fillStyle = '#ffb347';
            ctx.globalAlpha = 0.4 * (1 - u);
            ctx.beginPath(); ctx.arc(sx, sy, radius * 1.5, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#fff6cc';
            ctx.globalAlpha = 0.9 * (1 - u) * (1 - u);
            ctx.beginPath(); ctx.arc(sx, sy, radius, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
      }
    },
  };
})();
