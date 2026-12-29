// rocket-sim – các thiên thể: vị trí theo quỹ đạo (on rails), khí quyển, trọng lực.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;

  RS.Planets = {
    create() {
      const list = C.bodies.map((b) => ({
        ...b,
        mu: C.G * b.surfaceGravity * b.radius * b.radius,
        terrain: null,
        x: 0, y: 0, vx: 0, vy: 0,
      }));
      RS.Terrain.init(list);
      return list;
    },

    byId(bodies, id) {
      return bodies.find((b) => b.id === id);
    },

    // Cập nhật vị trí/vận tốc các thiên thể tại thời điểm t (giây mô phỏng).
    update(bodies, t) {
      for (const b of bodies) {
        if (!b.orbit) { b.x = 0; b.y = 0; b.vx = 0; b.vy = 0; continue; }
        const p = RS.Planets.byId(bodies, b.orbit.parent);
        const w = (2 * Math.PI) / b.orbit.period;
        const a = b.orbit.phase + w * t;
        const r = b.orbit.radius;
        b.x = (p ? p.x : 0) + r * Math.cos(a);
        b.y = (p ? p.y : 0) + r * Math.sin(a);
        b.vx = (p ? p.vx : 0) - r * w * Math.sin(a);
        b.vy = (p ? p.vy : 0) + r * w * Math.cos(a);
      }
    },

    // Mật độ khí quyển tại độ cao h (m) trên bề mặt.
    density(body, h) {
      const at = body.atmosphere;
      if (!at || h >= at.height || h < -1000) return 0;
      return at.rho0 * Math.exp(-Math.max(0, h) / at.scaleHeight);
    },

    altitude(body, x, y) {
      return Math.hypot(x - body.x, y - body.y) - body.radius;
    },

    // Thiên thể có lực hấp dẫn tác dụng lên (x, y) mạnh nhất.
    dominant(bodies, x, y) {
      let best = bodies[0], bestA = -1;
      for (const b of bodies) {
        const dx = b.x - x, dy = b.y - y;
        const r2 = dx * dx + dy * dy;
        const a = b.mu / Math.max(r2, 1);
        if (a > bestA) { bestA = a; best = b; }
      }
      return best;
    },
  };
})();
