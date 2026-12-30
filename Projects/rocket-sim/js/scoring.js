// rocket-sim – chấm điểm nhiệm vụ theo thang 10.
(function () {
  'use strict';
  const RS = window.RS;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // fuel: kg; time: giây mô phỏng. Mỗi cặp là [đạt 10 điểm, còn 0 điểm].
  const REF = {
    campaign:        { type: 'landing', fuel: [14000, 20500], time: [10800, 28800] },
    alt10:           { type: 'ascent',  fuel: [5000, 14000],  time: [45, 150] },
    orbit:           { type: 'orbit',   fuel: [9500, 18000],  time: [150, 480], body: 'earth', target: 20000, pe: [5000, 40000], ap: [5000, 40000] },
    'emergency-earth': { type: 'landing', pad: 'pad', fuel: [200, 720], time: [45, 150] },
    'emergency-moon':  { type: 'landing', pad: 'pad', fuel: [120, 800], time: [70, 200] },
    'emergency-mars':  { type: 'landing', pad: 'pad', fuel: [200, 800], time: [50, 160] },
    'strike-static': { type: 'strike',  fuel: [35, 110], time: [40, 120], radius: 80 },
    'strike-moving': { type: 'strike',  fuel: [30, 110], time: [25, 100], radius: 55 },
    'strike-air':    { type: 'strike',  fuel: [40, 110], time: [30, 100], radius: 70 },
    intercept:       { type: 'strike',  fuel: [120, 300], time: [45, 120], radius: 120 },
    'precise-orbit': { type: 'orbit',   fuel: [10000, 18500], time: [170, 540], body: 'earth', target: 30000, pe: [500, 4000], ap: [500, 4000] },
    rendezvous:      { type: 'rendezvous', fuel: [150, 1500], time: [120, 600] },
    'moon-hop':      { type: 'landing', pad: 'padB', fuel: [150, 960], time: [70, 200] },
    'moon-orbit':    { type: 'orbit',   fuel: [14000, 20500], time: [2700, 7200], body: 'moon', target: 10000, pe: [5000, 50000], ap: [5000, 50000] },
    'moon-land':     { type: 'landing', fuel: [150, 1280], time: [120, 360] }
  };
  const round = (v) => Math.round(v * 10) / 10;

  function curve(v, ideal, limit) {
    if (!Number.isFinite(v)) return 0;
    if (ideal < limit) {
      if (v <= ideal) return 10;
      if (v >= limit) return 0;
    } else {
      if (v >= ideal) return 10;
      if (v <= limit) return 0;
    }
    const u = (v - ideal) / (limit - ideal);
    return 10 * (1 - u * u * (3 - 2 * u));
  }

  function init(game, m) {
    m.scoreData = {
      initialFuel: game.rocket.stages.map((s) => s.fuel),
      landings: [], contact: null
    };
  }

  function data(game, m) {
    if (!m.scoreData) init(game, m);
    return m.scoreData;
  }

  function fuelUsed(game, m) {
    const d = data(game, m);
    return game.rocket.stages.reduce((sum, s, i) => sum + Math.max(0, (d.initialFuel[i] || 0) - s.fuel), 0);
  }

  function recordLanding(game, m, ev) {
    const d = data(game, m);
    d.contact = { speed: ev.speed, tilt: ev.tilt };
    if (m.def.campaign) {
      const cur = RS.CONFIG.missions[m.campaign.index];
      // Chỉ ghi lần hạ cánh hoàn thành một chặng của chiến dịch.
      const ok = cur && ((cur.id === 'moon' && ev.body === 'moon' && ev.safe) ||
        (cur.id === 'mars' && ev.body === 'mars' && ev.safe) ||
        (cur.id === 'return' && ev.body === 'earth' && ev.safe && (m.campaign.visitedMars)));
      if (ok) d.landings.push({ speed: ev.speed, tilt: ev.tilt, angle: ev.angle, body: ev.body });
    } else {
      d.landings = [{ speed: ev.speed, tilt: ev.tilt, angle: ev.angle, body: ev.body }];
    }
  }

  function recordImpact(game, m, ev) {
    const d = data(game, m);
    if (ev && ev.impact && Number.isFinite(ev.impact.speed)) {
      const imp = ev.impact;
      d.contact = { speed: imp.speed, tilt: imp.tilt, angle: imp.angle, body: imp.body };
    }
  }

  function grade(total, fail) {
    if (fail) return { label: 'Thất bại', stars: 0 };
    if (total >= 8.5) return { label: 'Xuất sắc', stars: 3 };
    if (total >= 6.5) return { label: 'Tốt', stars: 2 };
    if (total >= 4) return { label: 'Đạt', stars: 1 };
    return { label: 'Yếu', stars: 1 };
  }

  function evaluate(game, m, res) {
    const ref = REF[m.id] || REF.alt10;
    const d = data(game, m), rk = game.rocket;
    const factors = [];
    function add(id, label, display, score, weight) {
      factors.push({ id, label, display, score, weight });
    }
    function low(id, label, v, display, range, weight) {
      add(id, label, display, curve(v, range[0], range[1]), weight);
    }
    const used = fuelUsed(game, m);
    const hasPad = !!ref.pad;
    low('fuel', 'Nhiên liệu đã dùng', used, RS.fmtMass(used), ref.fuel, hasPad ? 20 : 25);
    low('time', 'Thời gian', m.time, RS.fmtTime(m.time), ref.time, 15);

    const L = RS.CONFIG.landing;
    if (ref.type === 'landing') {
      let landings = d.landings;
      if (!landings.length && res.fail && d.contact && Number.isFinite(d.contact.tilt)) landings = [d.contact];
      if (res.fail && d.contact && Number.isFinite(d.contact.tilt) && !m.def.campaign && !landings.includes(d.contact)) {
        // Vụ va chạm cuối cùng có thể khác lần hạ cánh trước đó.
        if (rk.crashed) landings = [d.contact];
      }
      if (landings.length) {
        const n = landings.length;
        const avg = (f) => landings.reduce((a, l) => a + f(l), 0) / n;
        const speed = avg((l) => l.speed), tilt = avg((l) => l.tilt);
        const suffix = n > 1 ? ' (trung bình)' : '';
        add('speed', 'Tốc độ chạm đất' + suffix, RS.fmtSpeed(speed), avg((l) => curve(l.speed, 2, L.destroySpeed)), hasPad ? 25 : 35);
        add('tilt', 'Độ nghiêng khi chạm đất' + suffix, RS.fmtAngle(tilt), avg((l) => curve(l.tilt, 5, L.crashTiltDeg)), hasPad ? 20 : 25);
        const pad = ref.pad && m[ref.pad];
        if (pad) {
          const last = landings[landings.length - 1];
          const b = RS.Planets.byId(game.bodies, pad.body);
          if (last.body === pad.body) {
            const dist = Math.abs(RS.Missions.surfaceDist(b, last.angle, pad.theta));
            low('pad', 'Khoảng cách tới tâm bãi đáp', dist, RS.fmtDist(dist), [pad.half + 6, 300], 20);
          }
        }
      }
    } else if (ref.type === 'orbit') {
      const b = RS.Planets.byId(game.bodies, ref.body);
      if (!res.fail || RS.Planets.dominant(game.bodies, rk.x, rk.y) === b) {
        if (!res.fail || !rk.crashed && !rk.landed) {
          const el = RS.Physics.orbitElements(b, rk.x, rk.y, rk.vx, rk.vy);
          const pe = el.rp - b.radius, ap = el.ra - b.radius;
          low('pe', 'Điểm gần nhất (Pe)', Math.abs(pe - ref.target), RS.fmtDist(pe), ref.pe, 30);
          low('ap', 'Điểm xa nhất (Ap)', el.bound ? Math.abs(ap - ref.target) : Infinity,
            el.bound ? RS.fmtDist(ap) : 'Thoát quỹ đạo', ref.ap, 30);
        }
      }
    } else if (ref.type === 'strike') {
      let miss = m.missDistance;
      const t = m.incoming || (m.targets && m.targets[0]);
      let tp = null;
      if (t) tp = t.kind === 'incoming' ? t : RS.Missions.targetPos(game, t);
      if (!Number.isFinite(miss) && tp) miss = Math.hypot(tp.x - rk.x, tp.y - rk.y);
      if (Number.isFinite(miss)) low('miss', 'Độ chính xác (sai số)', miss, RS.fmtDist(miss), [ref.radius * 0.2, ref.radius * 1.25], 45);

      let speed = null;
      if (res.airburst && t) {
        let vx = 0, vy = 0;
        if (t.kind === 'incoming') { vx = t.vx; vy = t.vy; }
        else {
          const b = RS.Planets.byId(game.bodies, t.body);
          const w = (t.dir || 1) * (t.speed || 0) / (b.radius + (t.alt || 0));
          const r = Math.hypot(tp.x - b.x, tp.y - b.y);
          vx = b.vx - Math.sin(t.theta) * w * r;
          vy = b.vy + Math.cos(t.theta) * w * r;
        }
        speed = Math.hypot(rk.vx - vx, rk.vy - vy);
      } else if (d.contact) speed = d.contact.speed;
      if (Number.isFinite(speed)) add('impact', 'Tốc độ va chạm', RS.fmtSpeed(speed), curve(speed, 150, 20), 15);
    } else if (ref.type === 'rendezvous') {
      const sp = m.def.stationPos(game, m);
      const dist = Math.hypot(sp.x - rk.x, sp.y - rk.y);
      const speed = Math.hypot(sp.vx - rk.vx, sp.vy - rk.vy);
      low('distance', 'Khoảng cách tới trạm', dist, RS.fmtDist(dist), [40, 200], 30);
      low('relative', 'Vận tốc tương đối', speed, RS.fmtSpeed(speed), [1, 6], 30);
    } else if (ref.type === 'ascent') {
      const structure = clamp(rk.structure || 0, 0, 100);
      low('structure', 'Độ bền tàu còn lại', 100 - structure, RS.fmtPct(structure), [0, 100], 40);
    }

    const sum = factors.reduce((a, f) => a + f.weight, 0);
    for (const f of factors) f.weight = sum ? f.weight / sum : 0;
    const weighted = factors.reduce((a, f) => a + f.score * f.weight, 0);
    const fail = !!res.fail;
    const total = fail ? 0 : round(clamp(weighted, 0, 10));
    const g = grade(total, fail);
    for (const f of factors) f.score = round(f.score);
    return { total, factors, label: g.label, stars: g.stars, fail, reason: res.text || '' };
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function html(score) {
    if (!score) return '';
    const cls = score.fail ? ' failed' : '';
    let h = '<div class="score-summary"><div class="score-total">' + RS.fmtScore(score.total) +
      '<span> / ' + RS.fmtNum(10) + '</span></div><div class="score-grade">' + esc(score.label) + '</div></div>';
    h += '<table class="score-table' + cls + '"><thead><tr><th>Yếu tố</th><th>Thực tế</th><th>Trọng số</th><th>Điểm</th></tr></thead><tbody>';
    for (const f of score.factors) {
      const color = score.fail ? '' : f.score >= 8 ? ' good' : f.score >= 5 ? ' mid' : ' bad';
      h += '<tr><td>' + esc(f.label) + '</td><td>' + esc(f.display) + '</td><td>' +
        RS.fmtPct(f.weight * 100) + '</td><td class="score-cell' + color + '">' + RS.fmtScore(f.score) + '</td></tr>';
    }
    h += '</tbody></table>';
    if (Number.isFinite(score.best)) {
      h += '<div class="score-best">' + (score.isBest ? 'Kỷ lục mới: ' : 'Điểm cao nhất: ') +
        '<b>' + RS.fmtScore(score.best) + ' / ' + RS.fmtNum(10) + '</b></div>';
    } else if (score.fail) {
      h += '<div class="score-best">Thất bại nên tổng điểm bằng ' + RS.fmtNum(0) + '. Điểm từng yếu tố chỉ để tham khảo.</div>';
    }
    return h;
  }

  RS.Scoring = { refs: REF, curve, init, evaluate, recordLanding, recordImpact, html, fuelUsed };
})();
