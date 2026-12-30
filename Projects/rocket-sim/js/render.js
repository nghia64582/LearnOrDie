// rocket-sim – vẽ canvas. Mọi thứ được vẽ tương đối so với vị trí camera.
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const TAU = Math.PI * 2;
  const BIO = () => RS.Terrain.BIOME;

  // Nền sao cố định theo màn hình, có parallax nhẹ theo camera.
  const stars = [];
  for (let i = 0; i < 350; i++) {
    stars.push({ x: Math.random(), y: Math.random(), s: Math.random() * 1.6 + 0.3, b: Math.random() * 0.6 + 0.4, p: Math.random() * 0.3 + 0.05 });
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function mix(c1, c2, t) {
    return 'rgb(' + Math.round(lerp(c1[0], c2[0], t)) + ',' + Math.round(lerp(c1[1], c2[1], t)) + ',' + Math.round(lerp(c1[2], c2[2], t)) + ')';
  }

  // Bầu trời: xanh gần mặt đất, chuyển dần sang đen khi lên cao trong khí quyển.
  function drawSky(ctx, game, w, h) {
    let best = 0; // 0 = không gian, 1 = sát mặt đất
    const cam = game.cam;
    for (const b of game.bodies) {
      if (!b.atmosphere) continue;
      const dx = cam.x - b.x, dy = cam.y - b.y;
      const alt = Math.hypot(dx, dy) - RS.Terrain.surfaceRadius(b, Math.atan2(dy, dx));
      const H = b.atmosphere.height;
      if (alt > H * 1.6) continue;
      // camera có nằm trong vùng nhìn thấy thiên thể không
      const sx = w / 2 + (b.x - cam.x) * cam.zoom, sy = h / 2 - (b.y - cam.y) * cam.zoom;
      const rr = (b.radius + H * 1.6) * cam.zoom;
      if (sx + rr < 0 || sx - rr > w || sy + rr < 0 || sy - rr > h) continue;
      const k = 1 - clamp(alt / (H * 1.3), 0, 1);
      best = Math.max(best, k * k * (b.id === 'mars' ? 0.55 : 1));
    }
    if (best <= 0.001) {
      ctx.fillStyle = '#05060d';
      ctx.fillRect(0, 0, w, h);
      return 0;
    }
    const mars = game.bodies.find((b) => b.id === 'mars');
    const dm = mars ? Math.hypot(cam.x - mars.x, cam.y - mars.y) - mars.radius : 1e9;
    const de = Math.hypot(cam.x, cam.y) - 60000;
    const useMars = dm < de;
    const top = useMars ? [60, 35, 30] : [8, 30, 90];
    const bot = useMars ? [190, 130, 95] : [110, 180, 240];
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, mix([5, 6, 13], top, best));
    g.addColorStop(1, mix([5, 6, 13], bot, best));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return best;
  }

  function drawStars(ctx, w, h, cam, sky) {
    const vis = 1 - sky;
    if (vis <= 0.01) return;
    for (const st of stars) {
      let sx = (st.x * w - cam.x * cam.zoom * st.p * 0.002) % w;
      let sy = (st.y * h + cam.y * cam.zoom * st.p * 0.002) % h;
      if (sx < 0) sx += w;
      if (sy < 0) sy += h;
      ctx.globalAlpha = st.b * vis;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx, sy, st.s, st.s);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- màu bề mặt ----------
  // Lớp nước sâu trước đây: rgba(10,40,90,0.35) trên màu biển.
  const DEEP_WATER = mix([43, 111, 184], [10, 40, 90], 0.35);
  const SURF = {
    0: '#2b6fb8', 1: '#5aa646', 2: '#2f7a36', 3: '#d9b56a', 4: '#e8f1f7', 5: '#7d756c',
    6: '#b5562f', 7: '#5d5d63', 8: '#c8703f',
  };
  const DEEP = {
    earth: '#1d4f8c', moon: '#4a4a4e', mars: '#7a3418',
  };

  function surfaceColor(b, i) {
    const t = b.terrain;
    const bio = t.bio[i];
    const h = t.h[i];
    if (b.id === 'earth') {
      if (bio === 4) return h > 900 ? '#f4f8fb' : '#e3edf4';
      if (bio === 5) return h > 1900 ? '#f1f4f6' : h > 1400 ? '#8d857b' : '#6f7a55';
      return SURF[bio] || '#5aa646';
    }
    if (b.id === 'mars') {
      if (bio === 4) return '#f3e6dc';
      return h > 900 ? '#c8703f' : bio === 8 ? '#c9663a' : '#a8482a';
    }
    if (bio === 7) return '#55555b';
    return h > 300 ? '#a0a0a4' : '#8a8a8e';
  }

  // ---------- thiên thể: cùng một cách vẽ ở mọi mức zoom ----------
  // Trả về danh sách điểm bề mặt (góc) trong vùng nhìn thấy.
  function visibleRange(b, cam, w, h) {
    const dx = cam.x - b.x, dy = cam.y - b.y;
    const dc = Math.hypot(dx, dy);
    const viewR = Math.hypot(w, h) / 2 / cam.zoom;
    const R = b.radius;
    if (dc < R * 0.2) return { full: true };
    const center = Math.atan2(dy, dx);
    // nửa góc nhìn từ camera tới mép vùng nhìn, giới hạn
    let half = Math.asin(clamp(viewR / dc, 0, 1)) + (viewR / R) * 0.6 + 0.05;
    if (dc < viewR || half > PI_SAFE) return { full: true };
    return { full: false, a0: center - half, a1: center + half };
  }
  const PI_SAFE = Math.PI * 0.98;

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function drawNear(ctx, b, cam, w, h, time) {
    const t = b.terrain;
    const N = t.N;
    const z = cam.zoom;
    const range = visibleRange(b, cam, w, h);
    const px = (x) => w / 2 + (x - cam.x) * z;
    const py = (y) => h / 2 - (y - cam.y) * z;
    const sx = px(b.x), sy = py(b.y);
    const R = b.radius;

    const baseDepth = b.id === 'earth' ? 900 : 600;

    let i0, i1;
    if (range.full) { i0 = 0; i1 = N; }
    else {
      i0 = Math.floor((RS.Terrain.wrapAngle(range.a0) / TAU) * N);
      const span = range.a1 - range.a0;
      i1 = i0 + Math.ceil((span / TAU) * N) + 1;
    }
    // Số đoạn theo chu vi trên màn hình, khoảng 2–3 px mỗi đoạn.
    const arcPerSample = (TAU * (R + Math.max(0, t.maxH))) / N;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    const stride = clamp(Math.floor((2.5 / dpr) / Math.max(1e-9, arcPerSample * z)), 1, Math.max(1, Math.floor(N / 64)));

    // Khi độ gồ ghề nhỏ hơn một pixel, chuyển dần về hình tròn.
    const reliefPx = Math.max(Math.abs(t.maxH), Math.abs(t.minH)) * z;
    const relief = smoothstep(0.15, 0.75, reliefPx);
    const circular = relief === 0;

    const angs = [], hs = [], gh = [], idxRef = [];
    const cs = [], sn = [], ox = [], oy = [];
    function addSample(i) {
      const idx = ((i % N) + N) % N;
      const a = (i / N) * TAU;
      const c = Math.cos(a), s0 = Math.sin(a);
      const g = RS.Terrain.groundHeight(b, a);
      const sh = (g < 0 && b.id === 'earth' ? 0 : g) * relief;
      angs.push(a); hs.push(sh); gh.push(g); idxRef.push(idx);
      cs.push(c); sn.push(s0);
      ox.push(sx + c * (R + sh) * z);
      oy.push(sy - s0 * (R + sh) * z);
    }
    // Lưới lấy mẫu cố định theo thiên thể để đường bao không rung khi camera di chuyển.
    addSample(i0);
    for (let i = (Math.floor(i0 / stride) + 1) * stride; i < i1; i += stride) addSample(i);
    if (i1 > i0) addSample(i1);

    const inner = Math.max(0, R + Math.min(0, t.minH) - R * 0.35);
    const bodyPath = new Path2D();
    if (circular) {
      bodyPath.arc(sx, sy, Math.max(0.1, R * z), 0, TAU);
    } else {
      bodyPath.moveTo(ox[0], oy[0]);
      for (let k = 1; k < angs.length; k++) bodyPath.lineTo(ox[k], oy[k]);
      if (!range.full) {
        const aEnd = angs[angs.length - 1], aStart = angs[0];
        bodyPath.arc(sx, sy, inner * z, -aEnd, -aStart, true);
      }
      bodyPath.closePath();
    }

    ctx.fillStyle = DEEP[b.id] || b.landColor;
    if (!circular && !range.full) {
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.1, (inner + 20) * z), 0, TAU);
      ctx.fill();
    }
    ctx.fill(bodyPath);

    // Khi nhìn cả hành tinh, vành bề mặt dày hơn một chút để vẫn phân biệt được
    // các quần xã. Độ dày thay đổi liên tục theo zoom và trở về đúng độ dày khi tới gần.
    const detailZoom = C.terrain.detailZoom || 0.06;
    const distant = 1 - smoothstep(detailZoom / 4, detailZoom, z);
    const rimFraction = b.id === 'earth' ? 0.075 : 0.085;
    const depth = baseDepth + (R * rimFraction - baseDepth) * distant;

    const ix = new Array(angs.length), iy = new Array(angs.length);
    for (let k = 0; k < angs.length; k++) {
      const r = Math.max(0, R + hs[k] - depth) * z;
      ix[k] = sx + cs[k] * r;
      iy[k] = sy - sn[k] * r;
    }

    const colors = new Array(angs.length);
    for (let k = 0; k < angs.length - 1; k++) {
      const sea = b.id === 'earth' && gh[k] < 0;
      colors[k] = sea ? (gh[k] < -300 ? DEEP_WATER : '#2b6fb8') : surfaceColor(b, idxRef[k]);
    }

    // Gộp các đoạn liền nhau cùng màu thành một vành. Cắt theo đường bao hành tinh
    // để viền ngoài luôn khớp với mặt đất.
    ctx.save();
    ctx.clip(bodyPath);
    let k = 0;
    while (k < angs.length - 1) {
      const color = colors[k];
      let e = k + 1;
      while (e < angs.length - 1 && colors[e] === color) e++;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let j = k; j <= e; j++) {
        if (ox[j] < minX) minX = ox[j];
        if (ix[j] < minX) minX = ix[j];
        if (ox[j] > maxX) maxX = ox[j];
        if (ix[j] > maxX) maxX = ix[j];
        if (oy[j] < minY) minY = oy[j];
        if (iy[j] < minY) minY = iy[j];
        if (oy[j] > maxY) maxY = oy[j];
        if (iy[j] > maxY) maxY = iy[j];
      }
      if (maxX >= -3 && minX <= w + 3 && maxY >= -3 && minY <= h + 3) {
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (circular && k === 0 && e === angs.length - 1) {
          ctx.arc(sx, sy, R * z + 1, 0, TAU);
          ctx.moveTo(sx + Math.max(0, (R - depth) * z), sy);
          ctx.arc(sx, sy, Math.max(0, (R - depth) * z), 0, TAU, true);
          ctx.closePath();
          ctx.fill('evenodd');
        } else if (circular) {
          const a0 = angs[k], a1 = angs[e];
          const overlap = 0.35 / Math.max(1, R * z);
          ctx.arc(sx, sy, R * z + 1, -a1 - overlap, -a0 + overlap);
          ctx.arc(sx, sy, Math.max(0, (R - depth) * z), -a0 + overlap, -a1 - overlap, true);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.moveTo(ox[k], oy[k]);
          for (let j = k + 1; j <= e; j++) ctx.lineTo(ox[j], oy[j]);
          for (let j = e; j >= k; j--) ctx.lineTo(ix[j], iy[j]);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
      k = e;
    }
    ctx.restore();

    // Sóng biển lấp lánh
    if (b.id === 'earth' && cam.zoom > 0.15) {
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = Math.max(1, 1.2 * cam.zoom * 0.8);
      ctx.beginPath();
      let drawing = false;
      for (let k = 0; k < angs.length; k++) {
        const sea = gh[k] < 0 && hs[k] <= 0.01;
        if (!sea) { drawing = false; continue; }
        const a = angs[k];
        const wob = Math.sin(a * b.radius / 35 + time * 2.2) * 1.2 + Math.sin(a * b.radius / 11 - time * 1.3) * 0.5;
        const r = b.radius + wob;
        const X = w / 2 + ((b.x - cam.x) + Math.cos(a) * r) * z, Y = h / 2 - ((b.y - cam.y) + Math.sin(a) * r) * z;
        if (X < -20 || X > w + 20 || Y < -20 || Y > h + 20) { drawing = false; continue; }
        if (!drawing) { ctx.moveTo(X, Y); drawing = true; } else ctx.lineTo(X, Y);
      }
      ctx.stroke();
    }

    drawDecorations(ctx, b, cam, w, h, angs, time);
    if (RS.AltitudeCues) RS.AltitudeCues.drawGround(ctx, b, cam, w, h);
    drawPadsAndSites(ctx, b, cam, w, h);
  }

  // ---------- trang trí: cây, đá, xương rồng, nhà ----------
  function onScreen(X, Y, w, h, m) { return X > -m && X < w + m && Y > -m && Y < h + m; }

  const decorationCache = new WeakMap();
  function drawDecorations(ctx, b, cam, w, h, angs, time) {
    const z = cam.zoom;
    if (z < 0.12 || angs.length < 2) return;
    const px = (x) => w / 2 + (x - cam.x) * z;
    const py = (y) => h / 2 - (y - cam.y) * z;
    const a0 = angs[0], a1 = angs[angs.length - 1];
    const spacing = 14; // m giữa các "ô" trang trí
    const s0 = Math.floor((a0 * b.radius) / spacing), s1 = Math.ceil((a1 * b.radius) / spacing);
    if (s1 - s0 > 4000) return;
    const hash = RS.Terrain.hashInt;
    let cache = decorationCache.get(b);
    const mission = RS.game && RS.game.mission;
    if (!cache || cache.terrain !== b.terrain || cache.mission !== mission ||
        cache.flats !== b.terrain.flats.length || cache.pads !== b.terrain.pads.length) {
      cache = { terrain: b.terrain, mission, flats: b.terrain.flats.length,
        pads: b.terrain.pads.length, map: new Map() };
      decorationCache.set(b, cache);
    }
    const bx = w / 2 + (b.x - cam.x) * z, by = h / 2 - (b.y - cam.y) * z;
    const m0 = ctx.getTransform();
    const cap0 = ctx.lineCap;
    let drawn = 0;
    for (let s = s0; s <= s1 && drawn < 1500; s++) {
      let d = cache.map.get(s);
      if (d === undefined) {
        if (cache.map.size >= 16000) cache.map.clear();
        const jitter = (hash(s, 11) - 0.5) * spacing * 0.8;
        const a = (s * spacing + jitter) / b.radius;
        d = null;
        if (!RS.Terrain.isSea(b, a) && !RS.Terrain.onPad(b, a) &&
            !(RS.AltitudeCues && RS.AltitudeCues.clearsDecoration(RS.game, b, a))) {
          const r = RS.Terrain.surfaceRadius(b, a);
          const co = Math.cos(a), si = Math.sin(a);
          d = { co, si, x: co * r, y: si * r, bio: RS.Terrain.biome(b, a),
            rnd: hash(s, 23), rnd2: hash(s, 37) };
        }
        cache.map.set(s, d);
      }
      if (!d) continue;
      const X = bx + d.x * z, Y = by - d.y * z;
      if (!onScreen(X, Y, w, h, 80)) continue;
      const bio = d.bio, rnd = d.rnd, rnd2 = d.rnd2;
      if (b.id === 'earth' && bio === 1 && rnd >= 0.25 && (1 + rnd2 * 1.5) * z < 1) { drawn++; continue; }
      drawn++;
      // trục y địa phương hướng lên trời, x dọc bề mặt
      const ca = d.si, cb = d.co;
      ctx.setTransform(
        m0.a * ca + m0.c * cb, m0.b * ca + m0.d * cb,
        -m0.a * cb + m0.c * ca, -m0.b * cb + m0.d * ca,
        m0.a * X + m0.c * Y + m0.e, m0.b * X + m0.d * Y + m0.f
      );
      if (b.id === 'earth') {
        if (bio === 2) tree(ctx, z, 9 + rnd * 9, rnd2, false);
        else if (bio === 1) {
          if (rnd < 0.25) tree(ctx, z, 7 + rnd2 * 5, rnd2, false);
          else grassTuft(ctx, z, rnd2);
        } else if (bio === 3) {
          if (rnd < 0.3) cactus(ctx, z, 4 + rnd2 * 3);
          else if (rnd < 0.5) rock(ctx, z, 2 + rnd2 * 3, '#a88a55');
          else dune(ctx, z, rnd2);
        } else if (bio === 4) {
          if (rnd < 0.35) tree(ctx, z, 8 + rnd2 * 6, rnd2, true);
          else rock(ctx, z, 1.5 + rnd2 * 2, '#c9d6e0');
        } else if (bio === 5) {
          rock(ctx, z, 3 + rnd2 * 6, rnd < 0.5 ? '#6d665e' : '#8a8178');
        }
      } else if (b.id === 'mars') {
        if (bio === 4) rock(ctx, z, 2 + rnd2 * 3, '#e6d3c6');
        else if (rnd < 0.55) rock(ctx, z, 1.5 + rnd2 * 4, rnd2 < 0.5 ? '#8c3b20' : '#c46a3e');
      } else {
        if (rnd < 0.45) rock(ctx, z, 1.2 + rnd2 * 3.5, rnd2 < 0.5 ? '#6e6e72' : '#9a9a9e');
      }
    }
    ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e, m0.f);
    ctx.lineCap = cap0;
  }

  function tree(ctx, z, hgt, rnd, snowy) {
    const H = hgt * z;
    if (H < 1.5) { ctx.fillStyle = snowy ? '#3d5a48' : '#2c6b2f'; ctx.fillRect(-1, -2, 2, 2); return; }
    const W = H * (0.45 + rnd * 0.2);
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(-H * 0.05, -H * 0.3, H * 0.1, H * 0.3);
    if (rnd < 0.55 || snowy) {
      // thông
      for (let k = 0; k < 3; k++) {
        const yb = -H * (0.2 + k * 0.25), yt = yb - H * 0.38;
        const ww = W * (1 - k * 0.25);
        ctx.fillStyle = snowy ? (k === 2 ? '#dfeaf0' : '#2f5440') : ['#1f5a28', '#276b30', '#2f7a36'][k];
        ctx.beginPath(); ctx.moveTo(0, yt); ctx.lineTo(-ww / 2, yb); ctx.lineTo(ww / 2, yb); ctx.closePath(); ctx.fill();
        if (snowy && k < 2) {
          ctx.fillStyle = '#eef5f8';
          ctx.beginPath(); ctx.moveTo(0, yt); ctx.lineTo(-ww * 0.22, yt + H * 0.14); ctx.lineTo(ww * 0.22, yt + H * 0.14); ctx.closePath(); ctx.fill();
        }
      }
    } else {
      // cây tán tròn
      ctx.fillStyle = rnd < 0.8 ? '#2f7d32' : '#3f9440';
      ctx.beginPath(); ctx.arc(0, -H * 0.62, W * 0.55, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(-W * 0.15, -H * 0.72, W * 0.25, 0, TAU); ctx.fill();
    }
  }

  function grassTuft(ctx, z, rnd) {
    const H = (1 + rnd * 1.5) * z;
    if (H < 1) return;
    ctx.strokeStyle = '#3d8a36';
    ctx.lineWidth = Math.max(1, 0.25 * z);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-H * 0.5, -H);
    ctx.moveTo(0, 0); ctx.lineTo(0, -H * 1.2);
    ctx.moveTo(0, 0); ctx.lineTo(H * 0.5, -H);
    ctx.stroke();
  }

  function cactus(ctx, z, hgt) {
    const H = hgt * z;
    if (H < 1.5) return;
    ctx.strokeStyle = '#3f8a4a';
    ctx.lineWidth = Math.max(1.2, H * 0.18);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, -H);
    ctx.moveTo(0, -H * 0.45); ctx.lineTo(-H * 0.35, -H * 0.45); ctx.lineTo(-H * 0.35, -H * 0.75);
    ctx.moveTo(0, -H * 0.55); ctx.lineTo(H * 0.35, -H * 0.55); ctx.lineTo(H * 0.35, -H * 0.9);
    ctx.stroke();
  }

  function rock(ctx, z, size, color) {
    const S = size * z;
    if (S < 1.2) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-S * 0.6, 0); ctx.lineTo(-S * 0.35, -S * 0.55); ctx.lineTo(S * 0.1, -S * 0.7);
    ctx.lineTo(S * 0.5, -S * 0.4); ctx.lineTo(S * 0.6, 0); ctx.closePath();
    ctx.fill();
  }

  function dune(ctx, z, rnd) {
    const S = (20 + rnd * 30) * z;
    if (S < 3) return;
    ctx.strokeStyle = 'rgba(150,110,50,0.35)';
    ctx.lineWidth = Math.max(1, 0.6 * z);
    ctx.beginPath();
    ctx.moveTo(-S / 2, 0); ctx.quadraticCurveTo(0, -S * 0.12, S / 2, 0);
    ctx.stroke();
  }

  // ---------- bệ, công trình ----------
  function localFrame(ctx, b, theta, cam, w, h, extra) {
    const z = cam.zoom;
    const r = RS.Terrain.surfaceRadius(b, theta) + (extra || 0);
    const X = w / 2 + (((b.x - cam.x) + (Math.cos(theta) * r))) * z;
    const Y = h / 2 - (((b.y - cam.y) + (Math.sin(theta) * r))) * z;
    ctx.translate(X, Y);
    ctx.rotate(-theta + Math.PI / 2);
    return { X, Y };
  }

  function drawPadsAndSites(ctx, b, cam, w, h) {
    const z = cam.zoom;
    for (const p of b.terrain.pads) {
      const X = w / 2 + (((b.x - cam.x) + (Math.cos(p.theta) * (b.radius + p.level)))) * z;
      const Y = h / 2 - (((b.y - cam.y) + (Math.sin(p.theta) * (b.radius + p.level)))) * z;
      if (!onScreen(X, Y, w, h, 200)) continue;
      ctx.save();
      localFrame(ctx, b, p.theta, cam, w, h);
      const hw = p.half * z;
      ctx.fillStyle = '#6d6f78';
      // Mặt trên của bệ trùng với mặt địa hình dùng để va chạm.
      ctx.fillRect(-hw, 0, hw * 2, 1.5 * z);
      if (hw > 6) {
        ctx.fillStyle = '#f2c230';
        const n = Math.max(2, Math.floor(p.half / 6));
        for (let k = -n; k < n; k++) if ((k + n) % 2 === 0) ctx.fillRect((k * p.half / n) * z, 0, (p.half / n) * z, 0.5 * z);
        ctx.strokeStyle = '#ffe066';
        ctx.lineWidth = Math.max(1, 0.3 * z);
        ctx.beginPath(); ctx.arc(0, 0, Math.min(hw * 0.5, 8 * z), Math.PI, TAU); ctx.stroke();
      }
      if (p.label && hw > 8) {
        ctx.fillStyle = '#ffe066';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.label, 0, -22 * Math.max(z, 0.6) - 6);
      }
      // tháp phóng nhỏ ở bệ phóng
      if (p.id === 'launch' && hw > 4) {
        ctx.strokeStyle = '#b03a3a';
        ctx.lineWidth = Math.max(1, 0.6 * z);
        const tx = hw * 0.8;
        ctx.beginPath();
        ctx.moveTo(tx, -1.5 * z); ctx.lineTo(tx, -40 * z);
        for (let k = 1; k < 6; k++) { ctx.moveTo(tx - 3 * z, -(1.5 + k * 6) * z); ctx.lineTo(tx + 3 * z, -(1.5 + k * 6) * z); }
        ctx.moveTo(tx - 3 * z, -1.5 * z); ctx.lineTo(tx - 3 * z, -40 * z);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawClouds(ctx, b, cam, w, h, time) {
    if (b.id !== 'earth') return;
    const z = cam.zoom;
    if (z < 0.01) return;
    const alt = 4500;
    const r = b.radius + alt;
    const pxPerM = z;
    const count = 90;
    ctx.save();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + time * 0.0008 * (1 + (i % 3) * 0.3);
      const rr = r + Math.sin(i * 7.3) * 600;
      const X = w / 2 + (((b.x - cam.x) + (Math.cos(a) * rr))) * z;
      const Y = h / 2 - (((b.y - cam.y) + (Math.sin(a) * rr))) * z;
      const size = (500 + (i * 97) % 700) * pxPerM;
      if (size < 2 || !onScreen(X, Y, w, h, size * 2)) continue;
      ctx.translate(X, Y);
      ctx.rotate(-a + Math.PI / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(0, 0, size, size * 0.28, 0, 0, TAU);
      ctx.ellipse(size * 0.4, -size * 0.1, size * 0.5, size * 0.22, 0, 0, TAU);
      ctx.ellipse(-size * 0.45, -size * 0.08, size * 0.45, size * 0.2, 0, 0, TAU);
      ctx.fill();
      ctx.rotate(a - Math.PI / 2);
      ctx.translate(-X, -Y);
    }
    ctx.restore();
  }

  function drawBody(ctx, b, cam, w, h, time) {
    const z = cam.zoom;
    const sx = w / 2 + (b.x - cam.x) * z;
    const sy = h / 2 - (b.y - cam.y) * z;
    const r = b.radius * z;
    const outer = (b.radius + (b.terrain ? Math.max(0, b.terrain.maxH) : 0) + (b.atmosphere ? b.atmosphere.height : 0)) * z;
    if (sx + outer * 1.2 < 0 || sx - outer * 1.2 > w || sy + outer * 1.2 < 0 || sy - outer * 1.2 > h) return;
    if (b.atmosphere) {
      const ra = (b.radius + b.atmosphere.height) * z;
      const g = ctx.createRadialGradient(sx, sy, r * 0.95, sx, sy, Math.max(ra, r + 2));
      g.addColorStop(0, b.atmoColor + '0.55)');
      g.addColorStop(1, b.atmoColor + '0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(ra, r + 2), 0, Math.PI * 2); ctx.fill();
    }
    // Cùng một hình vẽ ở mọi mức zoom. Điểm rất nhỏ trên bản đồ được giữ tối thiểu 1.5 px.
    if (r < 1.5) {
      const f = 1.5 / Math.max(r, 0.0001);
      const mini = { x: b.x + (cam.x - b.x) / f, y: b.y + (cam.y - b.y) / f, zoom: z * f };
      drawNear(ctx, b, mini, w, h, time);
    } else {
      drawNear(ctx, b, cam, w, h, time);
    }
    if (b.atmosphere && !RS.AltitudeCues) drawClouds(ctx, b, cam, w, h, time);
    const detailZoom = C.terrain.detailZoom || 0.06;
    const labelAlpha = smoothstep(20, 28, r) * (1 - smoothstep(detailZoom * 0.8, detailZoom, z));
    if (labelAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = labelAlpha;
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.name, sx, sy - (b.radius + Math.max(0, b.terrain ? b.terrain.maxH : 0)) * z - 8);
      ctx.restore();
    }
  }

  function drawOrbits(ctx, bodies, cam, w, h) {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (const b of bodies) {
      if (!b.orbit) continue;
      const p = RS.Planets.byId(bodies, b.orbit.parent);
      const sx = w / 2 + (p.x - cam.x) * cam.zoom;
      const sy = h / 2 - (p.y - cam.y) * cam.zoom;
      const r = b.orbit.radius * cam.zoom;
      if (r < 3 || r > 1e6) continue;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // ---------- phương tiện ----------
  function flame(ctx, x0, W, L, throttle, wide) {
    const fl = L * (0.3 + 0.9 * throttle) * (0.85 + Math.random() * 0.3);
    const layers = [
      [1.0, wide, 'rgba(255,90,20,0.55)'],
      [0.72, wide * 0.65, 'rgba(255,170,50,0.8)'],
      [0.42, wide * 0.35, 'rgba(255,245,200,0.95)'],
    ];
    for (const [len, wd, col] of layers) {
      const f = fl * len;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(x0, -wd); ctx.quadraticCurveTo(x0 - f * 0.5, -wd * 0.8, x0 - f, 0);
      ctx.quadraticCurveTo(x0 - f * 0.5, wd * 0.8, x0, wd);
      ctx.closePath(); ctx.fill();
    }
  }

  function drawRocket(ctx, rk, cam, w, h) {
    if (rk.crashed) return;
    const z = cam.zoom;
    const sx = w / 2 + (rk.x - cam.x) * z;
    const sy = h / 2 - (rk.y - cam.y) * z;
    const def = rk.def || C.rocket;
    const stagesLeft = rk.stages.length - rk.stageIndex;
    const lenM = def.length * (stagesLeft >= 2 ? 1 : 0.6);
    const L = lenM * z;
    const W = def.width * z;
    ctx.save();
    ctx.translate(sx, sy);
    if (L < 10) {
      ctx.rotate(-rk.angle);
      ctx.fillStyle = def.type === 'missile' ? '#ff7b5a' : '#ffe066';
      ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-5, -5); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
      ctx.restore();
      return;
    }
    ctx.rotate(-rk.angle);
    const st = rk.stages[rk.stageIndex];
    const thrusting = st && RS.Rocket.actualThrottle(rk) > 0 && st.fuel > 0;
    if (def.type === 'missile') {
      if (thrusting) flame(ctx, -L / 2 - W * 0.3, W, L * 0.8, RS.Rocket.actualThrottle(rk), W * 0.45);
      // loa phụt
      ctx.fillStyle = '#444';
      ctx.beginPath(); ctx.moveTo(-L / 2, -W * 0.3); ctx.lineTo(-L / 2 - W * 0.35, -W * 0.45); ctx.lineTo(-L / 2 - W * 0.35, W * 0.45); ctx.lineTo(-L / 2, W * 0.3); ctx.closePath(); ctx.fill();
      // thân
      ctx.fillStyle = '#6b7a4a';
      ctx.fillRect(-L / 2, -W / 2, L * 0.78, W);
      ctx.fillStyle = '#3e4a2a';
      ctx.fillRect(-L * 0.05, -W / 2, L * 0.06, W);
      ctx.fillRect(-L * 0.3, -W / 2, L * 0.04, W);
      // đầu đạn
      ctx.fillStyle = '#c9ccd0';
      ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.quadraticCurveTo(L * 0.36, -W / 2, L * 0.28, -W / 2); ctx.lineTo(L * 0.28, W / 2); ctx.quadraticCurveTo(L * 0.36, W / 2, L / 2, 0); ctx.fill();
      ctx.fillStyle = '#d64545';
      ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.lineTo(L * 0.42, -W * 0.22); ctx.lineTo(L * 0.42, W * 0.22); ctx.closePath(); ctx.fill();
      // cánh đuôi + cánh lái
      ctx.fillStyle = '#4d5936';
      for (const s of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(-L * 0.25, s * W / 2); ctx.lineTo(-L / 2 - W * 0.2, s * W * 1.6); ctx.lineTo(-L / 2, s * W / 2); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(L * 0.2, s * W / 2); ctx.lineTo(L * 0.1, s * W * 0.95); ctx.lineTo(L * 0.02, s * W / 2); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (thrusting) flame(ctx, -L / 2 - W * 0.2, W, L, RS.Rocket.actualThrottle(rk), W * 0.42);
    if (def.type === 'lander') {
      // chân đáp
      ctx.strokeStyle = '#b8bcc6';
      ctx.lineWidth = Math.max(1, W * 0.08);
      for (const s of [-1, 1]) {
        // Chân đáp kéo tới đúng mức tiếp đất dùng trong vật lý.
        const foot = -(lenM / 2 + 1.2) * z;
        ctx.beginPath();
        ctx.moveTo(-L * 0.1, s * W * 0.4); ctx.lineTo(-L * 0.42, s * W * 0.95); ctx.lineTo(foot + W * 0.02, s * W * 0.95);
        ctx.moveTo(-L * 0.3, s * W * 0.45); ctx.lineTo(-L * 0.36, s * W * 0.8);
        ctx.stroke();
        ctx.fillStyle = '#555';
        ctx.fillRect(foot, s * W * 0.95 - W * 0.05, W * 0.35, W * 0.1);
      }
      // loa phụt
      ctx.fillStyle = '#3a3a40';
      ctx.beginPath(); ctx.moveTo(-L * 0.36, -W * 0.18); ctx.lineTo(-L / 2 - W * 0.15, -W * 0.32); ctx.lineTo(-L / 2 - W * 0.15, W * 0.32); ctx.lineTo(-L * 0.36, W * 0.18); ctx.closePath(); ctx.fill();
      // thân dưới (bọc vàng)
      ctx.fillStyle = '#d4a93a';
      ctx.fillRect(-L * 0.36, -W / 2, L * 0.42, W);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      for (let k = 0; k < 4; k++) { const x = -L * 0.34 + k * L * 0.1; ctx.beginPath(); ctx.moveTo(x, -W / 2); ctx.lineTo(x, W / 2); ctx.stroke(); }
      // khoang trên
      ctx.fillStyle = '#dfe3ea';
      ctx.beginPath();
      ctx.moveTo(L * 0.06, -W / 2); ctx.lineTo(L * 0.3, -W * 0.38); ctx.lineTo(L * 0.42, -W * 0.2);
      ctx.lineTo(L * 0.42, W * 0.2); ctx.lineTo(L * 0.3, W * 0.38); ctx.lineTo(L * 0.06, W / 2);
      ctx.closePath(); ctx.fill();
      // cửa sổ
      ctx.fillStyle = '#2b4a7a';
      ctx.beginPath(); ctx.arc(L * 0.22, -W * 0.12, W * 0.11, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(L * 0.22, W * 0.12, W * 0.11, 0, TAU); ctx.fill();
      // ăng ten
      ctx.strokeStyle = '#ccc';
      ctx.beginPath(); ctx.moveTo(L * 0.42, 0); ctx.lineTo(L * 0.52, 0); ctx.stroke();
      ctx.restore();
      return;
    }
    // tên lửa 2 tầng
    ctx.fillStyle = '#3a3a40';
    ctx.beginPath(); ctx.moveTo(-L / 2, -W * 0.3); ctx.lineTo(-L / 2 - W * 0.25, -W * 0.42); ctx.lineTo(-L / 2 - W * 0.25, W * 0.42); ctx.lineTo(-L / 2, W * 0.3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ececf2';
    ctx.fillRect(-L / 2, -W / 2, L * 0.75, W);
    if (stagesLeft >= 2) {
      ctx.fillStyle = '#d6d8e0';
      ctx.fillRect(-L / 2, -W / 2, L * 0.45, W);
      ctx.fillStyle = '#2d2f36';
      ctx.fillRect(-L / 2 + L * 0.44, -W / 2, L * 0.015, W);
      // sọc
      ctx.fillStyle = '#d64545';
      ctx.fillRect(-L / 2 + L * 0.08, -W / 2, L * 0.03, W);
    }
    ctx.fillStyle = '#d64545';
    ctx.fillRect(L * 0.05, -W / 2, L * 0.025, W);
    // bóng đổ bên thân
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(-L / 2, W * 0.25, L * 0.75, W * 0.25);
    // cửa sổ
    ctx.fillStyle = '#2b4a7a';
    ctx.beginPath(); ctx.arc(L * 0.15, 0, W * 0.13, 0, TAU); ctx.fill();
    // mũi
    ctx.fillStyle = '#d64545';
    ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.quadraticCurveTo(L * 0.36, -W * 0.5, L * 0.25, -W / 2); ctx.lineTo(L * 0.25, W / 2); ctx.quadraticCurveTo(L * 0.36, W * 0.5, L / 2, 0); ctx.fill();
    // cánh
    ctx.fillStyle = '#b03030';
    ctx.beginPath(); ctx.moveTo(-L / 2 + L * 0.18, -W / 2); ctx.lineTo(-L / 2 - L * 0.02, -W * 1.2); ctx.lineTo(-L / 2, -W / 2); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-L / 2 + L * 0.18, W / 2); ctx.lineTo(-L / 2 - L * 0.02, W * 1.2); ctx.lineTo(-L / 2, W / 2); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawPrediction(ctx, pred, game, cam, w, h) {
    if (!pred || !pred.points || pred.points.length < 2) return;
    const pts = pred.points;
    const body = game.bodies[pred.bodyIndex];
    if (!body || body.id !== pred.bodyId) return;
    const rk = game.rocket;
    const elapsed = Math.max(0, game.simTime - pred.t0);
    const rx = rk.x - body.x, ry = rk.y - body.y;
    const vx = rk.vx - body.vx, vy = rk.vy - body.vy;
    const speed = Math.hypot(vx, vy);

    // Bỏ các điểm đã đi qua theo thời gian mô phỏng, không tìm trên toàn bộ quỹ đạo
    // (quỹ đạo kín có thể quay lại gần vị trí hiện tại).
    let first = Math.max(1, Math.floor(elapsed / C.prediction.dt) + 1);
    while (first < pts.length && pts[first].t <= elapsed) first++;
    while (first > 1 && first - 1 < pts.length && pts[first - 1].t > elapsed) first--;

    // Nếu lực đẩy hoặc lực cản làm tàu vượt thêm vài điểm đã lưu, bỏ nốt các điểm
    // nằm ngay phía sau tàu. Luôn giữ lại điểm va chạm cuối cùng.
    if (!rk.landed && speed > 0.5) {
      while (first < pts.length - 1) {
        const p = pts[first], prev = pts[first - 1];
        const along = (p.x - rx) * vx + (p.y - ry) * vy;
        if (along >= 0) break;
        // Chỉ cắt các điểm gần đầu đường và cùng chiều chuyển động hiện tại.
        const segAlong = (p.x - prev.x) * vx + (p.y - prev.y) * vy;
        if (segAlong <= 0) break;
        first++;
      }
    }

    ctx.save();
    const sx = (x) => w / 2 + (((body.x - cam.x) + (x))) * cam.zoom;
    const sy = (y) => h / 2 - (((body.y - cam.y) + (y))) * cam.zoom;
    const last = pts[pts.length - 1];
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    let px = w / 2 + (rk.x - cam.x) * cam.zoom;
    let py = h / 2 - (rk.y - cam.y) * cam.zoom;

    // Cố định pha nét đứt theo đường đã lưu để nét không chạy theo từng khung hình.
    const k = Math.max(0, Math.min(pts.length - 1, first - 1));
    const pa = pts[k], pb = pts[Math.min(k + 1, pts.length - 1)];
    const f = pb.t > pa.t ? Math.max(0, Math.min(1, (elapsed - pa.t) / (pb.t - pa.t))) : 0;
    const startDistance = pa.distance + (pb.distance - pa.distance) * f;

    const total = Math.max(1e-6, last.distance - startDistance);
    let traveled = 0;
    let dashDistance = 0;

    // Gom nhiều đoạn cùng độ trong suốt để giảm số lệnh vẽ.
    const fadeLevels = 32;
    let bucket = -1;
    function flush() {
      if (bucket < 0) return;
      const u = bucket / (fadeLevels - 1);
      const smooth = u * u * (3 - 2 * u);
      const endAlpha = last.hit ? 0.4 : 0;
      const alpha = endAlpha + (0.9 - endAlpha) * (1 - smooth);
      if (alpha > 0) {
        ctx.strokeStyle = 'rgba(120,255,200,' + alpha.toFixed(3) + ')';
        ctx.stroke();
      }
      bucket = -1;
    }

    const endPoint = last.hit && RS.TimeMarkers ? RS.TimeMarkers.endpoint(pred, game) : null;
    for (let i = first; i < pts.length; i++) {
      const p = endPoint && i === pts.length - 1 ? endPoint : pts[i];
      const nx = sx(p.x), ny = sy(p.y);
      const len = Math.hypot(nx - px, ny - py);
      if (len < 1e-6) continue;
      const u = Math.min(1, (traveled + len * 0.5 / Math.max(cam.zoom, 1e-9)) / total);
      const nextBucket = Math.min(fadeLevels - 1, Math.round(u * (fadeLevels - 1)));
      if (nextBucket !== bucket) {
        flush();
        bucket = nextBucket;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineDashOffset = -((startDistance * cam.zoom + dashDistance) % 12);
      }
      ctx.lineTo(nx, ny);
      traveled += len / Math.max(cam.zoom, 1e-9);
      dashDistance += len;
      px = nx; py = ny;
    }
    flush();

    if (last.hit && elapsed <= last.t) {
      // Đưa dấu X về đúng mặt địa hình (điểm cuối có thể nằm dưới bề mặt).
      let mx = last.x, my = last.y;
      if (pred.impact) {
        const hb = RS.Planets.byId(game.bodies, pred.impact.bodyId);
        if (hb) {
          const rr = RS.Terrain.surfaceRadius(hb, pred.impact.angle);
          mx = hb.x + Math.cos(pred.impact.angle) * rr - body.x;
          my = hb.y + Math.sin(pred.impact.angle) * rr - body.y;
        }
      }
      const lx = sx(mx), ly = sy(my);
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = 'rgba(255,90,90,0.9)';
      ctx.beginPath(); ctx.moveTo(lx - 6, ly - 6); ctx.lineTo(lx + 6, ly + 6); ctx.moveTo(lx + 6, ly - 6); ctx.lineTo(lx - 6, ly + 6); ctx.stroke();
    }
    ctx.restore();
  }

  function drawMinimap(ctx, game, w, h) {
    const maps = RS.Guidance.mapLayout(game, w, h);
    const R = maps.main;
    const mx = R.x, my = R.y, mw = R.w, mh = R.h;
    const size = Math.min(mw, mh);
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(mx + 0.5, my + 0.5, mw - 1, mh - 1, 6);
    else ctx.rect(mx, my, mw, mh);
    ctx.fillStyle = 'rgb(8,12,28)';
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.save(); ctx.clip();
    const bodies = game.bodies;
    let extX = 0, extY = 0;
    for (const b of bodies) if (b.orbit) {
      extX = Math.max(extX, b.orbit.radius + b.radius);
      extY = Math.max(extY, b.orbit.radius + b.radius);
    }
    const ext = Math.max(extX, extY, Math.hypot(game.rocket.x, game.rocket.y)) * 1.1;
    // Giữ nguyên tỉ lệ; thêm tiêu đề nhỏ ở góc trên.
    const head = 16;
    const s = Math.max(1, mh - head) / 2 / ext;
    const cx = mx + mw / 2, cy = my + head + (mh - head) / 2;
    // Cho phép toàn bộ hệ hiển thị trong vùng bản đồ, kể cả khi tiêu đề chiếm một phần.
    for (const b of bodies) if (b.orbit) {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(cx, cy, b.orbit.radius * s, 0, Math.PI * 2); ctx.stroke();
    }
    for (const b of bodies) {
      ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.arc(cx + b.x * s, cy - b.y * s, Math.max(2, b.radius * s), 0, Math.PI * 2); ctx.fill();
    }
    const rk = game.rocket;
    ctx.fillStyle = '#ffe066';
    ctx.beginPath(); ctx.arc(cx + rk.x * s, cy - rk.y * s, 2.5, 0, Math.PI * 2); ctx.fill();
    // khung nhìn camera
    const vw = (w / game.cam.zoom) * s, vh = (h / game.cam.zoom) * s;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect(cx + game.cam.x * s - vw / 2, cy - game.cam.y * s - vh / 2, Math.min(vw, mw), Math.min(vh, mh));
    ctx.restore();
    ctx.fillStyle = 'rgba(5,8,20,0.75)'; ctx.fillRect(mx + 2, my + 1, mw - 4, head);
    ctx.fillStyle = '#8fb8ff'; ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('BẢN ĐỒ TOÀN HỆ', mx + 6, my + 1 + head / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(mx + 0.5, my + 0.5, mw - 1, mh - 1, 6);
    else ctx.rect(mx, my, mw, mh);
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.stroke();
    ctx.restore();
    RS.Guidance.drawMinimap(ctx, game, cx, cy, s, mx, my, size, maps);
  }


  // ---------- đối tượng nhiệm vụ ----------
  function drawTargets(ctx, game, cam, w, h) {
    const m = game.mission;
    if (!m) return;
    const z = cam.zoom;
    const time = game.simTime;
    for (const tg of m.targets || []) {
      const b = RS.Planets.byId(game.bodies, tg.body);
      const r = RS.Terrain.surfaceRadius(b, tg.theta) + (tg.alt || 0);
      const X = w / 2 + (((b.x - cam.x) + (Math.cos(tg.theta) * r))) * z;
      const Y = h / 2 - (((b.y - cam.y) + (Math.sin(tg.theta) * r))) * z;
      const destroyed = tg.destroyed;
      if (onScreen(X, Y, w, h, 120)) {
        ctx.save();
        ctx.translate(X, Y);
        if (tg.kind !== 'plane') ctx.rotate(-tg.theta + Math.PI / 2);
        if (destroyed) drawWreck(ctx, z, tg.kind);
        else if (tg.kind === 'bunker') drawBunker(ctx, z);
        else if (tg.kind === 'ship') drawShip(ctx, z, tg.dir, time);
        else if (tg.kind === 'plane') drawPlane(ctx, z, tg, b);
        ctx.restore();
      }
    }
    // thành phố
    if (m.city) {
      const b = RS.Planets.byId(game.bodies, m.city.body);
      const th = m.city.theta;
      const r = RS.Terrain.surfaceRadius(b, th);
      const X = w / 2 + (((b.x - cam.x) + (Math.cos(th) * r))) * z;
      const Y = h / 2 - (((b.y - cam.y) + (Math.sin(th) * r))) * z;
      if (onScreen(X, Y, w, h, 600)) {
        ctx.save();
        ctx.translate(X, Y);
        ctx.rotate(-th + Math.PI / 2);
        drawCity(ctx, z, m.city.destroyed);
        ctx.restore();
      }
    }
    // vật thể đạn đạo
    const inc = m.incoming;
    if (inc) {
      const X = w / 2 + (inc.x - cam.x) * z;
      const Y = h / 2 - (inc.y - cam.y) * z;
      if (inc.alive) {
        ctx.save();
        ctx.translate(X, Y);
        ctx.rotate(-Math.atan2(inc.vy, inc.vx));
        const L = Math.max(8, 6 * z);
        ctx.fillStyle = '#ffb347';
        ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.lineTo(-L / 2, -L * 0.2); ctx.lineTo(-L / 2, L * 0.2); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    // trạm vũ trụ
    if (m.station) {
      const sp = m.def.stationPos(game, m);
      const X = w / 2 + (sp.x - cam.x) * z;
      const Y = h / 2 - (sp.y - cam.y) * z;
      ctx.save();
      ctx.translate(X, Y);
      const S = Math.max(10, 30 * z);
      ctx.fillStyle = '#cfd6e4';
      ctx.fillRect(-S * 0.15, -S * 0.15, S * 0.3, S * 0.3);
      ctx.fillStyle = '#2f5fb0';
      ctx.fillRect(-S * 0.9, -S * 0.12, S * 0.6, S * 0.24);
      ctx.fillRect(S * 0.3, -S * 0.12, S * 0.6, S * 0.24);
      ctx.strokeStyle = '#9fb4d8';
      ctx.lineWidth = 1;
      for (let k = 1; k < 4; k++) {
        ctx.beginPath(); ctx.moveTo(-S * 0.9 + k * S * 0.15, -S * 0.12); ctx.lineTo(-S * 0.9 + k * S * 0.15, S * 0.12); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(S * 0.3 + k * S * 0.15, -S * 0.12); ctx.lineTo(S * 0.3 + k * S * 0.15, S * 0.12); ctx.stroke();
      }
      ctx.restore();
    }
    // dấu đón đầu
    if (m.leadHint && game.state !== 'menu') {
      const L = m.leadHint;
      const X = w / 2 + (L.x - cam.x) * z;
      const Y = h / 2 - (L.y - cam.y) * z;
      if (onScreen(X, Y, w, h, 20)) {
        ctx.save();
        ctx.strokeStyle = '#ffe066';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(X, Y - 9); ctx.lineTo(X + 9, Y); ctx.lineTo(X, Y + 9); ctx.lineTo(X - 9, Y); ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }
    // điểm rơi dự đoán của tên lửa so với mục tiêu
    if (m.def.missile && game.prediction && game.prediction.impact && !game.rocket.crashed && !game.rocket.landed) {
      const imp = game.prediction.impact;
      const b = RS.Planets.byId(game.bodies, imp.bodyId);
      if (b) {
        const r = RS.Terrain.surfaceRadius(b, imp.angle);
        const X = w / 2 + (((b.x - cam.x) + (Math.cos(imp.angle) * r))) * z;
        const Y = h / 2 - (((b.y - cam.y) + (Math.sin(imp.angle) * r))) * z;
        if (onScreen(X, Y, w, h, 20)) {
          ctx.save();
          ctx.strokeStyle = '#ff5a5a';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(X, Y, 8, 0, TAU); ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  function drawBunker(ctx, z) {
    const S = Math.max(0.6, z);
    ctx.fillStyle = '#6b6f5a';
    ctx.beginPath();
    ctx.moveTo(-22 * S, 0); ctx.lineTo(-18 * S, -10 * S); ctx.lineTo(18 * S, -10 * S); ctx.lineTo(22 * S, 0); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4f5344';
    ctx.fillRect(-10 * S, -16 * S, 20 * S, 6 * S);
    ctx.fillStyle = '#222';
    ctx.fillRect(-6 * S, -8 * S, 4 * S, 3 * S);
    ctx.fillRect(2 * S, -8 * S, 4 * S, 3 * S);
    // cột cờ
    ctx.strokeStyle = '#ddd'; ctx.lineWidth = Math.max(1, S);
    ctx.beginPath(); ctx.moveTo(14 * S, -10 * S); ctx.lineTo(14 * S, -26 * S); ctx.stroke();
    ctx.fillStyle = '#d64545';
    ctx.fillRect(14 * S, -26 * S, 7 * S, 4 * S);
  }

  function drawShip(ctx, z, dir, time) {
    const S = Math.max(0.5, z);
    ctx.scale(dir < 0 ? -1 : 1, 1);
    const bob = -(0.5 + 0.5 * Math.sin(time * 1.5)) * 0.6 * S;
    ctx.translate(0, bob);
    ctx.fillStyle = '#5b6470';
    ctx.beginPath();
    ctx.moveTo(-40 * S, -6 * S); ctx.lineTo(36 * S, -6 * S); ctx.lineTo(46 * S, -1 * S); ctx.lineTo(34 * S, 3 * S); ctx.lineTo(-36 * S, 3 * S);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8d97a5';
    ctx.fillRect(-22 * S, -16 * S, 26 * S, 10 * S);
    ctx.fillRect(-8 * S, -24 * S, 10 * S, 8 * S);
    ctx.fillStyle = '#3b414a';
    ctx.fillRect(-2 * S, -32 * S, 2 * S, 8 * S);
    // pháo
    ctx.fillStyle = '#2f343b';
    ctx.fillRect(14 * S, -11 * S, 10 * S, 5 * S);
    ctx.fillRect(22 * S, -10 * S, 10 * S, 1.5 * S);
  }

  function drawPlane(ctx, z, tg, b) {
    const S = Math.max(0.6, z);
    const dir = tg.dir || 1;
    // hướng bay theo tiếp tuyến
    const head = tg.theta + (dir > 0 ? 0 : Math.PI);
    ctx.rotate(-head);
    ctx.fillStyle = '#9aa3ad';
    ctx.beginPath();
    ctx.moveTo(16 * S, 0); ctx.lineTo(8 * S, -2.5 * S); ctx.lineTo(-12 * S, -2.5 * S); ctx.lineTo(-16 * S, -8 * S);
    ctx.lineTo(-18 * S, -8 * S); ctx.lineTo(-16 * S, 0); ctx.lineTo(-18 * S, 2 * S); ctx.lineTo(-12 * S, 2.5 * S); ctx.lineTo(8 * S, 2.5 * S);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#6d7680';
    ctx.beginPath(); ctx.moveTo(2 * S, 0); ctx.lineTo(-8 * S, 12 * S); ctx.lineTo(-12 * S, 12 * S); ctx.lineTo(-5 * S, 0); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(2 * S, 0); ctx.lineTo(-6 * S, -9 * S); ctx.lineTo(-10 * S, -9 * S); ctx.lineTo(-5 * S, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2b4a7a';
    ctx.beginPath(); ctx.arc(9 * S, -0.5 * S, 1.8 * S, 0, TAU); ctx.fill();
  }

  function drawWreck(ctx, z, kind) {
    const S = Math.max(0.5, z);
    ctx.fillStyle = '#2a2420';
    ctx.beginPath();
    ctx.moveTo(-24 * S, 0); ctx.lineTo(-14 * S, -6 * S); ctx.lineTo(-4 * S, -3 * S); ctx.lineTo(8 * S, -8 * S); ctx.lineTo(20 * S, -2 * S); ctx.lineTo(24 * S, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(80,80,80,0.5)';
    ctx.beginPath(); ctx.arc(0, -14 * S, 10 * S, 0, TAU); ctx.fill();
  }

  function drawCity(ctx, z, destroyed) {
    const S = z;
    if (S < 0.02) return;
    const hs = [40, 70, 55, 90, 35, 60, 80, 45, 65, 50];
    for (let i = 0; i < hs.length; i++) {
      const x = (-450 + i * 95) * S;
      const bw = 60 * S, bh = hs[i] * S * (destroyed ? 0.35 : 1);
      if (bw < 0.7) continue;
      ctx.fillStyle = destroyed ? '#4a4038' : ['#8d99ae', '#a8b4c8', '#7b879c'][i % 3];
      ctx.fillRect(x, -bh, bw, bh);
      if (!destroyed && bw > 6) {
        ctx.fillStyle = '#ffe9a0';
        for (let yy = 6; yy < hs[i] - 6; yy += 12) for (let xx = 8; xx < 52; xx += 14) {
          if ((i * 7 + yy + xx) % 3 === 0) continue;
          ctx.fillRect(x + xx * S, -bh + yy * S, 6 * S, 6 * S);
        }
      }
    }
  }

  // ---------- thước tỉ lệ trên màn hình ----------
  let showRulers = true;
  let rulerObstacles = null;

  function cleanNumber(v) { return Number(v.toPrecision(12)); }

  function formatDistance(m, rounded) {
    if (!Number.isFinite(m)) return '—';
    if (m === 0) return '0';
    let km = m >= 1000;
    let v = km ? m / 1000 : m;
    if (rounded) {
      v = Number(v.toPrecision(3));
      if (!km && v >= 1000) { km = true; v /= 1000; }
    }
    if (!km && Math.abs(v) >= 999.95) { km = true; v = m / 1000; }
    return RS.fmtNum(v) + (km ? ' km' : ' m');
  }

  function rulerScale(z) {
    // Bước 1, 2, 5 × 10^n mét nhỏ nhất có độ dài từ 60 px (không quá 150 px).
    const target = 60 / z;
    const base = Math.pow(10, Math.floor(Math.log10(target)));
    let step = cleanNumber(base * 10);
    for (const m of [1, 2, 5, 10]) {
      const candidate = cleanNumber(m * base);
      if (candidate * z >= 60 - 1e-9) { step = candidate; break; }
    }
    // Chia 10 để mỗi vạch phụ cũng là 1, 2 hoặc 5 × 10^n mét.
    return { step, spacing: step * z, divisions: 10 };
  }

  const rulerRects = [];
  function drawRulers(ctx, game, w, h) {
    rulerRects.length = 0;
    if (!showRulers || game.state === 'menu') return;
    const z = game.cam.zoom;
    if (!(z > 0) || w < 320 || h < 200) return;
    const { step, spacing, divisions } = rulerScale(z);

    if (!rulerObstacles) {
      rulerObstacles = ['hud', 'missions', 'h-target'].map((id) => document.getElementById(id)).filter(Boolean);
    }
    const panels = [];
    for (const el of rulerObstacles) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) panels.push(r);
    }

    const hHeight = 38;
    const hBottom = h - 10;
    const hTop = hBottom - hHeight;
    const maps = RS.Guidance.mapLayout(game, w, h);
    let right = w - 12 - (RS.ThrottleLever ? RS.ThrottleLever.mapOffset(game) : 0);
    for (const m of [maps.local, maps.main]) {
      if (m && m.y + m.h + 26 > hTop) right = Math.min(right, m.x - 8);
    }
    const vWidth = 80;
    const vBottom = hTop - 4;

    // Ưu tiên thước dọc sát mép trái, dưới HUD.
    // Màn hình thấp thì chuyển thước sang bên phải HUD.
    function verticalRange(x) {
      let top = 10, bottom = vBottom;
      for (const p of panels) {
        if (p.right + 6 > x && p.left - 6 < x + vWidth && p.bottom + 6 > top && p.top - 6 < bottom) {
          top = Math.max(top, p.bottom + 8);
        }
      }
      return [top, bottom];
    }
    let left = 10;
    let vr = verticalRange(left);
    if (vr[1] - vr[0] < 200) {
      for (const p of panels) {
        if (p.left >= w / 2) continue;
        const x = Math.ceil(p.right + 8);
        const candidate = verticalRange(x);
        if (x + vWidth < right && candidate[1] - candidate[0] > vr[1] - vr[0]) {
          left = x;
          vr = candidate;
        }
      }
    }

    let hLeft = left, hRight = right;
    for (const p of panels) {
      if (p.bottom + 4 > hTop && p.top - 4 < hBottom) {
        if (p.left >= w / 2) hRight = Math.min(hRight, p.left - 8);
        else hLeft = Math.max(hLeft, Math.ceil(p.right + 8));
      }
    }

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.shadowBlur = 0;
    const font = '11px "Segoe UI", Roboto, Arial, sans-serif';
    ctx.font = font;

    function background(x, y, width, height) {
      rulerRects.push({ x, y, w: width, h: height });
      ctx.fillStyle = 'rgba(8,12,28,0.72)';
      ctx.fillRect(x, y, width, height);
    }
    function axis(horizontal, x0, y0, length) {
      const dx = horizontal ? 1 : 0, dy = horizontal ? 0 : -1;
      const nx = horizontal ? 0 : 1, ny = horizontal ? 1 : 0;
      function tick(d, size) {
        const x = x0 + dx * d, y = y0 + dy * d;
        ctx.moveTo(x, y);
        ctx.lineTo(x + nx * size, y + ny * size);
      }
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(235,240,255,0.55)';
      const minorCount = Math.floor(length / (spacing / divisions) + 1e-9);
      for (let i = 1; i <= minorCount; i++) {
        if (i % divisions !== 0) tick(i * spacing / divisions, i % 5 === 0 ? 5 : 3);
      }
      ctx.stroke();

      ctx.beginPath();
      ctx.strokeStyle = 'rgba(245,248,255,0.95)';
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + dx * length, y0 + dy * length);
      const majorCount = Math.floor(length / spacing + 1e-9);
      for (let i = 0; i <= majorCount; i++) tick(i * spacing, 10);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = horizontal ? 'center' : 'left';
      ctx.textBaseline = horizontal ? 'top' : 'middle';
      for (let i = 0; i <= majorCount; i++) {
        const d = i * spacing;
        const label = formatDistance(cleanNumber(i * step), false);
        ctx.fillText(label, x0 + dx * d + (horizontal ? 0 : 15), y0 + dy * d + (horizontal ? 13 : 0));
      }
    }

    if (hRight - hLeft >= 120) {
      background(hLeft, hTop, hRight - hLeft, hHeight);
      const x0 = hLeft + 14;
      const length = hRight - 44 - x0;
      axis(true, x0, hTop + 7, length);
      ctx.fillStyle = '#8fb8ff';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('Ox →', hRight - 6, hTop + hHeight / 2);

      let info = 'Màn hình: ' + formatDistance(w / z, true) + ' × ' + formatDistance(h / z, true) + '   (G: ẩn thước)';
      ctx.font = '12px "Segoe UI", Roboto, Arial, sans-serif';
      if (ctx.measureText(info).width + 16 > hRight - 10) info = formatDistance(w / z, true) + ' × ' + formatDistance(h / z, true);
      const infoW = Math.ceil(ctx.measureText(info).width) + 16;
      const infoX = Math.max(10, hRight - infoW);
      const infoY = hTop - 26;
      background(infoX, infoY, infoW, 22);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(info, infoX + 8, infoY + 11);
      ctx.font = font;
    }

    if (vr[1] - vr[0] >= 100) {
      background(left, vr[0], vWidth, vr[1] - vr[0]);
      const y0 = vr[1] - 12;
      axis(false, left + 8, y0, y0 - (vr[0] + 24));
      ctx.fillStyle = '#8fb8ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Oy ↑', left + 8, vr[0] + 4);
    }
    ctx.restore();
  }

  const shakeOffset = { x: 0, y: 0 };

  RS.Render = {
    draw(ctx, game, w, h) {
      let cam = game.cam;
      const sh = RS.Particles.shake(shakeOffset);
      if (cam.zoom > 0 && (sh.x || sh.y)) {
        cam = { x: cam.x - sh.x / cam.zoom, y: cam.y + sh.y / cam.zoom, zoom: cam.zoom, targetZoom: cam.targetZoom };
      }
      if (RS.AltitudeCues) RS.AltitudeCues.begin();
      const sky = drawSky(ctx, game, w, h);
      drawStars(ctx, w, h, cam, sky);
      drawOrbits(ctx, game.bodies, cam, w, h);
      for (const b of game.bodies) drawBody(ctx, b, cam, w, h, game.simTime);
      if (RS.AltitudeCues) RS.AltitudeCues.draw(ctx, game, cam, w, h);
      if (game.state !== 'menu' && !game.rocket.crashed) drawPrediction(ctx, game.prediction, game, cam, w, h);
      if (RS.TargetPath) RS.TargetPath.draw(ctx, game, cam, w, h);
      drawTargets(ctx, game, cam, w, h);
      RS.Guidance.drawPaths(ctx, game, cam, w, h);
      drawRocket(ctx, game.rocket, cam, w, h);
      RS.Particles.draw(ctx, game, cam, w, h);
      drawRulers(ctx, game, w, h);
      const L = RS.Guidance.layout(ctx, game, cam, w, h, showRulers);
      RS.Guidance.lastLayout = L;
      RS.Guidance.drawBodyArrows(ctx, L);
      drawMinimap(ctx, game, w, h);
      RS.Guidance.draw(ctx, game, cam, w, h, L);
      if (RS.TargetPath) RS.TargetPath.drawMarkers(ctx, game, w, h, L);
      RS.TimeMarkers.draw(ctx, game.prediction, game, cam, w, h, L);
    },
    rulerRects,
    toggleRulers() {
      showRulers = !showRulers;
      return showRulers;
    },
  };
})();
