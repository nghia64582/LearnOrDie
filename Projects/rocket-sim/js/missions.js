// rocket-sim – danh mục nhiệm vụ, trạng thái bắt đầu, điều kiện thắng/thua, điểm số.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const T = () => RS.Terrain;
  const B = RS.Terrain.BIOME;
  const PI = Math.PI;

  // ---------- tiện ích ----------
  function body(game, id) { return RS.Planets.byId(game.bodies, id); }

  // Đặt phương tiện tại góc theta, độ cao alt (m) trên bề mặt, vận tốc tương đối (vt tiếp tuyến, vr hướng tâm ra ngoài).
  function place(game, b, theta, alt, vt, vr, heading, opts) {
    const rk = game.rocket;
    opts = opts || {};
    const sr = T().surfaceRadius(b, theta);
    const ext = opts.landed ? RS.Rocket.extent(rk, b) : 0;
    const r = sr + alt + ext;
    rk.x = b.x + Math.cos(theta) * r;
    rk.y = b.y + Math.sin(theta) * r;
    const tx = -Math.sin(theta), ty = Math.cos(theta);
    rk.vx = b.vx + tx * (vt || 0) + Math.cos(theta) * (vr || 0);
    rk.vy = b.vy + ty * (vt || 0) + Math.sin(theta) * (vr || 0);
    rk.angle = heading != null ? heading : theta;
    rk.landed = !!opts.landed;
    rk.landedBody = rk.landed ? b : null;
    rk.landedAngle = theta;
    rk.throttle = opts.throttle || 0;
    if (rk.landed) RS.Rocket.placeOnSurface(rk);
    rk.crashed = false;
    rk.structure = 100;
  }

  function setFuel(rk, frac) {
    for (const s of rk.stages) s.fuel = s.fuelMass * frac;
  }

  function addPad(b, theta, halfWidth, id, label) {
    const level = T().flatten(b, theta, halfWidth * 2, C.terrain.padBlend);
    const pad = { theta, half: halfWidth, id, label, level, body: b.id };
    b.terrain.pads.push(pad);
    return pad;
  }

  function surfaceDist(b, a1, a2) { return T().angleDiff(a2, a1) * b.radius; }

  function fuelFrac(rk) { return RS.Rocket.fuelTotal(rk) / Math.max(1, RS.Rocket.fuelTotalMax(rk)); }

  // Vị trí mục tiêu trên bề mặt / trên không (toạ độ thế giới)
  function targetPos(game, tg) {
    const b = body(game, tg.body);
    const th = tg.theta;
    const r = T().surfaceRadius(b, th) + (tg.alt || 0);
    return { x: b.x + Math.cos(th) * r, y: b.y + Math.sin(th) * r, b };
  }

  // ---------- chiến dịch (chuỗi nhiệm vụ cũ) ----------
  const CAMPAIGN = C.missions;

  // Bệ phóng chiến dịch: trên đồng cỏ / rừng, gần đỉnh để camera nhìn quen thuộc.
  function launchAngle(game) {
    const e = body(game, 'earth');
    return T().findAngle(e, 1.05, [B.GRASS, B.FOREST], [], 0);
  }

  // ---------- danh mục ----------
  const LIST = [
    {
      id: 'campaign', name: 'Chiến dịch', icon: '🚀', difficulty: 'Khó', vehicle: 'rocket',
      desc: 'Chuỗi nhiệm vụ gốc: bay qua 10 km, vào quỹ đạo Trái Đất, hạ cánh Mặt Trăng, Sao Hỏa rồi quay về.',
      campaign: true,
      setup(game, m) {
        const e = body(game, 'earth');
        const th = launchAngle(game);
        addPad(e, th, 40, 'launch', 'Bệ phóng');
        place(game, e, th, 0, 0, 0, th, { landed: true });
        m.campaign = RS.Missions.campaignCreate();
      },
      objective(game, m) {
        const cur = CAMPAIGN[m.campaign.index];
        return cur ? cur.text : 'Hoàn thành tất cả nhiệm vụ! 🎉';
      },
    },
    {
      id: 'alt10', name: 'Vượt 10 km', icon: '📈', difficulty: 'Dễ', vehicle: 'rocket',
      desc: 'Phóng từ bệ và bay lên qua độ cao 10 km so với mặt đất.',
      setup(game, m) {
        const e = body(game, 'earth');
        const th = launchAngle(game);
        addPad(e, th, 40, 'launch', 'Bệ phóng');
        place(game, e, th, 0, 0, 0, th, { landed: true });
      },
      objective() { return 'Bay lên qua độ cao 10 km'; },
      update(game, m) {
        const e = body(game, 'earth');
        if (T().altitude(e, game.rocket.x, game.rocket.y) >= 10000) {
          const f = fuelFrac(game.rocket);
          return { success: true, stars: f > 0.55 ? 3 : f > 0.4 ? 2 : 1, text: 'Đã vượt 10 km!' };
        }
        return null;
      },
    },
    {
      id: 'orbit', name: 'Vào quỹ đạo Trái Đất', icon: '🛰', difficulty: 'Trung bình', vehicle: 'rocket',
      desc: 'Đưa tên lửa vào quỹ đạo ổn định quanh Trái Đất: điểm gần nhất phải cao hơn khí quyển (12 km).',
      setup(game, m) {
        const e = body(game, 'earth');
        const th = launchAngle(game);
        addPad(e, th, 40, 'launch', 'Bệ phóng');
        place(game, e, th, 0, 0, 0, th, { landed: true });
      },
      objective() { return 'Vào quỹ đạo: Pe và độ cao đều trên 12 km'; },
      update(game, m) {
        const rk = game.rocket, e = body(game, 'earth');
        if (rk.landed) return null;
        if (RS.Planets.dominant(game.bodies, rk.x, rk.y).id !== 'earth') return null;
        const el = RS.Physics.orbitElements(e, rk.x, rk.y, rk.vx, rk.vy);
        const alt = T().altitude(e, rk.x, rk.y);
        if (el.bound && el.rp - e.radius > e.atmosphere.height && alt > e.atmosphere.height) {
          const f = fuelFrac(rk);
          return { success: true, stars: f > 0.25 ? 3 : f > 0.1 ? 2 : 1, text: 'Đã vào quỹ đạo Trái Đất!' };
        }
        return null;
      },
    },
  ];

  // Hạ cánh khẩn cấp
  function emergency(id, bodyId, name, alt, vr, fuel, diff, desc) {
    return {
      id, name, icon: '🛬', difficulty: diff, vehicle: 'lander', desc,
      setup(game, m) {
        const b = body(game, bodyId);
        const land = bodyId === 'earth' ? [B.GRASS, B.FOREST, B.DESERT, B.ICE] : [B.ROCK, B.MARIA, B.DUNE, B.ICE];
        const padTh = T().findAngle(b, bodyId === 'earth' ? 1.25 : 1.4, land, [], 0);
        m.pad = addPad(b, padTh, 45, 'pad', 'Bãi đáp');
        const startTh = padTh + 1800 / b.radius;
        place(game, b, startTh, alt, -12, vr, padTh - 0.35, {});
        setFuel(game.rocket, fuel);
        m.padDist0 = 1800;
      },
      objective(game, m) { return 'Hãm tốc độ và hạ cánh êm xuống bãi đáp (vạch vàng)'; },
      info(game, m) {
        const rk = game.rocket, b = body(game, bodyId);
        const th = Math.atan2(rk.y - b.y, rk.x - b.x);
        return [['Cách bãi đáp', RS.fmtDist(surfaceDist(b, th, m.pad.theta))]];
      },
      onLand(game, m, ev) {
        if (ev.body !== bodyId) return { fail: true, text: 'Hạ cánh nhầm thiên thể' };
        const b = body(game, bodyId);
        const d = Math.abs(surfaceDist(b, ev.angle, m.pad.theta));
        const onPad = d <= m.pad.half + 6;
        if (!ev.safe) {
          return { success: true, partial: true, stars: 1, text: 'Hạ cánh mạnh (' + RS.fmtSpeed(ev.speed) + ')' + (onPad ? ' trên bãi đáp' : ', cách bãi ' + RS.fmtDist(d)) };
        }
        if (onPad) {
          const stars = ev.speed < 4 && fuelFrac(game.rocket) > 0.15 ? 3 : ev.speed < 7 ? 2 : 2;
          return { success: true, stars, text: 'Hạ cánh êm trên bãi đáp (' + RS.fmtSpeed(ev.speed) + ')' };
        }
        return { success: true, partial: true, stars: 1, text: 'Hạ cánh an toàn nhưng ngoài bãi đáp, cách ' + RS.fmtDist(d) };
      },
    };
  }
  LIST.push(emergency('emergency-earth', 'earth', 'Hạ cánh khẩn cấp – Trái Đất', 3200, -95, 0.45, 'Trung bình',
    'Tàu đổ bộ đang rơi nhanh từ 3.2 km với ít nhiên liệu. Hãm lại và đáp êm xuống bãi đáp.'));
  LIST.push(emergency('emergency-moon', 'moon', 'Hạ cánh khẩn cấp – Mặt Trăng', 4000, -70, 0.5, 'Khó',
    'Không có khí quyển: phải tự hãm bằng động cơ (suicide burn) và đáp xuống bãi đáp trên Mặt Trăng.'));
  LIST.push(emergency('emergency-mars', 'mars', 'Hạ cánh khẩn cấp – Sao Hỏa', 3800, -110, 0.5, 'Khó',
    'Khí quyển Sao Hỏa mỏng, tàu rơi nhanh từ 3.8 km. Hãm bằng động cơ và đáp xuống bãi đáp.'));

  // Tên lửa tấn công mục tiêu cố định
  LIST.push({
    id: 'strike-static', name: 'Tấn công mục tiêu cố định', icon: '🎯', difficulty: 'Dễ', vehicle: 'missile', missile: true,
    desc: 'Điều khiển tên lửa phóng từ mặt đất, bay theo đường vòng cung và đánh trúng boong-ke cách khoảng 9 km.',
    hitRadius: 45,
    setup(game, m) {
      const e = body(game, 'earth');
      const base = T().findAngle(e, 1.2, [B.GRASS, B.DESERT, B.FOREST, B.ICE], [], 0);
      addPad(e, base, 25, 'launch', 'Bệ phóng');
      const dir = 1;
      let tgt = base + dir * 9000 / e.radius;
      // mục tiêu phải trên đất liền
      if (T().isSea(e, tgt)) tgt = T().findAngle(e, tgt, [B.GRASS, B.DESERT, B.FOREST, B.ICE], [base], 3000);
      T().flatten(e, tgt, 120, 150);
      m.targets = [{ body: 'earth', theta: tgt, alt: 0, kind: 'bunker', alive: true, label: 'Boong-ke' }];
      m.base = base;
      place(game, e, base, 0, 0, 0, base + (tgt > base ? -0.42 : 0.42), { landed: true });
    },
    objective() { return 'Phóng tên lửa và đánh trúng boong-ke (Z để phóng, A/D để lái)'; },
    info(game, m) { return missileInfo(game, m); },
    onMissileImpact(game, m, ev) { return strikeResult(game, m, ev, 80); },
  });

  // Mục tiêu di động: tàu trên biển
  LIST.push({
    id: 'strike-moving', name: 'Tấn công mục tiêu di động', icon: '🚢', difficulty: 'Trung bình', vehicle: 'missile', missile: true, lead: true,
    desc: 'Một tàu chiến đang chạy trên biển. Phải ngắm đón đầu vì tên lửa bay mất vài chục giây.',
    setup(game, m) {
      const e = body(game, 'earth');
      const sea = T().findAngle(e, 0.6, [B.SEA], [], 0);
      // bệ phóng trên bờ gần biển
      let base = T().findAngle(e, sea + 5000 / e.radius, [B.GRASS, B.DESERT, B.FOREST, B.ICE], [], 0);
      addPad(e, base, 25, 'launch', 'Bệ phóng');
      const shipTh = sea;
      m.targets = [{ body: 'earth', theta: shipTh, alt: 0, kind: 'ship', alive: true, speed: 14, label: 'Tàu chiến', dir: Math.sign(T().angleDiff(base, shipTh)) || 1 }];
      m.base = base;
      const toward = Math.sign(T().angleDiff(shipTh, base)) || 1;
      place(game, e, base, 0, 0, 0, base + (toward > 0 ? -0.45 : 0.45), { landed: true });
    },
    objective() { return 'Đánh trúng tàu chiến đang di chuyển (ngắm đón đầu theo dấu ◇)'; },
    info(game, m) { return missileInfo(game, m); },
    onMissileImpact(game, m, ev) { return strikeResult(game, m, ev, 55); },
  });

  // Mục tiêu bay: máy bay
  LIST.push({
    id: 'strike-air', name: 'Hạ máy bay địch', icon: '✈', difficulty: 'Khó', vehicle: 'missile', missile: true, lead: true,
    desc: 'Máy bay bay thấp ở độ cao khoảng 1.5 km. Tên lửa phát nổ khi tới gần máy bay.',
    proximity: 70,
    setup(game, m) {
      const e = body(game, 'earth');
      const base = T().findAngle(e, 1.9, [B.GRASS, B.DESERT, B.FOREST, B.ICE], [], 0);
      addPad(e, base, 25, 'launch', 'Bệ phóng');
      m.targets = [{ body: 'earth', theta: base + 7000 / e.radius, alt: 1500, kind: 'plane', alive: true, speed: 90, dir: -1, label: 'Máy bay' }];
      m.base = base;
      place(game, e, base, 0, 0, 0, base + 0.5, { landed: true });
    },
    objective() { return 'Phóng tên lửa và cho nổ gần máy bay (trong vòng 70 m)'; },
    info(game, m) { return missileInfo(game, m); },
    onMissileImpact(game, m, ev) {
      return { fail: true, text: 'Tên lửa rơi mà không trúng máy bay' };
    },
  });

  // Đánh chặn
  LIST.push({
    id: 'intercept', name: 'Đánh chặn', icon: '🛡', difficulty: 'Khó', vehicle: 'interceptor', missile: true, lead: true,
    desc: 'Một vật thể đạn đạo đang lao vào thành phố. Phóng tên lửa đánh chặn để phá hủy nó trước khi nó rơi xuống.',
    proximity: 120,
    setup(game, m) {
      const e = body(game, 'earth');
      const city = T().findAngle(e, 1.45, [B.GRASS, B.FOREST, B.DESERT], [], 0);
      T().flatten(e, city, 900, 300);
      m.city = { body: 'earth', theta: city };
      const base = city - 1500 / e.radius;
      addPad(e, base, 25, 'launch', 'Bệ phóng');
      // vật thể đến từ bên phải, từ độ cao ~22 km, cách ~30 km
      const inc = { body: 'earth', theta: city + 20000 / e.radius, alt: 16000, kind: 'incoming', alive: true, label: 'Vật thể lạ' };
      const p = targetPos(game, inc);
      const cp = targetPos(game, { body: 'earth', theta: city, alt: 0 });
      const dx = cp.x - p.x, dy = cp.y - p.y, d = Math.hypot(dx, dy);
      const sp = 300;
      inc.x = p.x; inc.y = p.y;
      inc.vx = e.vx + dx / d * sp; inc.vy = e.vy + dy / d * sp;
      m.incoming = inc;
      m.targets = [];
      place(game, e, base, 0, 0, 0, base - 0.3, { landed: true });
    },
    objective() { return 'Đánh chặn vật thể đạn đạo trước khi nó rơi trúng thành phố'; },
    info(game, m) {
      const inc = m.incoming;
      if (!inc || !inc.alive) return [];
      const e = body(game, 'earth');
      return [['Vật thể cách mặt đất', RS.fmtDist(Math.max(0, T().altitude(e, inc.x, inc.y)))]];
    },
    onMissileImpact(game, m, ev) { return { fail: true, text: 'Tên lửa đánh chặn rơi mà không trúng mục tiêu' }; },
  });

  // Quỹ đạo chính xác
  LIST.push({
    id: 'precise-orbit', name: 'Quỹ đạo chính xác 30 km', icon: '⭕', difficulty: 'Khó', vehicle: 'rocket',
    desc: 'Vào quỹ đạo gần tròn ở độ cao 30 km: cả Pe và Ap nằm trong khoảng 27–33 km.',
    setup(game, m) {
      const e = body(game, 'earth');
      const th = launchAngle(game);
      addPad(e, th, 40, 'launch', 'Bệ phóng');
      place(game, e, th, 0, 0, 0, th, { landed: true });
    },
    objective() { return 'Đạt quỹ đạo với Pe và Ap trong khoảng 27–33 km'; },
    info(game, m) {
      const rk = game.rocket, e = body(game, 'earth');
      if (rk.landed) return [];
      const el = RS.Physics.orbitElements(e, rk.x, rk.y, rk.vx, rk.vy);
      return [['Sai số Pe', RS.fmtDist(el.rp - e.radius - 30000)], ['Sai số Ap', el.bound ? RS.fmtDist(el.ra - e.radius - 30000) : '—']];
    },
    update(game, m) {
      const rk = game.rocket, e = body(game, 'earth');
      if (rk.landed || rk.throttle > 0 || RS.Rocket.actualThrottle(rk) > 0.001) { m.hold = 0; return null; }
      if (RS.Planets.dominant(game.bodies, rk.x, rk.y).id !== 'earth') return null;
      const el = RS.Physics.orbitElements(e, rk.x, rk.y, rk.vx, rk.vy);
      const pe = el.rp - e.radius, ap = el.ra - e.radius;
      const ok = el.bound && pe >= 27000 && pe <= 33000 && ap >= 27000 && ap <= 33000;
      m.hold = ok ? (m.hold || 0) + C.dt : 0;
      if (m.hold > 5) {
        const err = Math.max(Math.abs(pe - 30000), Math.abs(ap - 30000));
        return { success: true, stars: err < 1000 ? 3 : err < 2000 ? 2 : 1, text: 'Quỹ đạo chính xác: Pe ' + RS.fmtDist(pe) + ', Ap ' + RS.fmtDist(ap) };
      }
      return null;
    },
  });

  // Ghép nối trạm vũ trụ
  LIST.push({
    id: 'rendezvous', name: 'Ghép nối trạm vũ trụ', icon: '🔗', difficulty: 'Trung bình', vehicle: 'rocket',
    desc: 'Xuất phát trên quỹ đạo 40 km, tiếp cận trạm vũ trụ phía trước: lại gần dưới 150 m với vận tốc tương đối dưới 4 m/s.',
    setup(game, m) {
      const e = body(game, 'earth');
      const r = e.radius + 40000;
      const v = Math.sqrt(e.mu / r);
      const th = PI / 2;
      place(game, e, th, 40000, v, 0, 0, {});
      setFuel(game.rocket, 0.35);
      game.rocket.stageIndex = 1;
      m.station = { body: 'earth', r, theta0: th + 6000 / r, w: v / r };
    },
    objective() { return 'Tiếp cận trạm vũ trụ: khoảng cách < 150 m và vận tốc tương đối < 4 m/s'; },
    stationPos(game, m) {
      const e = body(game, 'earth');
      const s = m.station;
      const th = s.theta0 + s.w * game.simTime;
      return { x: e.x + Math.cos(th) * s.r, y: e.y + Math.sin(th) * s.r, vx: e.vx - Math.sin(th) * s.r * s.w, vy: e.vy + Math.cos(th) * s.r * s.w, theta: th };
    },
    info(game, m) {
      const sp = LIST.find((x) => x.id === 'rendezvous').stationPos(game, m);
      const rk = game.rocket;
      return [['Cách trạm', RS.fmtDist(Math.hypot(sp.x - rk.x, sp.y - rk.y))], ['Vận tốc tương đối', RS.fmtSpeed(Math.hypot(sp.vx - rk.vx, sp.vy - rk.vy))]];
    },
    update(game, m) {
      const sp = LIST.find((x) => x.id === 'rendezvous').stationPos(game, m);
      const rk = game.rocket;
      const d = Math.hypot(sp.x - rk.x, sp.y - rk.y);
      const rv = Math.hypot(sp.vx - rk.vx, sp.vy - rk.vy);
      if (d < 150 && rv < 4) {
        m.hold = (m.hold || 0) + C.dt;
        if (m.hold > 2) return { success: true, stars: d < 60 && rv < 1.5 ? 3 : 2, text: 'Ghép nối thành công! Cách ' + RS.fmtDist(d) + ', ' + RS.fmtSpeed(rv) };
      } else m.hold = 0;
      if (d < 150 && rv > 25) return { fail: true, text: 'Va chạm mạnh với trạm vũ trụ (' + RS.fmtSpeed(rv) + ')' };
      return null;
    },
  });

  // Nhảy giữa hai bệ trên Mặt Trăng
  LIST.push({
    id: 'moon-hop', name: 'Nhảy giữa hai bệ Mặt Trăng', icon: '🌙', difficulty: 'Trung bình', vehicle: 'lander',
    desc: 'Tàu đổ bộ đang ở bệ A trên Mặt Trăng. Bay một đoạn ngắn và hạ cánh êm xuống bệ B cách khoảng 3 km.',
    setup(game, m) {
      const mo = body(game, 'moon');
      const a = T().findAngle(mo, 1.3, [B.ROCK, B.MARIA], [], 0);
      m.padA = addPad(mo, a, 30, 'A', 'Bệ A');
      const bth = a - 3000 / mo.radius;
      m.padB = addPad(mo, bth, 30, 'B', 'Bệ B');
      place(game, mo, a, 0, 0, 0, a, { landed: true });
      setFuel(game.rocket, 0.6);
    },
    objective(game, m) { return m.reached ? 'Hạ cánh êm xuống bệ B' : 'Cất cánh từ bệ A và bay sang bệ B'; },
    info(game, m) {
      const rk = game.rocket, mo = body(game, 'moon');
      const th = Math.atan2(rk.y - mo.y, rk.x - mo.x);
      return [['Cách bệ B', RS.fmtDist(surfaceDist(mo, th, m.padB.theta))]];
    },
    update(game, m) { if (!game.rocket.landed) m.reached = true; return null; },
    onLand(game, m, ev) {
      if (!m.reached) return null;
      if (ev.body !== 'moon') return { fail: true, text: 'Hạ cánh nhầm thiên thể' };
      const mo = body(game, 'moon');
      const d = Math.abs(surfaceDist(mo, ev.angle, m.padB.theta));
      if (d <= m.padB.half + 6) {
        if (!ev.safe) return { success: true, partial: true, stars: 1, text: 'Đáp xuống bệ B nhưng hơi mạnh (' + RS.fmtSpeed(ev.speed) + ')' };
        return { success: true, stars: ev.speed < 3 ? 3 : 2, text: 'Đáp êm xuống bệ B (' + RS.fmtSpeed(ev.speed) + ')' };
      }
      if (Math.abs(surfaceDist(mo, ev.angle, m.padA.theta)) <= m.padA.half + 6) { m.reached = false; return null; }
      return { success: true, partial: true, stars: 1, text: 'Hạ cánh ngoài bệ B, cách ' + RS.fmtDist(d) };
    },
  });

  // Đưa hàng lên quỹ đạo Mặt Trăng
  LIST.push({
    id: 'moon-orbit', name: 'Đưa hàng lên quỹ đạo Mặt Trăng', icon: '📦', difficulty: 'Khó', vehicle: 'rocket',
    desc: 'Xuất phát từ bệ phóng Trái Đất, bay tới và vào quỹ đạo quanh Mặt Trăng (Pe trên 3 km, bị Mặt Trăng giữ).',
    setup(game, m) {
      const e = body(game, 'earth');
      const th = launchAngle(game);
      addPad(e, th, 40, 'launch', 'Bệ phóng');
      place(game, e, th, 0, 0, 0, th, { landed: true });
    },
    objective() { return 'Vào quỹ đạo quanh Mặt Trăng (Pe > 3 km, quỹ đạo kín quanh Mặt Trăng)'; },
    update(game, m) {
      const rk = game.rocket, mo = body(game, 'moon');
      if (rk.landed) return null;
      if (RS.Planets.dominant(game.bodies, rk.x, rk.y).id !== 'moon') return null;
      const el = RS.Physics.orbitElements(mo, rk.x, rk.y, rk.vx, rk.vy);
      if (el.bound && el.rp - mo.radius > 3000 && el.ra - mo.radius < 60000) {
        const f = fuelFrac(rk);
        return { success: true, stars: f > 0.2 ? 3 : f > 0.08 ? 2 : 1, text: 'Đã vào quỹ đạo Mặt Trăng!' };
      }
      return null;
    },
  });

  // Hạ cánh Mặt Trăng từ quỹ đạo thấp
  LIST.push({
    id: 'moon-land', name: 'Hạ cánh từ quỹ đạo Mặt Trăng', icon: '🌑', difficulty: 'Trung bình', vehicle: 'lander',
    desc: 'Tàu đổ bộ đang bay trên quỹ đạo thấp quanh Mặt Trăng. Hãm tốc độ và hạ cánh an toàn trên mặt đất bằng phẳng.',
    setup(game, m) {
      const mo = body(game, 'moon');
      const r = mo.radius + 8000;
      const v = Math.sqrt(mo.mu / r);
      place(game, mo, PI / 2, 8000, -v, 0, PI, {});
      setFuel(game.rocket, 0.8);
    },
    objective() { return 'Hạ cánh an toàn trên bề mặt Mặt Trăng'; },
    onLand(game, m, ev) {
      if (ev.body !== 'moon') return { fail: true, text: 'Hạ cánh nhầm thiên thể' };
      if (!ev.safe) return { success: true, partial: true, stars: 1, text: 'Hạ cánh mạnh (' + RS.fmtSpeed(ev.speed) + ')' };
      return { success: true, stars: ev.speed < 3 ? 3 : 2, text: 'Hạ cánh an toàn trên Mặt Trăng (' + RS.fmtSpeed(ev.speed) + ')' };
    },
  });

  function missileInfo(game, m) {
    const rk = game.rocket;
    const tg = m.targets && m.targets[0];
    if (!tg) return [];
    const tp = targetPos(game, tg);
    const d = Math.hypot(tp.x - rk.x, tp.y - rk.y);
    const rows = [['Cách mục tiêu', RS.fmtDist(d)]];
    if (tg.speed) rows.push(['Tốc độ mục tiêu', RS.fmtSpeed(tg.speed)]);
    return rows;
  }

  function strikeResult(game, m, ev, radius) {
    const tg = m.targets[0];
    const b = body(game, tg.body);
    const rk = game.rocket;
    const tp = targetPos(game, tg);
    const d = Math.hypot(tp.x - rk.x, tp.y - rk.y);
    m.missDistance = d;
    if (d <= radius) {
      tg.alive = false;
      tg.destroyed = true;
      return { success: true, stars: d < radius * 0.3 ? 3 : d < radius * 0.65 ? 2 : 1, text: 'Trúng mục tiêu! Sai số ' + RS.fmtDist(d), hitTarget: tg };
    }
    return { fail: true, text: 'Trượt mục tiêu ' + RS.fmtDist(d) };
  }

  // ---------- tiến trình lưu ----------
  const KEY = 'rocket-sim-progress-v1';
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveProgress(p) {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* file:// có thể chặn */ }
  }

  RS.Missions = {
    list: LIST,
    targetPos,
    surfaceDist,
    byId(id) { return LIST.find((x) => x.id === id) || LIST[0]; },

    progress: loadProgress(),
    record(id, res) {
      const p = RS.Missions.progress;
      const old = p[id] || { stars: 0, done: false };
      const hasScore = res.score && Number.isFinite(res.score.total);
      const hadBest = Number.isFinite(old.bestScore);
      let stars = Math.max(old.stars || 0, res.stars || 0);
      let bestScore = hadBest ? old.bestScore : undefined;
      if (hasScore) {
        const better = !hadBest || res.score.total > old.bestScore;
        if (better) { bestScore = res.score.total; stars = res.stars || 0; }
        else stars = old.stars || 0;
        res.score.best = bestScore;
        res.score.isBest = better;
      }
      p[id] = { done: old.done || !res.partial, stars, partial: !((old.done) || !res.partial) };
      if (Number.isFinite(bestScore)) p[id].bestScore = bestScore;
      saveProgress(p);
    },

    campaignCreate() { return { index: 0, done: [], leftEarth: false, visitedMars: false }; },

    // Tạo trạng thái nhiệm vụ và đặt phương tiện.
    create(game, id) {
      const def = RS.Missions.byId(id);
      RS.Terrain.clearFlats(game.bodies);
      const m = { id: def.id, def, time: 0, status: 'active', result: null, targets: [], hold: 0 };
      def.setup(game, m);
      RS.Rocket.syncDef(game.rocket);
      RS.Scoring.init(game, m);
      return m;
    },

    finish(game, m, res) {
      if (m.status !== 'active') return null;
      m.status = res.fail ? 'fail' : 'success';
      m.result = res;
      res.score = RS.Scoring.evaluate(game, m, res);
      res.stars = res.score.stars;
      if (!res.fail) RS.Missions.record(m.id, res);
      else {
        const old = RS.Missions.progress[m.id];
        if (old && Number.isFinite(old.bestScore)) res.score.best = old.bestScore;
      }
      return res;
    },

    // Mỗi bước vật lý. Trả về kết quả nếu kết thúc.
    update(game, dt) {
      const m = game.mission;
      if (!m || m.status !== 'active') return null;
      const rk = game.rocket;
      m.time += dt;
      updateMovers(game, m, dt);
      if (m.def.campaign) {
        const done = campaignUpdate(m.campaign, rk, game.bodies);
        if (done) m.lastCampaign = done;
        if (m.campaign.index >= CAMPAIGN.length) {
          return RS.Missions.finish(game, m, { success: true, stars: 3, text: 'Hoàn thành chiến dịch!' });
        }
        return null;
      }
      // tên lửa bay gần mục tiêu trên không / vật thể đánh chặn
      if (m.def.proximity && !rk.crashed) {
        const objs = [];
        for (const t of m.targets) if (t.alive && t.alt > 0) objs.push(t);
        if (m.incoming && m.incoming.alive) objs.push(m.incoming);
        for (const t of objs) {
          const tp = t.kind === 'incoming' ? t : targetPos(game, t);
          const d = Math.hypot(tp.x - rk.x, tp.y - rk.y);
          if (d <= m.def.proximity && !rk.landed) {
            m.missDistance = d;
            t.alive = false; t.destroyed = true;
            RS.Rocket.cutEngine(rk);
            const speed = Math.hypot(rk.vx, rk.vy);
            RS.Rocket.explode(rk, 'Đánh trúng ' + t.label, { body: RS.Planets.dominant(game.bodies, rk.x, rk.y).id, speed: Math.max(60, speed * 0.3), air: true });
            return RS.Missions.finish(game, m, { success: true, stars: d < m.def.proximity * 0.35 ? 3 : 2, text: 'Đánh trúng ' + t.label + '! (cách ' + RS.fmtDist(d) + ')', airburst: true });
          }
        }
      }
      if (m.incoming && !m.incoming.alive && m.incoming.hitCity) {
        return RS.Missions.finish(game, m, { fail: true, text: 'Vật thể đạn đạo đã rơi trúng thành phố' });
      }
      if (m.def.timeLimit && m.time > m.def.timeLimit) return RS.Missions.finish(game, m, { fail: true, text: 'Hết thời gian' });
      if (m.def.update) {
        const r = m.def.update(game, m);
        if (r) return RS.Missions.finish(game, m, r);
      }
      return null;
    },

    onLand(game, ev) {
      const m = game.mission;
      if (!m || m.status !== 'active') return null;
      if (m.def.campaign) { campaignLand(m.campaign, ev); return null; }
      RS.Scoring.recordLanding(game, m, ev);
      if (m.def.onLand) {
        const r = m.def.onLand(game, m, ev);
        if (r) return RS.Missions.finish(game, m, r);
      }
      return null;
    },

    onCrash(game, ev) {
      const m = game.mission;
      if (!m || m.status !== 'active') return null;
      RS.Scoring.recordImpact(game, m, ev);
      const impact = ev.impact || {};
      if (m.def.onMissileImpact && impact.missile) {
        const r = m.def.onMissileImpact(game, m, ev);
        if (r) return RS.Missions.finish(game, m, r);
      }
      return RS.Missions.finish(game, m, { fail: true, text: ev.text });
    },
  };

  function updateMovers(game, m, dt) {
    for (const t of m.targets || []) {
      if (!t.speed || !t.alive) continue;
      const b = body(game, t.body);
      t.theta += (t.dir * t.speed * dt) / (b.radius + (t.alt || 0));
      if (t.kind === 'ship') {
        // quay đầu khi tới bờ
        const ahead = t.theta + t.dir * 400 / b.radius;
        if (!T().isSea(b, ahead)) t.dir *= -1;
      }
    }
    const inc = m.incoming;
    if (inc && inc.alive) {
      const e = body(game, 'earth');
      // tích phân trọng lực đơn giản
      const g = { ax: 0, ay: 0 };
      RS.Physics.gravity(game.bodies, inc.x, inc.y, g);
      inc.vx += g.ax * dt; inc.vy += g.ay * dt;
      inc.x += inc.vx * dt; inc.y += inc.vy * dt;
      if (T().altitude(e, inc.x, inc.y) <= 0) {
        inc.alive = false;
        inc.hitCity = true;
        inc.angle = Math.atan2(inc.y - e.y, inc.x - e.x);
        const hit = T().surfacePoint(e, inc.angle);
        inc.x = hit.x; inc.y = hit.y;
        inc.vx = e.vx; inc.vy = e.vy;
      }
    }
  }

  // ---- logic chiến dịch cũ ----
  function campaignUpdate(m, rk, bodies) {
    const cur = CAMPAIGN[m.index];
    if (!cur || rk.crashed) return null;
    const earth = RS.Planets.byId(bodies, 'earth');
    const altE = RS.Planets.altitude(earth, rk.x, rk.y);
    if (altE > 20000 || (rk.landedBody && rk.landed && rk.landedBody.id !== 'earth')) m.leftEarth = true;
    let complete = false;
    if (cur.id === 'alt10') complete = altE >= 10000;
    else if (cur.id === 'orbit') {
      if (!rk.landed && RS.Planets.dominant(bodies, rk.x, rk.y).id === 'earth') {
        const el = RS.Physics.orbitElements(earth, rk.x, rk.y, rk.vx, rk.vy);
        complete = el.bound && el.rp - earth.radius > earth.atmosphere.height && altE > earth.atmosphere.height;
      }
    }
    if (!complete) return null;
    const done = CAMPAIGN[m.index];
    m.done.push(done.id);
    m.index++;
    return done;
  }

  function campaignLand(m, ev) {
    const cur = CAMPAIGN[m.index];
    if (!cur) return null;
    if (ev.body === 'mars') m.visitedMars = true;
    const gameMission = RS.game && RS.game.mission;
    let ok = false;
    if (cur.id === 'moon' && ev.body === 'moon' && ev.safe) ok = true;
    if (cur.id === 'mars' && ev.body === 'mars' && ev.safe) ok = true;
    if (cur.id === 'return' && ev.body === 'earth' && ev.safe && m.visitedMars) ok = true;
    if (!ok) return null;
    if (gameMission && gameMission.campaign === m) RS.Scoring.recordLanding(RS.game, gameMission, ev);
    const done = CAMPAIGN[m.index];
    m.done.push(done.id);
    m.index++;
    m.justDone = done;
    return done;
  }
  RS.Missions.campaignLand = campaignLand;
})();
