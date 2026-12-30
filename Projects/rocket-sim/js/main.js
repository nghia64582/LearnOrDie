// rocket-sim – vòng lặp chính, trạng thái game, camera, tua thời gian.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const game = (RS.game = {
    state: 'menu', // menu | playing | paused | crashed
    bodies: null,
    rocket: null,
    missions: null,
    mission: null,
    missionId: 'campaign',
    resultDelay: 0,
    trailAcc: 0,
    simTime: 0,
    warpIndex: 0,
    warp: 1,
    warpLimited: false,
    mapMode: false,
    cam: { x: 0, y: 0, zoom: C.camera.startZoom, targetZoom: C.camera.startZoom },
    prediction: null,
    acc: 0,
    toastTimer: 0,
    landedMsgTimer: 0,
  });

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  let particleDt = 0;
  let crashAnchor = null;
  let pausedFrom = 'playing';

  function flushParticles() {
    const dt = particleDt;
    particleDt = 0;
    if (dt > 0) RS.Particles.update(game, dt);
  }

  function reset(missionId) {
    if (missionId) game.missionId = missionId;
    const def = RS.Missions.byId(game.missionId);
    game.bodies = RS.Planets.create();
    RS.Planets.update(game.bodies, 0);
    game.rocket = RS.Rocket.create(game.bodies, def.vehicle);
    game.mission = RS.Missions.create(game, def.id);
    game.missions = game.mission;
    game.resultDelay = 0;
    game.simTime = 0;
    game.warpIndex = 0;
    game.warp = 1;
    game.mapMode = false;
    game.acc = 0;
    game.cam.x = game.rocket.x;
    game.cam.y = game.rocket.y;
    game.cam.zoom = game.cam.targetZoom = C.camera.startZoom;
    game.prediction = null;
    particleDt = 0;
    crashAnchor = null;
    pausedFrom = 'playing';
    game.crashDelay = 0;
    game.crashWarpControl = false;
    game.warpLimited = false;
    RS.Particles.clear();
    hide('crash');
    hide('result');
    hide('landed');
    // camera nhìn gần mặt đất cho nhiệm vụ tên lửa / hạ cánh
    if (def.vehicle !== 'rocket') game.cam.zoom = game.cam.targetZoom = def.missile ? 0.35 : 0.5;
    if (def.id === 'rendezvous' || def.id === 'moon-land') game.cam.zoom = game.cam.targetZoom = 0.08;
  }

  function buildMenu() {
    const box = document.getElementById('mission-cards');
    const prog = RS.Missions.progress || {};
    box.innerHTML = RS.Missions.list.map((d) => {
      const pr = prog[d.id] || {};
      const stars = '★★★'.slice(0, pr.stars || 0) + '☆☆☆'.slice(0, 3 - (pr.stars || 0));
      const dl = d.difficulty === 'Dễ' ? 1 : d.difficulty === 'Khó' ? 3 : 2;
      return '<button class="card' + (d.campaign ? ' campaign' : '') + '" data-id="' + d.id + '">' +
        '<div class="cname">' + d.icon + ' ' + d.name + (pr.done ? ' ✔' : pr.stars ? ' ◐' : '') + '</div>' +
        '<div class="cdesc">' + d.desc + '</div>' +
        '<div class="cmeta"><span class="diff-' + dl + '">' + d.difficulty + '</span><span class="stars">' + stars + '</span></div>' +
        '</button>';
    }).join('');
    box.querySelectorAll('.card').forEach((el) => el.addEventListener('click', () => startMission(el.dataset.id)));
  }

  function startMission(id) {
    reset(id);
    game.state = 'playing';
    hide('start'); hide('pause'); hide('crash'); hide('result');
  }

  function toMenu() {
    game.state = 'menu';
    hide('pause'); hide('crash'); hide('result');
    buildMenu();
    show('start');
  }

  const show = (id) => document.getElementById(id).classList.remove('hidden');
  const hide = (id) => document.getElementById(id).classList.add('hidden');

  function start() {
    if (game.state === 'menu') startMission(game.missionId || 'campaign');
    else if (game.state === 'crashed' || game.state === 'success') { reset(); game.state = 'playing'; hide('crash'); hide('result'); }
  }

  function restart() {
    reset();
    if (game.state !== 'menu') { game.state = 'playing'; hide('start'); }
    hide('pause'); hide('result');
  }

  function togglePause() {
    if (game.state === 'playing' || game.state === 'crashed' || game.state === 'success') {
      pausedFrom = game.state;
      game.state = 'paused';
      hide('crash');
      show('pause');
    } else if (game.state === 'paused') {
      game.state = pausedFrom;
      hide('pause');
      if (game.state === 'crashed' && game.crashDelay <= 0) show('crash');
      if (game.state === 'success' && game.resultDelay <= 0) show('result');
    }
  }

  game.zoomBy = function (f) {
    game.mapMode = false;
    const cam = game.cam;
    cam.targetZoom = Math.max(C.camera.minZoom, Math.min(C.camera.maxZoom, cam.targetZoom * f));
  };

  function mapZoom() {
    let ext = 0;
    for (const b of game.bodies) if (b.orbit) ext = Math.max(ext, b.orbit.radius);
    const size = Math.min(window.innerWidth, window.innerHeight);
    return (size * 0.45) / ext;
  }

  function toast(text, cls) {
    const t = document.getElementById('toast');
    t.textContent = text;
    t.className = cls || '';
    game.toastTimer = 4;
  }

  function handleEvents() {
    const rk = game.rocket;
    for (const ev of rk.events) {
      if (ev.type === 'crash') {
        flushParticles();
        RS.Particles.explode(game, ev);
        if (game.mission && game.mission.status === 'success') {
          // tên lửa đã hoàn thành nhiệm vụ (nổ gần mục tiêu trên không)
          const b = RS.Planets.dominant(game.bodies, rk.x, rk.y);
          crashAnchor = { body: b, x: rk.x - b.x, y: rk.y - b.y };
          continue;
        }
        const mres = RS.Missions.onCrash(game, ev);
        if (mres && mres.hitTarget) {
          const tp = RS.Missions.targetPos(game, mres.hitTarget);
          RS.Particles.burstAt(game, tp.b, tp.x, tp.y, 160);
        }
        if (mres && !mres.fail) {
          const b = RS.Planets.byId(game.bodies, (ev.impact && ev.impact.body) || 'earth');
          crashAnchor = { body: b, x: rk.x - b.x, y: rk.y - b.y };
          showResult(mres); continue;
        }
        game.state = 'crashed';
        if (mres) ev.text = mres.text;
        const b = RS.Planets.byId(game.bodies, RS.Particles.lastBurst.body);
        crashAnchor = { body: b, x: rk.x - b.x, y: rk.y - b.y };
        document.getElementById('crash-reason').textContent = ev.text;
        document.getElementById('crash-stars').textContent = '';
        document.querySelector('#crash h1').textContent = game.rocket.def && game.rocket.def.type === 'missile' ? '💥 Tên lửa đã nổ' : '💥 Tàu đã bị phá hủy';
        game.crashDelay = C.explosion.overlayDelay;
        if (game.crashDelay <= 0) show('crash');
        else hide('crash');
      } else if (ev.type === 'land') {
        if (!ev.safe) {
          flushParticles();
          RS.Particles.hardLanding(game, ev);
        }
        const m = game.mission;
        let done = null;
        if (m && m.def.campaign) {
          done = RS.Missions.campaignLand(m.campaign, ev);
          if (m.campaign.index >= C.missions.length) showResult(RS.Missions.finish(game, m, { success: true, stars: 3, text: 'Hoàn thành chiến dịch!' }));
        } else {
          const r = RS.Missions.onLand(game, ev);
          if (r) { if (r.fail) { /* hạ cánh nhầm: coi như chưa xong, chỉ báo */ toast(r.text, 'warn'); } else showResult(r); }
        }
        if (done) toast('✔ Hoàn thành: ' + done.text, 'ok');
        else toast(ev.text, ev.safe ? 'ok' : 'warn');
        const lm = document.getElementById('landed');
        document.getElementById('landed-text').textContent = ev.text;
        if (ev.body !== 'earth' || game.missions.visitedMars) { show('landed'); game.landedMsgTimer = 5; }
      } else {
        toast(ev.text, 'warn');
      }
    }
    rk.events.length = 0;
  }

  function inAtmosphereOrNearSurface() {
    const rk = game.rocket;
    if (rk.landed) return true;
    for (const b of game.bodies) {
      const alt = RS.Planets.altitude(b, rk.x, rk.y);
      if (b.atmosphere && alt < b.atmosphere.height) return true;
      if (alt < C.nearSurfaceAlt) return true;
    }
    return false;
  }

  function updateWarp() {
    const rk = game.rocket;
    let idx = game.warpIndex;
    let limited = false;
    if (inAtmosphereOrNearSurface() && C.warpLevels[idx] > 1) { idx = 0; limited = true; }
    const st = rk.stages[rk.stageIndex];
    const thrusting = st && rk.throttle > 0 && st.fuel > 0 && !rk.landed;
    if (thrusting) {
      while (C.warpLevels[idx] > C.maxWarpWhileThrusting) { idx--; limited = true; }
    }
    game.warp = C.warpLevels[idx];
    game.warpLimited = limited;
  }

  function handleActions() {
    const A = RS.Input.actions;
    const rk = game.rocket;
    while (A.length) {
      const a = A.shift();
      if (a === 'start') { if (game.state === 'crashed' || game.state === 'success') start(); else if (game.state === 'paused') togglePause(); }
      else if (a === 'restart') restart();
      else if (a === 'pause') togglePause();
      else if (a === 'rulers') RS.Render.toggleRulers();
      else if (a === 'help') document.getElementById('help').classList.toggle('hidden');
      else if (a === 'map') {
        game.mapMode = !game.mapMode;
        if (game.mapMode) game.cam.targetZoom = mapZoom();
        else game.cam.targetZoom = C.camera.startZoom * 0.3;
      } else if (a === 'zoomIn') game.zoomBy(C.camera.zoomStep * 1.3);
      else if (a === 'zoomOut') game.zoomBy(1 / (C.camera.zoomStep * 1.3));
      else if (game.state === 'crashed' && (a === 'warpUp' || a === 'warpDown')) {
        // Sau khi nổ, cho phép tua hiệu ứng (bắt đầu từ mức tua thực tế).
        if (!game.crashWarpControl) {
          game.warpIndex = Math.max(0, C.warpLevels.indexOf(game.warp));
          game.crashWarpControl = true;
        }
        game.warpIndex = a === 'warpUp'
          ? Math.min(C.warpLevels.length - 1, game.warpIndex + 1)
          : Math.max(0, game.warpIndex - 1);
      }
      else if (game.state !== 'playing') continue;
      else if (a === 'stage') { if (RS.Rocket.stage(rk)) handleEvents(); }
      else if (a === 'full') rk.throttle = 1;
      else if (a === 'cut') rk.throttle = 0;
      else if (a === 'warpUp') game.warpIndex = Math.min(C.warpLevels.length - 1, game.warpIndex + 1);
      else if (a === 'warpDown') game.warpIndex = Math.max(0, game.warpIndex - 1);
    }
  }

  const snapshot = [];
  function stepPhysics(dt) {
    const rk = game.rocket;
    // lưu vị trí thiên thể ở đầu bước (cho Velocity Verlet / lực cản)
    snapshot.length = 0;
    for (const b of game.bodies) snapshot.push({ ...b });
    game.simTime += dt;
    RS.Planets.update(game.bodies, game.simTime);
    particleDt += dt;
    RS.Rocket.step(rk, game.bodies, dt, snapshot);
    if (rk.events.length) handleEvents();
    const m = game.mission;
    if (m && m.def.campaign) m.lastCampaign = null;
    const res = RS.Missions.update(game, dt);
    if (m && m.def.campaign && m.lastCampaign) { toast('✔ Hoàn thành: ' + m.lastCampaign.text, 'ok'); m.lastCampaign = null; }
    if (res) {
      if (res.fail) {
        if (!rk.crashed) { rk.crashed = true; rk.throttle = 0; }
        game.state = 'crashed';
        document.getElementById('crash-reason').textContent = res.text;
        document.getElementById('crash-stars').textContent = '';
        game.crashDelay = 0.6;
      } else showResult(res);
    }
    // Xử lý ngay vụ nổ trên không do nhiệm vụ phát hiện trong bước này.
    if (rk.events.length) handleEvents();
    if (game.state === 'success' || game.state === 'crashed') anchorFinishedCraft();
    emitTrail(dt);
  }

  // Sau khi kết thúc nhiệm vụ, giữ tàu cố định so với thiên thể.
  function anchorFinishedCraft() {
    const rk = game.rocket;
    if (!crashAnchor) {
      const b = (rk.landed && rk.landedBody) || RS.Planets.dominant(game.bodies, rk.x, rk.y);
      crashAnchor = { body: b, x: rk.x - b.x, y: rk.y - b.y };
    }
    holdFinishedCraft();
  }

  function holdFinishedCraft() {
    const rk = game.rocket;
    rk.throttle = 0;
    if (rk.landed && !rk.crashed && rk.landedBody) {
      RS.Rocket.placeOnSurface(rk);
      return;
    }
    if (!crashAnchor) return;
    const b = crashAnchor.body;
    let x = crashAnchor.x, y = crashAnchor.y;
    const a = Math.atan2(y, x);
    const ground = RS.Terrain.surfaceRadius(b, a);
    const d = Math.hypot(x, y);
    if (d < ground) {
      x = Math.cos(a) * ground; y = Math.sin(a) * ground;
      crashAnchor.x = x; crashAnchor.y = y;
    }
    rk.x = b.x + x; rk.y = b.y + y;
    rk.vx = b.vx; rk.vy = b.vy;
  }

  function emitTrail(dt) {
    const rk = game.rocket;
    const st = rk.stages[rk.stageIndex];
    if (rk.crashed || rk.landed || !st || rk.throttle <= 0 || st.fuel <= 0) return;
    const b = RS.Planets.dominant(game.bodies, rk.x, rk.y);
    if (!b.atmosphere) return;
    if (RS.Terrain.altitude(b, rk.x, rk.y) > b.atmosphere.height) return;
    game.trailAcc += dt * 30 * rk.throttle;
    const ext = (rk.def.length / 2) + 1;
    while (game.trailAcc >= 1) {
      game.trailAcc -= 1;
      RS.Particles.trail(game, rk.x - Math.cos(rk.angle) * ext, rk.y - Math.sin(rk.angle) * ext, b, -Math.cos(rk.angle), -Math.sin(rk.angle));
    }
  }

  function starStr(n) { return '★★★'.slice(0, n || 0) + '☆☆☆'.slice(0, 3 - (n || 0)); }

  function showResult(res) {
    if (!res) return;
    game.state = 'success';
    document.getElementById('result-title').textContent = res.partial ? '◐ Thành công một phần' : '🎉 Hoàn thành nhiệm vụ';
    document.getElementById('result-text').textContent = res.text || '';
    document.getElementById('result-stars').textContent = starStr(res.stars);
    game.resultDelay = res.airburst || (game.rocket.crashed) ? 1.2 : 0.3;
    hide('result');
  }

  let last = performance.now();

  // Chỉ tính lại đường dự đoán theo chu kỳ, hoặc ngay khi thao tác điều khiển thay đổi.
  function updatePrediction(now) {
    const P = C.prediction;
    const rk = game.rocket;
    const old = game.prediction;
    const body = RS.Planets.dominant(game.bodies, rk.x, rk.y);
    const st = rk.stages[rk.stageIndex];
    const thrusting = !!(st && rk.throttle > 0 && st.fuel > 0 && !rk.landed && !rk.crashed);
    let refresh = !old || old.rocket !== rk || game.simTime < old.t0;

    if (!refresh) {
      const c = old.control;
      const elapsed = game.simTime - old.t0;
      const angleDiff = Math.abs(Math.atan2(Math.sin(rk.angle - c.angle), Math.cos(rk.angle - c.angle)));
      refresh =
        old.bodyId !== body.id ||
        c.stageIndex !== rk.stageIndex ||
        c.landed !== rk.landed ||
        c.crashed !== rk.crashed ||
        c.warp !== game.warp ||
        c.warpIndex !== game.warpIndex ||
        c.thrusting !== thrusting ||
        Math.abs(c.throttle - rk.throttle) >= 0.1 ||
        angleDiff >= 0.1;
      const pts = old.points;
      if (!refresh && elapsed >= pts[pts.length - 1].t && elapsed > 0) refresh = true;
      // Ở mức tua cao, thời gian mô phỏng trôi nhanh nên làm mới để giữ đủ tầm nhìn.
      if (!refresh && elapsed >= P.steps * P.dt * 0.1) refresh = true;
      if (!refresh && elapsed > 0) {
        const interval = thrusting ? P.thrustRefreshMs : P.refreshMs;
        if (now - c.wall >= interval) refresh = true;
      }
    }

    if (refresh) {
      const pred = RS.Rocket.predict(rk, game.bodies, game.simTime);
      pred.rocket = rk;
      pred.control = {
        wall: now, throttle: rk.throttle, angle: rk.angle,
        stageIndex: rk.stageIndex, landed: rk.landed, crashed: rk.crashed,
        warp: game.warp, warpIndex: game.warpIndex, thrusting,
      };
      game.prediction = pred;
    }
  }

  function frame(now) {
    let real = (now - last) / 1000;
    last = now;
    if (!(real > 0)) real = 0;
    real = Math.min(real, 0.1);

    handleActions();
    const rk = game.rocket;
    const wasPlaying = game.state === 'playing';

    if (game.state === 'playing') {
      RS.Input.applyContinuous(rk, real);
      updateWarp();
      if (!rk.crashed) {
        game.acc += real * game.warp;
        let steps = 0;
        while (game.acc >= C.dt && steps < C.maxStepsPerFrame) {
          // kiểm tra lại giới hạn tua giữa chừng (ví dụ vừa vào khí quyển)
          if (steps % 20 === 0) {
            updateWarp();
            if (game.warp === 1 && game.warpIndex > 0 && inAtmosphereOrNearSurface()) {
              // bỏ phần thời gian tua còn dư khi bị ép về 1x
              game.acc = Math.min(game.acc, C.dt * 2);
            }
          }
          stepPhysics(C.dt);
          game.acc -= C.dt;
          steps++;
          if (game.state !== 'playing') break;
        }
        if (steps >= C.maxStepsPerFrame) game.acc = 0;
      }
    }

    // Vụ nổ tiếp tục diễn ra sau khi tên lửa bị phá hủy; thiên thể vẫn di chuyển.
    if (!wasPlaying && (game.state === 'crashed' || game.state === 'success')) {
      if (game.crashWarpControl) {
        game.warp = C.warpLevels[game.warpIndex];
        game.warpLimited = false;
      } else {
        updateWarp();
      }
      const dt = real * game.warp;
      game.simTime += dt;
      const anchor = crashAnchor;
      const bx = anchor ? anchor.body.x : 0, by = anchor ? anchor.body.y : 0;
      RS.Planets.update(game.bodies, game.simTime);
      if (anchor) {
        const b = anchor.body;
        game.cam.x += b.x - bx;
        game.cam.y += b.y - by;
      }
      anchorFinishedCraft();
      particleDt += dt;
    }
    flushParticles();
    if (game.state !== 'paused' && rk && rk.landed && !rk.crashed && game.state === 'playing') {
      // Giữ tàu đã hạ cánh trên địa hình cả trong các khung hình không chạy bước vật lý.
      RS.Rocket.placeOnSurface(rk);
    }

    if (game.state === 'success' && game.resultDelay > 0) {
      game.resultDelay -= real;
      if (game.resultDelay <= 0) { game.resultDelay = 0; show('result'); }
    }
    if (game.state === 'crashed' && game.crashDelay > 0) {
      game.crashDelay -= real;
      if (game.crashDelay <= 0) {
        game.crashDelay = 0;
        show('crash');
      }
    }

    // camera
    const cam = game.cam;
    if (game.mapMode) cam.targetZoom = mapZoom();
    cam.zoom *= Math.pow(cam.targetZoom / cam.zoom, Math.min(1, real * 8));
    const k = Math.min(1, C.camera.followLerp + real * 4);
    cam.x += (rk.x - cam.x) * k;
    cam.y += (rk.y - cam.y) * k;

    updatePrediction(performance.now());
    updateLeadHint();

    RS.Render.draw(ctx, game, window.innerWidth, window.innerHeight);
    RS.HUD.update(game);

    if (game.toastTimer > 0) {
      game.toastTimer -= real;
      if (game.toastTimer <= 0) document.getElementById('toast').className = 'hidden';
    }
    if (game.landedMsgTimer > 0) {
      game.landedMsgTimer -= real;
      if (game.landedMsgTimer <= 0) hide('landed');
    }
    requestAnimationFrame(frame);
  }

  function updateLeadHint() {
    const m = game.mission;
    if (!m) return;
    m.leadHint = null;
    if (!m.def.lead || game.rocket.landed || game.rocket.crashed) return;
    const rk = game.rocket;
    let obj = null, vel = null;
    if (m.incoming && m.incoming.alive) { obj = m.incoming; vel = { vx: m.incoming.vx, vy: m.incoming.vy }; }
    else if (m.targets && m.targets[0] && m.targets[0].alive) {
      const tg = m.targets[0];
      obj = RS.Missions.targetPos(game, tg);
      const b = tg && RS.Planets.byId(game.bodies, tg.body);
      const sp = (tg.dir || 1) * (tg.speed || 0);
      vel = { vx: b.vx - Math.sin(tg.theta) * sp, vy: b.vy + Math.cos(tg.theta) * sp };
    }
    if (!obj) return;
    const d = Math.hypot(obj.x - rk.x, obj.y - rk.y);
    const v = Math.max(80, Math.hypot(rk.vx, rk.vy));
    const t = d / v;
    m.leadHint = { x: obj.x + vel.vx * t, y: obj.y + vel.vy * t };
  }

  RS.HUD.init();
  RS.Input.init(canvas, game);
  reset();
  buildMenu();
  document.getElementById('btn-restart').addEventListener('click', restart);
  document.getElementById('btn-resume').addEventListener('click', togglePause);
  document.getElementById('btn-pause-restart').addEventListener('click', restart);
  document.getElementById('btn-pause-menu').addEventListener('click', toMenu);
  document.getElementById('btn-crash-menu').addEventListener('click', toMenu);
  document.getElementById('btn-result-restart').addEventListener('click', restart);
  document.getElementById('btn-result-menu').addEventListener('click', toMenu);
  game.startMission = startMission;
  game.toMenu = toMenu;
  document.getElementById('btn-help').addEventListener('click', () => document.getElementById('help').classList.toggle('hidden'));
  requestAnimationFrame(frame);
})();
