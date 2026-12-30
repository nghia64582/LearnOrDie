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

    // Chia thời gian tại các ranh giới để đổi mức ga liên tục.
    changeThrottle(value, dt, direction) {
      const bands = RS.CONFIG.throttleBands;
      let v = Math.max(0, Math.min(1, value));
      let remaining = Math.max(0, dt);
      while (remaining > 1e-12) {
        if ((direction > 0 && v >= 1) || (direction < 0 && v <= 0)) break;
        let band = null;
        for (const b of bands) {
          if (direction > 0 ? (v >= b.from && v < b.to) : (v > b.from && v <= b.to)) {
            band = b; break;
          }
        }
        if (!band) break;
        const boundary = direction > 0 ? band.to : band.from;
        const needed = Math.abs(boundary - v) / band.rate;
        if (remaining >= needed) {
          v = boundary;
          remaining -= needed;
        } else {
          v += direction * band.rate * remaining;
          remaining = 0;
        }
      }
      return Math.max(0, Math.min(1, v));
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
