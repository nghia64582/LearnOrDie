// rocket-sim – tên lửa: trạng thái, lực đẩy, nhiên liệu, tách tầng, va chạm/hạ cánh.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const RC = C.rocket;

  RS.Rocket = {
    create(bodies) {
      const earth = RS.Planets.byId(bodies, 'earth');
      const rk = {
        stages: RC.stages.map((s) => ({ ...s, fuel: s.fuelMass })),
        stageIndex: 0,
        throttle: 0,
        angle: Math.PI / 2, // hướng mũi, 0 = sang phải, PI/2 = lên trên
        x: 0, y: 0, vx: 0, vy: 0,
        structure: 100,
        heat: 0,
        gForce: 1,
        landed: true,
        landedBody: earth,
        landedAngle: Math.PI / 2, // vị trí trên bề mặt (góc quanh tâm thiên thể)
        crashed: false,
        airborneTime: 0,
        maxAltEarth: 0,
        events: [],
      };
      // đặt tạm lên trên bề mặt để extent() tính đúng phương bán kính
      rk.x = earth.x; rk.y = earth.y + earth.radius + RC.length / 2;
      RS.Rocket.placeOnSurface(rk);
      return rk;
    },

    activeStages(rk) { return rk.stages.slice(rk.stageIndex); },

    mass(rk) {
      let m = RC.payloadMass;
      for (const s of RS.Rocket.activeStages(rk)) m += s.dryMass + s.fuel;
      return m;
    },

    fuelCurrent(rk) { const s = rk.stages[rk.stageIndex]; return s ? s.fuel : 0; },
    fuelCurrentMax(rk) { const s = rk.stages[rk.stageIndex]; return s ? s.fuelMass : 1; },
    fuelTotal(rk) { return RS.Rocket.activeStages(rk).reduce((a, s) => a + s.fuel, 0); },
    fuelTotalMax(rk) { return RS.Rocket.activeStages(rk).reduce((a, s) => a + s.fuelMass, 0); },

    // Nửa chiều dài tên lửa dọc theo phương bán kính (điểm thấp nhất chạm đất).
    extent(rk, body) {
      const dx = rk.x - body.x, dy = rk.y - body.y;
      const r = Math.hypot(dx, dy) || 1;
      const ux = dx / r, uy = dy / r;
      const c = Math.abs(Math.cos(rk.angle) * ux + Math.sin(rk.angle) * uy);
      const s = Math.sqrt(Math.max(0, 1 - c * c));
      const stagesLeft = rk.stages.length - rk.stageIndex;
      const len = RC.length * (stagesLeft >= 2 ? 1 : 0.6);
      return (len / 2) * c + (RC.width / 2) * s;
    },

    tiltDeg(rk, body) {
      const dx = rk.x - body.x, dy = rk.y - body.y;
      const r = Math.hypot(dx, dy) || 1;
      const c = (Math.cos(rk.angle) * dx + Math.sin(rk.angle) * dy) / r;
      return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
    },

    placeOnSurface(rk) {
      const b = rk.landedBody;
      const a = rk.landedAngle;
      rk.x = b.x + Math.cos(a) * (b.radius + RS.Rocket.extent(rk, b));
      rk.y = b.y + Math.sin(a) * (b.radius + RS.Rocket.extent(rk, b));
      rk.vx = b.vx; rk.vy = b.vy;
    },

    stage(rk) {
      if (rk.crashed) return false;
      if (rk.stageIndex >= rk.stages.length - 1) return false;
      rk.stageIndex++;
      rk.events.push({ type: 'stage', text: 'Đã tách ' + rk.stages[rk.stageIndex - 1].name });
      if (rk.landed) RS.Rocket.placeOnSurface(rk);
      return true;
    },

    // Gia tốc phi trọng lực (đẩy + cản) – dùng cho cảm giác G.
    nonGrav: { ax: 0, ay: 0 },

    accel(rk, bodies, x, y, vx, vy, out) {
      const g = RS.Physics.gravity(bodies, x, y, _g);
      let ax = g.ax, ay = g.ay;
      let nx = 0, ny = 0;
      const st = rk.stages[rk.stageIndex];
      if (st && rk.throttle > 0 && st.fuel > 0 && !rk.crashed) {
        const a = (st.thrust * rk.throttle) / RS.Rocket.mass(rk);
        nx += a * Math.cos(rk.angle);
        ny += a * Math.sin(rk.angle);
      }
      // Lực cản khí quyển (so với khí quyển chuyển động cùng thiên thể)
      rk._rho = 0;
      for (const b of bodies) {
        if (!b.atmosphere) continue;
        const h = RS.Planets.altitude(b, x, y);
        const rho = RS.Planets.density(b, h);
        if (rho <= 0) continue;
        rk._rho = Math.max(rk._rho, rho);
        const rvx = vx - b.vx, rvy = vy - b.vy;
        const v = Math.hypot(rvx, rvy);
        if (v < 1e-6) continue;
        const a = (0.5 * rho * v * v * RC.dragCd * RC.dragArea) / RS.Rocket.mass(rk);
        nx -= (a * rvx) / v;
        ny -= (a * rvy) / v;
      }
      RS.Rocket.nonGrav.ax = nx; RS.Rocket.nonGrav.ay = ny;
      out.ax = ax + nx; out.ay = ay + ny;
      return out;
    },

    // Một bước vật lý cố định dt. bodies đã được cập nhật tới thời điểm cuối bước.
    step(rk, bodies, dt, prevBodies) {
      if (rk.crashed) return;
      const R = RS.Rocket;

      if (rk.landed) {
        const b = rk.landedBody;
        R.placeOnSurface(rk);
        rk.gForce = 1;
        rk.heat = Math.max(0, rk.heat - dt);
        // Cất cánh khi lực đẩy hướng ra ngoài lớn hơn trọng lực
        const st = rk.stages[rk.stageIndex];
        if (st && rk.throttle > 0 && st.fuel > 0) {
          const a = (st.thrust * rk.throttle) / R.mass(rk);
          const outward = a * Math.cos(R.tiltDeg(rk, b) * Math.PI / 180);
          const gLoc = b.mu / ((b.radius + R.extent(rk, b)) ** 2);
          if (outward > gLoc * 1.001) {
            rk.landed = false;
            rk.airborneTime = 0;
            R.consumeFuel(rk, dt);
          }
        }
        return;
      }

      rk.airborneTime += dt;

      // Velocity Verlet
      R.accel(rk, prevBodies || bodies, rk.x, rk.y, rk.vx, rk.vy, _a0);
      const a0x = _a0.ax, a0y = _a0.ay;
      rk.x += rk.vx * dt + 0.5 * a0x * dt * dt;
      rk.y += rk.vy * dt + 0.5 * a0y * dt * dt;
      const nvx = rk.vx + 0.5 * a0x * dt, nvy = rk.vy + 0.5 * a0y * dt;
      R.accel(rk, bodies, rk.x, rk.y, nvx, nvy, _a1);
      rk.vx = nvx + 0.5 * _a1.ax * dt;
      rk.vy = nvy + 0.5 * _a1.ay * dt;

      R.consumeFuel(rk, dt);

      // G-force cảm nhận (lực đẩy + cản + phản lực mặt đất)
      const ng = R.nonGrav;
      rk.gForce = Math.hypot(ng.ax, ng.ay) / 9.80665;

      // Nhiệt khí quyển
      let flux = 0;
      for (const b of bodies) {
        if (!b.atmosphere) continue;
        const rho = RS.Planets.density(b, RS.Planets.altitude(b, rk.x, rk.y));
        if (rho <= 0) continue;
        const v = Math.hypot(rk.vx - b.vx, rk.vy - b.vy);
        flux = Math.max(flux, (rho * v * v * v) / C.hazards.heatNorm);
      }
      rk.heat += (flux - rk.heat) * Math.min(1, dt * 2);
      if (flux > C.hazards.heatFluxLimit) {
        rk.structure -= C.hazards.heatDamageRate * (flux - C.hazards.heatFluxLimit) * dt;
      }
      if (rk.gForce > C.hazards.maxG) {
        rk.structure -= C.hazards.gDamageRate * (rk.gForce - C.hazards.maxG) * dt;
      }
      if (rk.structure <= 0) { R.explode(rk, 'Cấu trúc bị phá hủy'); return; }

      // Va chạm bề mặt
      for (const b of bodies) {
        const d = Math.hypot(rk.x - b.x, rk.y - b.y);
        const ext = R.extent(rk, b);
        if (d < b.radius + ext) {
          R.contact(rk, b);
          return;
        }
      }
    },

    consumeFuel(rk, dt) {
      const st = rk.stages[rk.stageIndex];
      if (!st || rk.throttle <= 0 || st.fuel <= 0) return;
      const burn = (st.thrust * rk.throttle) / (st.isp * RC.g0);
      st.fuel = Math.max(0, st.fuel - burn * dt);
      if (st.fuel === 0) rk.events.push({ type: 'fuelout', text: st.name + ' đã hết nhiên liệu' });
    },

    contact(rk, b) {
      const L = C.landing;
      const rvx = rk.vx - b.vx, rvy = rk.vy - b.vy;
      const speed = Math.hypot(rvx, rvy);
      const tilt = RS.Rocket.tiltDeg(rk, b);
      const a = Math.atan2(rk.y - b.y, rk.x - b.x);

      let damage = 0;
      let explode = false;
      if (speed > L.destroySpeed) explode = true;
      else if (speed > L.safeSpeed) damage += (speed - L.safeSpeed) * L.damagePerMps;
      if (tilt > L.crashTiltDeg) explode = true;
      else if (tilt > L.safeTiltDeg) damage += (tilt - L.safeTiltDeg) * L.damagePerTiltDeg;
      // Rơi rất chậm nhưng nằm ngang: vẫn hỏng nhiều
      if (tilt > L.crashTiltDeg && speed < 3) { explode = false; damage += 50; }

      rk.structure -= damage;
      if (rk.structure <= 0) explode = true;
      if (explode) {
        // đặt lên bề mặt để vẽ vụ nổ đúng chỗ
        rk.x = b.x + Math.cos(a) * (b.radius + RS.Rocket.extent(rk, b));
        rk.y = b.y + Math.sin(a) * (b.radius + RS.Rocket.extent(rk, b));
        RS.Rocket.explode(rk, 'Va chạm với ' + b.name + ' ở ' + speed.toFixed(1) + ' m/s', { body: b.id, speed });
        return;
      }
      rk.landed = true;
      rk.landedBody = b;
      rk.landedAngle = a;
      rk.throttle = 0;
      RS.Rocket.placeOnSurface(rk);
      const safe = damage === 0;
      rk.events.push({
        type: 'land', body: b.id, safe, speed, tilt, damage,
        text: (safe ? 'Hạ cánh an toàn trên ' : 'Hạ cánh mạnh trên ') + b.name +
          ' (' + speed.toFixed(1) + ' m/s, nghiêng ' + tilt.toFixed(0) + '°)' +
          (damage > 0 ? ' – cấu trúc -' + damage.toFixed(0) + '%' : ''),
      });
    },

    explode(rk, reason, impact) {
      rk.crashed = true;
      rk.structure = 0;
      rk.throttle = 0;
      rk.events.push({ type: 'crash', text: reason, impact: impact || null });
    },

    // Dự đoán quỹ đạo: chỉ chịu trọng lực (bỏ qua lực đẩy và lực cản), thiên thể di chuyển theo quỹ đạo.
    // Lưu các điểm dưới dạng độ lệch so với thiên thể chi phối tại đúng thời điểm tương lai của từng điểm.
    predict(rk, bodies, t0) {
      const P = C.prediction;
      const points = [];
      let x = rk.x, y = rk.y, vx = rk.vx, vy = rk.vy;
      const sim = bodies.map((b) => ({ ...b }));
      const dt = P.dt;
      RS.Planets.update(sim, t0);
      const dom = RS.Planets.dominant(sim, x, y);
      const bodyIndex = sim.indexOf(dom);
      RS.Physics.gravity(sim, x, y, _g);
      let ax = _g.ax, ay = _g.ay;
      let distance = 0;
      function add(t, hit) {
        const ox = x - dom.x, oy = y - dom.y;
        const prev = points[points.length - 1];
        if (prev) distance += Math.hypot(ox - prev.x, oy - prev.y);
        points.push({ x: ox, y: oy, t, distance, hit });
      }
      add(0, false);
      for (let i = 0; i < P.steps; i++) {
        x += vx * dt + 0.5 * ax * dt * dt;
        y += vy * dt + 0.5 * ay * dt * dt;
        vx += 0.5 * ax * dt; vy += 0.5 * ay * dt;
        RS.Planets.update(sim, t0 + (i + 1) * dt);
        RS.Physics.gravity(sim, x, y, _g);
        ax = _g.ax; ay = _g.ay;
        vx += 0.5 * ax * dt; vy += 0.5 * ay * dt;
        let hit = false;
        for (const b of sim) {
          if (Math.hypot(x - b.x, y - b.y) < b.radius) { hit = true; break; }
        }
        add((i + 1) * dt, hit);
        if (hit) break;
      }
      return { t0, bodyIndex, bodyId: dom.id, points };
    },
  };

  const _g = { ax: 0, ay: 0 };
  const _a0 = { ax: 0, ay: 0 };
  const _a1 = { ax: 0, ay: 0 };
})();
