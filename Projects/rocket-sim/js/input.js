// rocket-sim – bàn phím và chuột.
(function () {
  'use strict';
  const RS = window.RS;

  RS.Input = {
    keys: new Set(),
    actions: [], // hành động một lần: 'stage', 'pause', ...

    init(canvas, game) {
      const block = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);
      window.addEventListener('keydown', (e) => {
        if (block.has(e.code)) e.preventDefault();
        if (e.repeat) { RS.Input.keys.add(e.code); return; }
        RS.Input.keys.add(e.code);
        const A = RS.Input.actions;
        switch (e.code) {
          case 'Space': A.push('stage'); break;
          case 'KeyZ': A.push('full'); break;
          case 'KeyX': A.push('cut'); break;
          case 'Comma': A.push('warpDown'); break;
          case 'Period': A.push('warpUp'); break;
          case 'KeyP': A.push('pause'); break;
          case 'KeyR': A.push('restart'); break;
          case 'KeyM': A.push('map'); break;
          case 'KeyG':
            if (!e.ctrlKey && !e.metaKey && !e.altKey) A.push('rulers');
            break;
          case 'KeyH': A.push('help'); break;
          case 'Equal': case 'NumpadAdd': A.push('zoomIn'); break;
          case 'Minus': case 'NumpadSubtract': A.push('zoomOut'); break;
          case 'Enter': A.push('start'); break;
        }
      });
      window.addEventListener('keyup', (e) => RS.Input.keys.delete(e.code));
      window.addEventListener('blur', () => RS.Input.keys.clear());
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        game.zoomBy(e.deltaY < 0 ? RS.CONFIG.camera.zoomStep : 1 / RS.CONFIG.camera.zoomStep);
      }, { passive: false });
    },

    down(...codes) { return codes.some((c) => RS.Input.keys.has(c)); },

    // Tính hệ số b sao cho đi hết khoảng 0–100% trong đúng thời gian cấu hình.
    throttleCurve: null,

    changeThrottle(value, dt, direction) {
      const cfg = RS.CONFIG.throttleControl;
      const a = cfg.minRate, total = cfg.fullTravelTime;
      if (!RS.Input.throttleCurve || RS.Input.throttleCurve.a !== a || RS.Input.throttleCurve.total !== total) {
        let lo = 0, hi = 1;
        while ((a / hi) * Math.expm1(total * hi) < 100) hi *= 2;
        if ((a * total) >= 100) hi = lo = 0;
        else {
          for (let i = 0; i < 80; i++) {
            const mid = (lo + hi) / 2;
            if ((a / mid) * Math.expm1(total * mid) < 100) lo = mid;
            else hi = mid;
          }
        }
        RS.Input.throttleCurve = { a, total, b: (lo + hi) / 2 };
      }
      const b = RS.Input.throttleCurve.b;
      const v = Math.max(0, Math.min(1, value));
      const t = Math.max(0, dt);
      const T = v * 100;
      if (b < 1e-9) return Math.max(0, Math.min(1, (T + direction * a * t) / 100));
      const k = a / b;
      const next = (T + k) * Math.exp(direction * b * t) - k;
      if (next >= 100 - 1e-9) return 1;
      if (next <= 1e-9) return 0;
      return next / 100;
    },

    // Điều khiển liên tục: gọi mỗi khung hình với dt thực, không phụ thuộc tua thời gian.
    applyContinuous(rk, dt, throttleDt) {
      if (!rk || rk.crashed) return;
      const RC = rk.def || RS.CONFIG.rocket;
      const td = throttleDt === undefined ? dt : throttleDt;
      if (RS.Input.down('KeyW', 'ShiftLeft', 'ShiftRight')) rk.throttle = RS.Input.changeThrottle(rk.throttle, td, 1);
      if (RS.Input.down('KeyS', 'ControlLeft', 'ControlRight')) rk.throttle = RS.Input.changeThrottle(rk.throttle, td, -1);
      let rot = 0;
      if (RS.Input.down('KeyA', 'ArrowLeft')) rot += 1;
      if (RS.Input.down('KeyD', 'ArrowRight')) rot -= 1;
      if (rot !== 0) {
        rk.angle += rot * RC.rotateSpeed * dt;
        if (rk.landed) RS.Rocket.placeOnSurface(rk);
      }
    },
  };
})();
