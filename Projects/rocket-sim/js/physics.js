// rocket-sim – vật lý: trọng lực, lực cản, Velocity Verlet, các thông số quỹ đạo.
(function () {
  'use strict';
  const RS = window.RS;

  RS.Physics = {
    // Gia tốc trọng lực tại (x, y) do tất cả thiên thể. Ghi vào out = {ax, ay}.
    gravity(bodies, x, y, out) {
      let ax = 0, ay = 0;
      for (const b of bodies) {
        const dx = b.x - x, dy = b.y - y;
        const r2 = dx * dx + dy * dy;
        const r = Math.sqrt(r2);
        if (r < 1) continue;
        const a = b.mu / r2;
        ax += (a * dx) / r;
        ay += (a * dy) / r;
      }
      out.ax = ax; out.ay = ay;
      return out;
    },

    // Các thông số quỹ đạo quanh thiên thể b (theo vị trí/vận tốc tương đối).
    // Trả về periapsis/apoapsis tính từ TÂM thiên thể (m), e, bound.
    orbitElements(b, x, y, vx, vy) {
      const rx = x - b.x, ry = y - b.y;
      const wx = vx - b.vx, wy = vy - b.vy;
      const r = Math.hypot(rx, ry);
      const v2 = wx * wx + wy * wy;
      const mu = b.mu;
      const energy = v2 / 2 - mu / r;
      const h = rx * wy - ry * wx; // mô men động lượng riêng
      const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
      const p = (h * h) / mu; // bán tham số
      const rp = p / (1 + e);
      const bound = energy < 0;
      const ra = bound ? p / (1 - e) : Infinity;
      return { r, speed: Math.sqrt(v2), energy, e, rp, ra, bound, vr: (rx * wx + ry * wy) / r };
    },
  };
})();
