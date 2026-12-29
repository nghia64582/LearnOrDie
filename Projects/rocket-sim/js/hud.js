// rocket-sim – HUD (các bảng thông số HTML phủ lên canvas).
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;

  RS.fmtDist = function (m) {
    const a = Math.abs(m);
    if (a < 1000) return m.toFixed(0) + ' m';
    if (a < 1e6) return (m / 1000).toFixed(a < 1e4 ? 2 : 1) + ' km';
    return (m / 1000).toFixed(0) + ' km';
  };

  const $ = (id) => document.getElementById(id);
  let els = null;

  function bar(el, frac, color) {
    el.style.width = Math.max(0, Math.min(1, frac)) * 100 + '%';
    if (color) el.style.background = color;
  }

  RS.HUD = {
    init() {
      els = {
        speed: $('h-speed'), vspeed: $('h-vspeed'), hspeed: $('h-hspeed'),
        fuel: $('h-fuel'), fuelbar: $('h-fuelbar'), fuelTotal: $('h-fueltotal'), fuelTotalBar: $('h-fueltotalbar'),
        structure: $('h-structure'), structureBar: $('h-structurebar'),
        alt: $('h-alt'), pos: $('h-pos'), throttle: $('h-throttle'), throttleBar: $('h-throttlebar'),
        heading: $('h-heading'), body: $('h-body'), twr: $('h-twr'),
        peri: $('h-peri'), apo: $('h-apo'), stage: $('h-stage'), warp: $('h-warp'),
        mission: $('h-mission'), missionList: $('h-missionlist'),
        warnings: $('h-warnings'), gforce: $('h-g'), heat: $('h-heat'), mass: $('h-mass'), time: $('h-time'),
      };
    },

    update(game) {
      const rk = game.rocket, bodies = game.bodies;
      const dom = RS.Planets.dominant(bodies, rk.x, rk.y);
      const el = RS.Physics.orbitElements(dom, rk.x, rk.y, rk.vx, rk.vy);
      const rvx = rk.vx - dom.vx, rvy = rk.vy - dom.vy;
      const dx = rk.x - dom.x, dy = rk.y - dom.y;
      const r = Math.hypot(dx, dy) || 1;
      const ux = dx / r, uy = dy / r;
      const vr = rvx * ux + rvy * uy;
      const vh = -rvx * uy + rvy * ux;
      const alt = r - dom.radius - (rk.landed ? 0 : 0);

      els.speed.textContent = el.speed.toFixed(1) + ' m/s';
      els.vspeed.textContent = (vr >= 0 ? '+' : '') + vr.toFixed(1) + ' m/s';
      els.hspeed.textContent = vh.toFixed(1) + ' m/s';
      els.alt.textContent = RS.fmtDist(Math.max(0, alt - (rk.landed ? RS.Rocket.extent(rk, dom) : 0)));
      els.pos.textContent = '(' + (rk.x / 1000).toFixed(1) + ', ' + (rk.y / 1000).toFixed(1) + ') km';
      els.body.textContent = dom.name;
      els.throttle.textContent = Math.round(rk.throttle * 100) + '%';
      bar(els.throttleBar, rk.throttle, '#ffb347');

      // Hướng: 0° = thẳng đứng hướng ra ngoài so với thiên thể chi phối, + = nghiêng sang phải? Hiển thị so với phương thẳng đứng lên trên (trục +Y).
      let hd = (rk.angle * 180) / Math.PI; // 90 = lên
      hd = 90 - hd; // 0 = lên, dương = nghiêng sang phải
      hd = ((hd + 540) % 360) - 180;
      els.heading.textContent = hd.toFixed(0) + '°';

      const fc = RS.Rocket.fuelCurrent(rk), fcm = RS.Rocket.fuelCurrentMax(rk);
      const ft = RS.Rocket.fuelTotal(rk), ftm = RS.Rocket.fuelTotalMax(rk);
      els.fuel.textContent = fc.toFixed(0) + ' kg (' + ((fc / fcm) * 100).toFixed(0) + '%)';
      bar(els.fuelbar, fc / fcm, fc / fcm < 0.15 ? '#ff5555' : '#4fc3f7');
      els.fuelTotal.textContent = ft.toFixed(0) + ' / ' + ftm.toFixed(0) + ' kg';
      bar(els.fuelTotalBar, ft / ftm, '#4fc3f7');

      els.structure.textContent = Math.max(0, rk.structure).toFixed(0) + '%';
      bar(els.structureBar, rk.structure / 100, rk.structure < 40 ? '#ff5555' : '#7ed957');

      const st = rk.stages[rk.stageIndex];
      const gLoc = dom.mu / (r * r);
      const twr = st ? (st.thrust * rk.throttle) / (RS.Rocket.mass(rk) * gLoc) : 0;
      els.twr.textContent = twr.toFixed(2);
      els.stage.textContent = st ? st.name + ' (' + (rk.stageIndex + 1) + '/' + rk.stages.length + ')' : '—';
      els.warp.textContent = game.warp + 'x' + (game.warpLimited ? ' ⚠' : '');
      els.mass.textContent = RS.Rocket.mass(rk).toFixed(0) + ' kg';
      els.gforce.textContent = rk.gForce.toFixed(2) + ' G';
      els.heat.textContent = (rk.heat * 100).toFixed(0) + '%';
      els.time.textContent = RS.fmtTime(game.simTime);

      const periAlt = el.rp - dom.radius;
      if (rk.landed || el.speed < 1) {
        els.peri.textContent = '—';
        els.apo.textContent = '—';
      } else {
        els.peri.textContent = RS.fmtDist(periAlt);
        els.apo.textContent = !el.bound ? 'thoát quỹ đạo' : RS.fmtDist(el.ra - dom.radius);
      }

      const m = game.missions;
      const cur = RS.Missions.current(m);
      els.mission.textContent = cur ? cur.text : 'Hoàn thành tất cả nhiệm vụ! 🎉';
      els.missionList.innerHTML = C.missions
        .map((mi, i) => '<li class="' + (m.done.includes(mi.id) ? 'done' : i === m.index ? 'cur' : '') + '">' + mi.text + '</li>')
        .join('');

      // Cảnh báo
      const w = [];
      if (st && fc / fcm < 0.15) w.push(fc <= 0 ? 'Hết nhiên liệu tầng hiện tại – bấm Space để tách tầng' : 'Sắp hết nhiên liệu');
      if (rk.heat > C.hazards.heatFluxLimit * 0.6) w.push('Nhiệt độ cao!');
      if (rk.gForce > C.hazards.maxG * 0.85) w.push('Lực G cao!');
      if (!rk.landed && !rk.crashed) {
        const hSurf = alt;
        const near = hSurf < (dom.atmosphere ? dom.atmosphere.height : 0) + 5000;
        if (near && vr < 0 && el.speed > C.landing.safeSpeed) w.push('Tốc độ quá cao để hạ cánh');
      }
      if (game.warpLimited) w.push('Tua nhanh bị giới hạn');
      els.warnings.innerHTML = w.map((t) => '<div>' + t + '</div>').join('');
    },
  };

  RS.fmtTime = function (t) {
    t = Math.floor(t);
    const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60;
    return (hh > 0 ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0');
  };
})();
