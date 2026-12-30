// rocket-sim – vật trang trí theo độ cao để cảm nhận tốc độ; không có va chạm.
(function () {
  'use strict';
  const RS = window.RS;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mod = (a, n) => ((a % n) + n) % n;
  const hash = (i, s) => RS.Terrain.hashInt(i, s);
  const stats = { houses: 0, trees: 0, boats: 0, smallBirds: 0, largeBirds: 0, clouds: 0, planes: 0 };
  let gameRef = null;

  // Độ cao tính bằng mét trên Trái Đất; Sao Hỏa thu nhỏ theo độ dày khí quyển.
  const BANDS = {
    ground: [0, 300],
    smallBirds: [100, 1500],
    largeBirds: [1000, 4000],
    clouds: [3000, 10000],
    planes: [8000, 10000],
  };

  function supported(b) { return !!b && !!b.atmosphere && (b.id === 'earth' || b.id === 'mars'); }

  function grid(b, spacing) {
    const n = Math.max(1, Math.round(TAU * b.radius / spacing));
    return { n, step: TAU / n };
  }

  // Thu nhỏ theo zoom nhưng không biến mất quá nhanh khi lùi camera.
  function visualZoom(z) {
    return z >= 0.65 ? z : 0.65 * Math.pow(z / 0.65, 0.78);
  }

  function view(b, cam, w, h, margin) {
    const dx = cam.x - b.x, dy = cam.y - b.y;
    const dc = Math.hypot(dx, dy);
    const R = Math.hypot(w, h) / 2 / cam.zoom + (margin || 0);
    return {
      dc, R, center: Math.atan2(dy, dx),
      half: R >= dc ? Math.PI : Math.min(Math.PI, Math.asin(R / dc) + 0.002),
      min: Math.max(0, dc - R), max: dc + R,
    };
  }

  function screen(b, cam, w, h, a, r) {
    return {
      x: w / 2 + ((b.x - cam.x) + Math.cos(a) * r) * cam.zoom,
      y: h / 2 - ((b.y - cam.y) + Math.sin(a) * r) * cam.zoom,
    };
  }

  function blockedGround(game, b, a, clearance) {
    const T = RS.Terrain;
    for (const p of b.terrain.pads) {
      if (Math.abs(T.angleDiff(a, p.theta)) * b.radius < p.half + clearance) return true;
    }
    if (!game || !game.mission) return false;
    const m = game.mission;
    for (const t of m.targets || []) {
      if (t.body === b.id && !t.alt && Math.abs(T.angleDiff(a, t.theta)) * b.radius < 120 + clearance) return true;
    }
    if (m.city && m.city.body === b.id && Math.abs(T.angleDiff(a, m.city.theta)) * b.radius < 950) return true;
    return false;
  }

  // Các điểm nhà và cây lớn thay thế trang trí nhỏ tại cùng vị trí.
  function groundAt(b, raw, game) {
    const g = grid(b, b.id === 'mars' ? 260 : 105);
    const i = mod(raw, g.n);
    const seed = b.id === 'mars' ? 811 : 711;
    const a = (i + 0.15 + hash(i, seed) * 0.7) * g.step;
    const T = RS.Terrain;
    if (T.isSea(b, a)) return null;
    const village = hash(mod(Math.floor(i / 6), Math.ceil(g.n / 6)), seed + 1);
    const pick = hash(i, seed + 2);
    const bio = T.biome(b, a);
    let kind;
    if (b.id === 'mars') {
      if (pick > 0.45) return null;
      kind = 'habitat';
    } else if (pick < (village > 0.3 ? 0.62 : 0.12)) kind = 'house';
    else if (pick < 0.94 && (bio === 1 || bio === 2 || bio === 4)) kind = 'tree';
    else if (bio === 3 && pick < 0.8) kind = 'house';
    else return null;
    if (Math.abs(T.slope(b, a)) > (kind === 'tree' ? 0.65 : 0.28)) return null;
    if (blockedGround(game, b, a, 30)) return null;
    const v = hash(i, seed + 3), v2 = hash(i, seed + 4);
    return {
      kind, a, bio, v, v2,
      width: kind === 'tree' ? 18 + v * 12 : kind === 'habitat' ? 30 + v * 24 : 18 + v * 18,
      height: kind === 'tree' ? 28 + v2 * 22 : kind === 'habitat' ? 17 + v2 * 10 : 13 + v2 * 12,
    };
  }

  const groundCaches = new WeakMap();
  function groundCached(b, i, game) {
    let c = groundCaches.get(b);
    if (!c || c.mission !== (game && game.mission) || c.pads !== b.terrain.pads.length) {
      c = { mission: game && game.mission, pads: b.terrain.pads.length, map: new Map() };
      groundCaches.set(b, c);
    }
    const g = grid(b, b.id === 'mars' ? 260 : 105);
    const k = mod(i, g.n);
    if (!c.map.has(k)) {
      if (c.map.size >= 6000) c.map.clear();
      c.map.set(k, groundAt(b, k, game));
    }
    return c.map.get(k);
  }

  function clearsDecoration(game, b, a) {
    if (!supported(b) || !b.terrain) return false;
    const g = grid(b, b.id === 'mars' ? 260 : 105);
    const i = Math.floor(RS.Terrain.wrapAngle(a) / g.step);
    for (let k = i - 1; k <= i + 1; k++) {
      const o = groundCached(b, k, game);
      if (o && Math.abs(RS.Terrain.angleDiff(a, o.a)) * b.radius < o.width * 0.5 + 9) return true;
    }
    return false;
  }

  function drawHouse(ctx, o) {
    const W = o.width, H = o.height;
    const walls = o.bio === 3 ? ['#e8d2a6', '#dcc39b', '#efdfbd'] : ['#f2e6cc', '#e9c99e', '#dce4e8', '#f0d8c8'];
    const roofs = o.bio === 4 ? ['#e9f2f7', '#dbe8f2'] : ['#a94f3d', '#6f536f', '#446b8e', '#9b643e'];
    const wallH = H * 0.62;
    ctx.fillStyle = '#6f6255';
    ctx.fillRect(-W / 2 - 1, -1, W + 2, 5);
    ctx.fillStyle = walls[Math.floor(o.v * walls.length) % walls.length];
    ctx.fillRect(-W / 2, -wallH, W, wallH + 0.5);
    ctx.fillStyle = 'rgba(60,45,35,0.12)';
    ctx.fillRect(W * 0.25, -wallH, W * 0.25, wallH);
    ctx.fillStyle = '#805b49';
    ctx.fillRect(W * 0.19, -H * 0.98, W * 0.1, H * 0.3);
    ctx.fillStyle = roofs[Math.floor(o.v2 * roofs.length) % roofs.length];
    ctx.beginPath();
    ctx.moveTo(-W * 0.6, -wallH + 0.5); ctx.lineTo(0, -H); ctx.lineTo(W * 0.6, -wallH + 0.5);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#79543a';
    ctx.fillRect(-W * 0.08, -wallH * 0.68, W * 0.16, wallH * 0.68);
    ctx.fillStyle = '#5e91ad';
    ctx.fillRect(-W * 0.36, -wallH * 0.7, W * 0.17, wallH * 0.32);
    ctx.fillRect(W * 0.19, -wallH * 0.7, W * 0.17, wallH * 0.32);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(-W * 0.275, -wallH * 0.7); ctx.lineTo(-W * 0.275, -wallH * 0.38);
    ctx.moveTo(W * 0.275, -wallH * 0.7); ctx.lineTo(W * 0.275, -wallH * 0.38);
    ctx.stroke();
  }

  function drawTallTree(ctx, o) {
    const H = o.height, W = o.width;
    ctx.fillStyle = '#65452e';
    ctx.fillRect(-W * 0.07, -H * 0.55, W * 0.14, H * 0.55 + 2);
    const leaves = o.bio === 4 ? ['#52756a', '#83a99a', '#e1edf0'] :
      o.v2 < 0.5 ? ['#246d35', '#347f3c', '#4b9345'] : ['#397d32', '#528f38', '#6ca746'];
    const blobs = [[-0.25, -0.58, 0.3], [0.25, -0.6, 0.3], [0, -0.74, 0.36], [-0.03, -0.5, 0.34]];
    ctx.fillStyle = leaves[0];
    ctx.beginPath();
    for (const p of blobs) {
      ctx.moveTo(p[0] * W + p[2] * W, p[1] * H);
      ctx.ellipse(p[0] * W, p[1] * H, p[2] * W, p[2] * H * 0.7, 0, 0, TAU);
    }
    ctx.fill();
    ctx.fillStyle = leaves[1];
    ctx.beginPath(); ctx.ellipse(-W * 0.1, -H * 0.7, W * 0.3, H * 0.21, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = leaves[2];
    ctx.beginPath(); ctx.ellipse(-W * 0.16, -H * 0.79, W * 0.17, H * 0.1, -0.3, 0, TAU); ctx.fill();
  }

  function drawHabitat(ctx, o) {
    const W = o.width, H = o.height;
    ctx.fillStyle = '#8c7b70'; ctx.fillRect(-W * 0.56, -1, W * 1.12, 4);
    ctx.fillStyle = '#d8cfc3';
    ctx.beginPath(); ctx.ellipse(0, 0, W / 2, H, 0, Math.PI, TAU); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b96f4b'; ctx.fillRect(-W / 2, -H * 0.25, W, H * 0.17);
    ctx.fillStyle = '#46677d';
    for (const x of [-0.25, 0, 0.25]) {
      ctx.beginPath(); ctx.arc(x * W, -H * 0.52, H * 0.11, 0, TAU); ctx.fill();
    }
    ctx.strokeStyle = '#b7afa7'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W * 0.15, -H * 0.95); ctx.lineTo(W * 0.15, -H * 1.4); ctx.stroke();
  }

  let atlas = null;
  const atlases = [];
  function allocate(width, height) {
    width += 4; height += 4;
    if (!atlas || width > atlas.width || height > atlas.height) {
      atlas = document.createElement('canvas');
      atlas.width = Math.max(2048, width); atlas.height = Math.max(2048, height);
      atlas.cx = 0; atlas.cy = 0; atlas.row = 0;
      atlases.push(atlas);
    }
    if (atlas.cx + width > atlas.width) {
      atlas.cx = 0; atlas.cy += atlas.row; atlas.row = 0;
    }
    if (atlas.cy + height > atlas.height) {
      atlas = null;
      return allocate(width - 4, height - 4);
    }
    const out = { canvas: atlas, x: atlas.cx + 2, y: atlas.cy + 2 };
    atlas.cx += width; atlas.row = Math.max(atlas.row, height);
    return out;
  }

  // Bộ nhớ ảnh được giới hạn; khi đầy sẽ tạo lại các ảnh đang cần.
  let groundGeneration = 0;
  function limitAtlas() {
    if (atlases.length < 3) return;
    for (const a of atlases) { a.width = 1; a.height = 1; }
    atlases.length = 0; atlas = null;
    groundGeneration++;
    birdSprites.clear();
  }

  function sprite(keyStore, left, top, width, height, scale, drawFn) {
    const sw = Math.ceil(width * scale), sh = Math.ceil(height * scale);
    const a = allocate(sw, sh);
    const c = a.canvas.getContext('2d');
    c.save();
    c.translate(a.x, a.y); c.scale(scale, scale); c.translate(-left, -top);
    c.beginPath();
    drawFn(c);
    c.restore();
    return { canvas: a.canvas, x: a.x, y: a.y, sw, sh, left, top,
      width: sw / scale, height: sh / scale, generation: groundGeneration };
  }

  const birdSprites = new Map();
  function birdSprite(flap, large, gull) {
    const frames = large ? 6 : 12;
    const f = clamp(Math.round((flap + 1) / 2 * frames), 0, frames);
    const key = (large ? (gull ? 'g' : 'e') : 's') + f;
    let sp = birdSprites.get(key);
    if (!sp) {
      const value = f / frames * 2 - 1;
      sp = sprite(null, -0.7, -0.7, 1.4, 1.4, 80, (c) => {
        c.scale(1 / 64, 1 / 64);
        drawBird(c, 64, value, large, gull);
      });
      birdSprites.set(key, sp);
    }
    return sp;
  }

  function drawGround(ctx, b, cam, w, h) {
    if (!supported(b) || !b.terrain) return;
    const game = RS.game;
    const z = cam.zoom;
    if (z < 0.045) return;
    const V = view(b, cam, w, h, 80);
    const t = b.terrain;
    if (V.min > b.radius + Math.max(0, t.maxH || 0) + 100 || V.max < b.radius + Math.min(0, t.minH || 0) - 20) return;
    const g = grid(b, b.id === 'mars' ? 260 : 105);
    let i0 = Math.floor((V.center - V.half) / g.step), i1 = Math.ceil((V.center + V.half) / g.step);
    if (i1 - i0 + 1 >= g.n) { i0 = 0; i1 = g.n - 1; }
    const fade = clamp((z - 0.045) / 0.045, 0, 1);
    const m0 = ctx.getTransform();
    const alpha0 = ctx.globalAlpha;
    ctx.globalAlpha = alpha0 * fade;
    const ox = w / 2 + (b.x - cam.x) * z, oy = h / 2 - (b.y - cam.y) * z;
    const level = z > 1.5 ? 3 : z > 0.45 ? 1.5 : 0.45;
    for (let i = i0; i <= i1; i++) {
      const o = groundCached(b, i, game);
      if (!o) continue;
      if (o.wx === undefined) {
        const r = RS.Terrain.surfaceRadius(b, o.a);
        o.co = Math.cos(o.a); o.si = Math.sin(o.a);
        o.wx = o.co * r; o.wy = o.si * r;
      }
      const x = ox + o.wx * z, y = oy - o.wy * z;
      const m = o.height * z + o.width * z + 4;
      if (x < -m || x > w + m || y < -m || y > h + m) continue;
      let sp = o.sprite;
      if (!sp || sp.generation !== groundGeneration || sp.level !== level) {
        const width = o.width * 1.3 + 6, height = o.height * 1.5 + 12;
        sp = sprite(o, -width / 2, -o.height * 1.5 - 4, width, height, level, (c) => drawGroundShape(c, o));
        sp.level = level; o.sprite = sp;
      }
      // rotate(-a + PI/2), scale(z,z)
      const ca = o.si * z, cb = o.co * z;
      ctx.setTransform(
        m0.a * ca + m0.c * cb, m0.b * ca + m0.d * cb,
        -m0.a * cb + m0.c * ca, -m0.b * cb + m0.d * ca,
        m0.a * x + m0.c * y + m0.e, m0.b * x + m0.d * y + m0.f
      );
      ctx.drawImage(sp.canvas, sp.x, sp.y, sp.sw, sp.sh, sp.left, sp.top, sp.width, sp.height);
      if (o.kind === 'tree') stats.trees++; else stats.houses++;
    }
    ctx.setTransform(m0);
    ctx.globalAlpha = alpha0;
  }
  function drawGroundShape(ctx, o) {
    if (o.kind === 'house') drawHouse(ctx, o);
    else if (o.kind === 'tree') drawTallTree(ctx, o);
    else drawHabitat(ctx, o);
  }

  let planeSprite = null;
  const sprites = {};
  function cloudSprite(mars) {
    const key = mars ? 'mars' : 'earth';
    if (sprites[key]) return sprites[key];
    const c = document.createElement('canvas');
    c.width = 256; c.height = 112;
    const x = c.getContext('2d');
    const color = mars ? '225,177,145' : '255,255,255';
    const puffs = [
      [55, 70, 49, 23], [88, 56, 52, 34], [126, 43, 55, 39],
      [166, 55, 52, 32], [202, 70, 45, 22], [128, 73, 88, 25]
    ];
    for (const p of puffs) {
      x.save();
      x.translate(p[0], p[1]); x.scale(p[2], p[3]);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, 'rgba(' + color + ',0.48)');
      g.addColorStop(0.55, 'rgba(' + color + ',0.32)');
      g.addColorStop(1, 'rgba(' + color + ',0)');
      x.fillStyle = g;
      x.beginPath(); x.arc(0, 0, 1, 0, TAU); x.fill();
      x.restore();
    }
    sprites[key] = c;
    return c;
  }

  function drawBird(ctx, size, flap, large, gull) {
    const s = size / 2;
    if (!large) {
      ctx.strokeStyle = '#253247';
      ctx.lineWidth = Math.max(1.3, size * 0.13);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-s, -s * 0.15 - flap * s * 0.65);
      ctx.quadraticCurveTo(-s * 0.45, -s * 0.65 - flap * s * 0.15, 0, 0);
      ctx.quadraticCurveTo(s * 0.45, -s * 0.65 - flap * s * 0.15, s, -s * 0.15 - flap * s * 0.65);
      ctx.stroke();
      return;
    }
    const lift = flap * s * 0.25;
    ctx.fillStyle = gull ? '#f4f5f2' : '#5d4434';
    ctx.strokeStyle = gull ? '#536173' : '#3d2d26';
    ctx.lineWidth = Math.max(0.8, size * 0.025);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-s * 0.4, -s * 0.32 - lift * 0.5);
    ctx.lineTo(-s, -s * 0.22 - lift);
    ctx.lineTo(-s * 0.76, s * 0.02 - lift * 0.8);
    ctx.lineTo(-s * 0.4, 0);
    ctx.lineTo(-s * 0.12, s * 0.13);
    ctx.lineTo(0, s * 0.23);
    ctx.lineTo(s * 0.13, s * 0.12);
    ctx.lineTo(s * 0.4, 0);
    ctx.lineTo(s * 0.76, s * 0.02 - lift * 0.8);
    ctx.lineTo(s, -s * 0.22 - lift);
    ctx.lineTo(s * 0.4, -s * 0.32 - lift * 0.5);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = gull ? '#ffffff' : '#e5d8bd';
    ctx.beginPath(); ctx.arc(s * 0.08, -s * 0.08, Math.max(1, s * 0.12), 0, TAU); ctx.fill();
    ctx.fillStyle = '#d9a441';
    ctx.beginPath(); ctx.moveTo(s * 0.17, -s * 0.12); ctx.lineTo(s * 0.3, -s * 0.06); ctx.lineTo(s * 0.17, 0); ctx.closePath(); ctx.fill();
  }

  function drawPlane(ctx, length) {
    ctx.save();
    ctx.scale(length / 30, length / 30);
    ctx.fillStyle = '#aeb6c0';
    ctx.strokeStyle = '#6f7a88';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-10, -1); ctx.lineTo(-14, -8); ctx.lineTo(-11, -8);
    ctx.lineTo(-5, -2); ctx.lineTo(10, -2);
    ctx.quadraticCurveTo(16, -1.5, 16, 0.5);
    ctx.quadraticCurveTo(15, 2.5, 10, 2.5);
    ctx.lineTo(-12, 2); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#8d97a3';
    ctx.beginPath(); ctx.moveTo(3, 0); ctx.lineTo(-5, 7); ctx.lineTo(-9, 7); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#dce1e6';
    ctx.beginPath(); ctx.moveTo(2, -1); ctx.lineTo(-6, -7); ctx.lineTo(-9, -7); ctx.lineTo(-4, -1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#596575';
    for (let x = -3; x <= 7; x += 3) ctx.fillRect(x, -0.8, 1.3, 1.3);
    ctx.fillRect(11, -1, 2, 1.3);
    ctx.restore();
  }

  const airCache = new Map();
  const LAYERS = [
    { kind: 'clouds', band: 'clouds', layers: 6, spacing: 1100, speed: 5, seed: 101, margin: 1300 },
    { kind: 'planes', band: 'planes', layers: 2, spacing: 1100, speed: 65, seed: 201, margin: 1000 },
    { kind: 'largeBirds', band: 'largeBirds', layers: 3, spacing: 420, speed: 10, seed: 301, margin: 100 },
    { kind: 'smallBirds', band: 'smallBirds', layers: 3, spacing: 190, speed: 5, seed: 401, margin: 100 },
  ];

  function excludedPlane(game, b, p) {
    const m = game.mission;
    if (!m) return false;
    for (const t of m.targets || []) {
      if (t.kind !== 'plane' || t.body !== b.id) continue;
      const tp = RS.Missions.targetPos(game, t);
      if (Math.hypot(tp.x - p.x, tp.y - p.y) < 2000) return true;
    }
    return false;
  }

  // Đặt phép biến đổi cho vật thể; trạng thái chung được khôi phục một lần cuối khung.
  let frameCtx = null, frameMatrix = null;
  function place(ctx, x, y, a, flip, alpha, extra) {
    const m = frameMatrix;
    let ca, cb;
    if (extra) {
      const rot = -a + Math.PI / 2 + extra;
      ca = Math.cos(rot); cb = Math.sin(rot);
    } else {
      ca = Math.sin(a); cb = Math.cos(a);
    }
    const da = flip ? -ca : ca, db = flip ? -cb : cb;
    ctx.setTransform(
      m.a * da + m.c * db, m.b * da + m.d * db,
      -m.a * cb + m.c * ca, -m.b * cb + m.d * ca,
      m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f
    );
    ctx.globalAlpha = alpha;
  }

  let trailCanvas = null;
  function contrailSprite() {
    if (trailCanvas) return trailCanvas;
    const c = document.createElement('canvas');
    c.width = 128; c.height = 8;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 128, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.5)');
    x.fillStyle = g;
    x.fillRect(0, 3, 128, 2);
    x.globalAlpha = 0.35;
    x.fillRect(0, 2, 128, 1);
    x.fillRect(0, 5, 128, 1);
    trailCanvas = c;
    return c;
  }

  function drawSeaBoats(ctx, b, cam, w, h, time) {
    if (b.id !== 'earth' || cam.zoom < 0.05) return;
    const V = view(b, cam, w, h, 60);
    if (V.min > b.radius + 30 || V.max < b.radius - 10) return;
    const g = grid(b, 180);
    const shift = time * 2 / b.radius;
    const c = V.center - shift;
    let i0 = Math.floor((c - V.half) / g.step), i1 = Math.ceil((c + V.half) / g.step);
    if (i1 - i0 + 1 > 400) { // chỉ cần các thuyền gần camera khi số ô quá lớn
      const lim = 200;
      const mid = Math.floor(c / g.step);
      i0 = Math.max(i0, mid - lim); i1 = Math.min(i1, mid + lim);
    }
    for (let i = i0; i <= i1; i++) {
      const k = mod(i, g.n);
      if (hash(k, 501) > 0.5) continue;
      const a = (i + 0.2 + hash(k, 502) * 0.6) * g.step + shift;
      if (!RS.Terrain.isSea(b, a) || blockedGround(gameRef, b, a, 180)) continue;
      const p = screen(b, cam, w, h, a, b.radius);
      if (p.x < -40 || p.x > w + 40 || p.y < -60 || p.y > h + 60) continue;
      const z = cam.zoom;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(-a + Math.PI / 2); ctx.scale(z, z);
      ctx.globalAlpha = clamp((z - 0.05) / 0.05, 0, 1);
      ctx.fillStyle = '#7d5140';
      ctx.beginPath(); ctx.moveTo(-10, -3); ctx.lineTo(11, -3); ctx.lineTo(7, 1); ctx.lineTo(-7, 1); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#514438'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, -3); ctx.lineTo(0, -21); ctx.stroke();
      ctx.fillStyle = '#f3efe3';
      ctx.beginPath(); ctx.moveTo(1, -20); ctx.lineTo(9, -5); ctx.lineTo(1, -5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#d7b58b';
      ctx.beginPath(); ctx.moveTo(-1, -17); ctx.lineTo(-7, -5); ctx.lineTo(-1, -5); ctx.closePath(); ctx.fill();
      ctx.restore();
      stats.boats++;
    }
  }

  function begin() {
    for (const k in stats) stats[k] = 0;
    limitAtlas();
  }

  function draw(ctx, game, cam, w, h) {
    gameRef = game;
    if (game.state === 'menu' || !game.rocket) return;
    const time = game.simTime;
    frameCtx = ctx; frameMatrix = ctx.getTransform();
    ctx.save();
    for (const b of game.bodies) {
      if (!supported(b) || !b.terrain) continue;
      const mars = b.id === 'mars';
      const ratio = b.atmosphere.height / 12000;
      const z = cam.zoom;
      const maxH = Math.max(0, b.terrain.maxH || 0);

      if (z < 0.002) continue;
      drawSeaBoats(ctx, b, cam, w, h, time);

      for (const L of LAYERS) {
        if (mars && L.kind !== 'clouds') continue;
        const isBird = L.kind === 'smallBirds' || L.kind === 'largeBirds';
        const vz = visualZoom(z);
        if (L.kind === 'smallBirds' && 10 * vz < 2.5) continue;
        if (L.kind === 'largeBirds' && 40 * vz < 2.5) continue;
        if (L.kind === 'planes' && 32 * vz < 2) continue;
        if (L.kind === 'clouds' && 1000 * z < 3) continue;

        const g = grid(b, L.spacing * (mars ? 1.5 : 1));
        const fullZoom = L.kind === 'clouds' ? 0.12 : L.kind === 'planes' ? 0.10 :
          L.kind === 'largeBirds' ? 0.30 : 0.55;
        const keep = z >= fullZoom ? 1 : Math.max(0.04, Math.pow(z / fullZoom, 1.35));
        for (let j = 0; j < L.layers; j++) {
          const lo = L.band === 'clouds' ? BANDS.clouds[0] : BANDS[L.band][0];
          const hi = BANDS[L.band][1];
          const a0 = (lo + (hi - lo) * j / L.layers) * ratio;
          const a1 = (lo + (hi - lo) * (j + 1) / L.layers) * ratio;
          const V = view(b, cam, w, h, L.margin);
          const baseMin = isBird ? b.radius + Math.min(0, b.terrain.minH || 0) : b.radius;
          const baseMax = isBird ? b.radius + maxH : Math.max(b.radius, b.radius + maxH - a0 + 150);
          if (V.max < baseMin + a0 - L.margin || V.min > baseMax + a1 + L.margin) continue;

          const dir = (j + L.layers + (L.seed % 2)) % 2 === 0 ? 1 : -1;
          const omega = dir * L.speed * (0.85 + 0.1 * (j % 4)) / (b.radius + (a0 + a1) / 2);
          const shift = omega * time;
          const c = V.center - shift;
          let i0 = Math.floor((c - V.half) / g.step), i1 = Math.ceil((c + V.half) / g.step);
          if (i1 - i0 + 1 >= g.n) { i0 = 0; i1 = g.n - 1; }
          if (i1 - i0 + 1 > 600) {
            const mid = Math.floor(c / g.step);
            i0 = mid - 300; i1 = mid + 300;
          }

          for (let i = i0; i <= i1; i++) {
            const k = mod(i, g.n);
            const sd = L.seed + j * 17 + (mars ? 1000 : 0);
            const r0 = hash(k, sd);
            const rank = hash(k, sd + 9);
            if (rank > keep) continue;
            const lodAlpha = keep >= 1 ? 1 : clamp((keep - rank) / Math.max(0.001, keep * 0.2), 0, 1);

            if (r0 > (L.kind === 'planes' ? 0.72 : L.kind === 'clouds' ? (mars ? 0.4 : 0.78) : 0.82)) continue;
            const ck = k * 64 + j;
            let cache = airCache.get(sd);
            if (!cache) { cache = new Map(); airCache.set(sd, cache); }
            let vals = cache.get(ck);
            if (!vals) {
              if (cache.size >= 4000) cache.clear();
              vals = [hash(k, sd + 1), hash(k, sd + 2), hash(k, sd + 3), hash(k, sd + 4)];
              cache.set(ck, vals);
            }
            const r1 = vals[0], r2 = vals[1], r3 = vals[2], r4 = vals[3];
            const a = (i + 0.08 + 0.84 * r1) * g.step + shift;
            const alt = a0 + (a1 - a0) * (0.12 + 0.76 * r2);
            let r = b.radius + alt;
            if (isBird) r = RS.Terrain.surfaceRadius(b, a) + alt;
            else {
              // Mây và máy bay luôn nằm trên địa hình cao.
              const terrain = RS.Terrain.surfaceRadius(b, a);
              if (r < terrain + 150) r = terrain + 150;
            }
            const p = screen(b, cam, w, h, a, r);
            const margin = L.margin * Math.max(z, isBird || L.kind === 'planes' ? vz : z) + 30;
            if (p.x < -margin || p.x > w + margin || p.y < -margin || p.y > h + margin) continue;

            const phase = r4 * TAU;
            if (L.kind === 'clouds') {
              const width = (500 + r3 * 750) * (mars ? 0.85 : 1);
              const height = width * (0.32 + r0 * 0.1);
              const W = width * z, H = height * z / 0.8;
              if (W < 3) continue;
              const base = mars ? 0.42 : alt / ratio > 7500 ? 0.56 : 0.82;
              const alpha = lodAlpha * base * clamp((W - 3) / 12, 0, 1);
              place(ctx, p.x, p.y, a, false, alpha, 0);
              ctx.drawImage(cloudSprite(mars), -W / 2, -H / 2, W, H);
              stats.clouds++;
            } else if (L.kind === 'planes') {
              const world = { x: b.x + Math.cos(a) * r, y: b.y + Math.sin(a) * r };
              if (excludedPlane(game, b, world)) continue;
              const length = (22 + r3 * 12) * vz;
              if (length < 2.5) continue;
              const alpha = lodAlpha * clamp((length - 2.5) / 4, 0, 1);
              const tail = 350 + r4 * 400;
              place(ctx, p.x, p.y, a, dir < 0, alpha, 0);
              const thickness = Math.max(1.5, 3.5 * vz) * 3;
              ctx.drawImage(contrailSprite(), -tail * z, -thickness / 2, tail * z, thickness);
              ctx.globalAlpha = alpha * 0.9;
              const pp = planeSprite || (planeSprite = sprite(null, -16, -10, 34, 19, 4, (c) => drawPlane(c, 30)));
              // Máy bay có thể nằm trong atlas đã bị giải phóng.
              const pl = pp.generation === groundGeneration ? pp :
                (planeSprite = sprite(null, -16, -10, 34, 19, 4, (c) => drawPlane(c, 30)));
              ctx.drawImage(pl.canvas, pl.x, pl.y, pl.sw, pl.sh,
                pl.left * length / 30, pl.top * length / 30, pl.width * length / 30, pl.height * length / 30);
              stats.planes++;
            } else if (L.kind === 'smallBirds') {
              const count = 4 + Math.floor(r3 * 5);
              const size = (9 + r4 * 3) * vz;
              if (size < 2.5) continue;
              place(ctx, p.x, p.y, a, false, lodAlpha * 0.9 * clamp((size - 2.5) / 3, 0, 1), 0);
              ctx.strokeStyle = '#253247';
              ctx.lineWidth = Math.max(1.3, size * 0.13);
              ctx.lineCap = 'round';
              ctx.beginPath();
              for (let n = 0; n < count; n++) {
                const side = n % 2 === 0 ? -1 : 1;
                const rank = Math.ceil(n / 2);
                const x = (-dir * rank * 13 + Math.sin(time * 0.8 + n + phase) * 2) * z;
                const y = (side * rank * (7 + r1 * 4) + Math.sin(time * 1.1 + n * 1.7 + phase) * 2.5) * z;
                const bs = size * (0.9 + 0.1 * (n % 3)) / 2;
                const flap = Math.sin(time * (8 + n * 0.3) + phase + n);
                const tip = y - bs * 0.15 - flap * bs * 0.65;
                const ctrl = y - bs * 0.65 - flap * bs * 0.15;
                ctx.moveTo(x - bs, tip);
                ctx.quadraticCurveTo(x - bs * 0.45, ctrl, x, y);
                ctx.quadraticCurveTo(x + bs * 0.45, ctrl, x + bs, tip);
              }
              ctx.stroke();
              stats.smallBirds++;
            } else {
              const gull = RS.Terrain.isSea(b, a) || r3 > 0.62;
              const size = (26 + r4 * 14) * vz;
              if (size < 2.5) continue;
              const drift = Math.sin(time * 0.25 + phase) * 18;
              place(ctx, p.x + Math.cos(a) * drift * z, p.y - Math.sin(a) * drift * z,
                a, dir < 0, lodAlpha * clamp((size - 2.5) / 4, 0, 1), Math.sin(time * 0.3 + phase) * 0.08);
              const cycle = mod(time + r2 * 10, 7);
              const flap = cycle < 1.4 ? Math.sin(time * 5 + phase) * Math.sin(cycle / 1.4 * Math.PI) : 0;
              const bp = birdSprite(flap, true, gull);
              ctx.drawImage(bp.canvas, bp.x, bp.y, bp.sw, bp.sh,
                bp.left * size, bp.top * size, bp.width * size, bp.height * size);
              stats.largeBirds++;
            }
          }
        }
      }
    }
    ctx.restore();
    frameCtx = null; frameMatrix = null;
  }

  RS.AltitudeCues = { BANDS, begin, draw, drawGround, clearsDecoration, stats };
})();
