// rocket-sim – nhiệm vụ theo thứ tự.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;

  RS.Missions = {
    create() {
      return { index: 0, done: [], leftEarth: false, visitedMars: false };
    },

    current(m) { return C.missions[m.index] || null; },

    // Gọi mỗi bước. Trả về nhiệm vụ vừa hoàn thành (hoặc null).
    update(m, rk, bodies) {
      const cur = RS.Missions.current(m);
      if (!cur || rk.crashed) return null;
      const earth = RS.Planets.byId(bodies, 'earth');
      const altE = RS.Planets.altitude(earth, rk.x, rk.y);
      if (altE > 20000 || rk.landedBody && rk.landed && rk.landedBody.id !== 'earth') m.leftEarth = true;
      let complete = false;
      if (cur.id === 'alt10') {
        complete = altE >= 10000;
      } else if (cur.id === 'orbit') {
        if (!rk.landed) {
          const dom = RS.Planets.dominant(bodies, rk.x, rk.y);
          if (dom.id === 'earth') {
            const el = RS.Physics.orbitElements(earth, rk.x, rk.y, rk.vx, rk.vy);
            complete = el.bound && el.rp - earth.radius > earth.atmosphere.height && altE > earth.atmosphere.height;
          }
        }
      }
      return complete ? RS.Missions.advance(m) : null;
    },

    // Sự kiện hạ cánh.
    onLand(m, ev) {
      const cur = RS.Missions.current(m);
      if (!cur) return null;
      if (ev.body === 'mars') m.visitedMars = true;
      if (cur.id === 'moon' && ev.body === 'moon' && ev.safe) return RS.Missions.advance(m);
      if (cur.id === 'mars' && ev.body === 'mars' && ev.safe) return RS.Missions.advance(m);
      if (cur.id === 'return' && ev.body === 'earth' && ev.safe && m.visitedMars) return RS.Missions.advance(m);
      return null;
    },

    advance(m) {
      const done = C.missions[m.index];
      m.done.push(done.id);
      m.index++;
      return done;
    },
  };
})();
