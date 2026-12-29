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

  function reset() {
    game.bodies = RS.Planets.create();
    RS.Planets.update(game.bodies, 0);
    game.rocket = RS.Rocket.create(game.bodies);
    game.missions = RS.Missions.create();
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
    hide('landed');
  }

  const show = (id) => document.getElementById(id).classList.remove('hidden');
  const hide = (id) => document.getElementById(id).classList.add('hidden');

  function start() {
    if (game.state === 'menu') {
      game.state = 'playing';
      hide('start');
    } else if (game.state === 'crashed') {
      reset();
      game.state = 'playing';
    }
  }

  function restart() {
    reset();
    if (game.state !== 'menu') { game.state = 'playing'; hide('start'); }
    hide('pause');
  }

  function togglePause() {
    if (game.state === 'playing' || game.state === 'crashed') {
      pausedFrom = game.state;
      game.state = 'paused';
      hide('crash');
      show('pause');
    } else if (game.state === 'paused') {
      game.state = pausedFrom;
      hide('pause');
      if (game.state === 'crashed' && game.crashDelay <= 0) show('crash');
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
        game.state = 'crashed';
        flushParticles();
        RS.Particles.explode(game, ev);
        const b = RS.Planets.byId(game.bodies, RS.Particles.lastBurst.body);
        crashAnchor = { body: b, x: rk.x - b.x, y: rk.y - b.y };
        document.getElementById('crash-reason').textContent = ev.text;
        game.crashDelay = C.explosion.overlayDelay;
        if (game.crashDelay <= 0) show('crash');
        else hide('crash');
      } else if (ev.type === 'land') {
        if (!ev.safe) {
          flushParticles();
          RS.Particles.hardLanding(game, ev);
        }
        const done = RS.Missions.onLand(game.missions, ev);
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
      if (a === 'start') { if (game.state === 'menu' || game.state === 'crashed') start(); else if (game.state === 'paused') togglePause(); }
      else if (a === 'restart') restart();
      else if (a === 'pause') togglePause();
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
    const done = RS.Missions.update(game.missions, rk, game.bodies);
    if (done) toast('✔ Hoàn thành: ' + done.text, 'ok');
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
    if (!wasPlaying && game.state === 'crashed') {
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
        rk.x = b.x + anchor.x;
        rk.y = b.y + anchor.y;
        game.cam.x += b.x - bx;
        game.cam.y += b.y - by;
      }
      particleDt += dt;
    }
    flushParticles();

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

  RS.HUD.init();
  RS.Input.init(canvas, game);
  reset();
  document.getElementById('btn-start').addEventListener('click', start);
  document.getElementById('btn-restart').addEventListener('click', restart);
  document.getElementById('btn-resume').addEventListener('click', togglePause);
  document.getElementById('btn-help').addEventListener('click', () => document.getElementById('help').classList.toggle('hidden'));
  requestAnimationFrame(frame);
})();
