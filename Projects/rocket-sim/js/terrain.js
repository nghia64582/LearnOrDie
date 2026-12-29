// rocket-sim – địa hình thủ tục quanh chu vi thiên thể: độ cao, biển, quần xã sinh vật, bệ phẳng.
// Góc θ tính quanh tâm thiên thể (rad). Độ cao tính bằng mét so với bán kính danh nghĩa (mực nước biển).
(function () {
  'use strict';
  const RS = window.RS;
  const C = RS.CONFIG;
  const TAU = Math.PI * 2;

  function hashInt(i, seed) {
    let h = Math.imul(i | 0, 374761393) + Math.imul(seed | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  // Nhiễu 1D tuần hoàn với chu kỳ `period` (số nguyên ô).
  function pnoise(x, period, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const a = hashInt(((i % period) + period) % period, seed);
    const b = hashInt((((i + 1) % period) + period) % period, seed);
    return a + (b - a) * u;
  }

  function fbm(theta, freq, oct, seed) {
    let sum = 0, amp = 1, norm = 0, f = freq;
    for (let o = 0; o < oct; o++) {
      sum += amp * pnoise((theta / TAU) * f, f, seed + o * 101);
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  }

  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const wrapAngle = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
  const angleDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

  // Quần xã: mã số
  const BIOME = { SEA: 0, GRASS: 1, FOREST: 2, DESERT: 3, ICE: 4, MOUNTAIN: 5, ROCK: 6, MARIA: 7, DUNE: 8 };
  const BIOME_NAME = ['Biển', 'Đồng cỏ', 'Rừng', 'Sa mạc', 'Băng tuyết', 'Núi đá', 'Đá', 'Biển bazan', 'Cồn cát'];

  function generate(body) {
    const T = (C.terrain && C.terrain[body.id]) || {};
    const N = T.samples || 8192;
    const seed = T.seed || 1;
    const h = new Float32Array(N);
    const bio = new Uint8Array(N);
    const moist = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TAU;
      const lat = Math.sin(th); // +1 cực trên, -1 cực dưới
      const alat = Math.abs(lat);
      if (body.id === 'earth') {
        const cont = fbm(th, 5, 4, seed);
        const hills = fbm(th, 60, 4, seed + 7);
        const ridge = 1 - Math.abs(2 * fbm(th, 23, 4, seed + 13) - 1);
        const m = fbm(th, 9, 3, seed + 29);
        moist[i] = m;
        const landness = cont - (T.seaLevel != null ? T.seaLevel : 0.5);
        if (landness < 0) {
          // đáy biển, không dùng để va chạm (mặt nước phẳng)
          h[i] = Math.max(-1500, landness * 6000);
          bio[i] = BIOME.SEA;
        } else {
          let e = 40 + landness * 1400 + (hills - 0.5) * 260;
          const mtn = smooth(0.55, 0.95, ridge) * smooth(0.0, 0.25, landness + 0.05);
          e += mtn * (T.mountainHeight || 2600) * (0.5 + 0.5 * hills);
          h[i] = Math.max(3, e);
          if (e > (T.mountainLine || 1100)) bio[i] = BIOME.MOUNTAIN;
          else if (alat < 0.62 && m < 0.4) bio[i] = BIOME.DESERT;
          else if (m > 0.52) bio[i] = BIOME.FOREST;
          else bio[i] = BIOME.GRASS;
        }
        // Mũ băng ở hai cực (kể cả biển đóng băng)
        const polar = smooth(T.polarStart || 0.9, (T.polarStart || 0.9) + 0.05, alat + (fbm(th, 30, 2, seed + 3) - 0.5) * 0.06);
        if (polar > 0.5) {
          bio[i] = BIOME.ICE;
          if (h[i] < 0) h[i] = 2;
          h[i] += polar * 60;
        }
      } else if (body.id === 'mars') {
        const base = fbm(th, 7, 4, seed);
        const hills = fbm(th, 70, 4, seed + 5);
        let e = (base - 0.5) * 1800 + (hills - 0.5) * 300;
        bio[i] = hills > 0.62 ? BIOME.DUNE : BIOME.ROCK;
        h[i] = e;
        if (alat > (T.polarStart || 0.93)) { bio[i] = BIOME.ICE; }
      } else {
        const base = fbm(th, 6, 4, seed);
        const hills = fbm(th, 50, 3, seed + 5);
        const maria = fbm(th, 4, 2, seed + 17);
        h[i] = (base - 0.5) * 900 + (hills - 0.5) * 160 - (maria < 0.42 ? 250 : 0);
        bio[i] = maria < 0.42 ? BIOME.MARIA : BIOME.ROCK;
      }
    }
    // Hố va chạm cho Mặt Trăng và Sao Hỏa
    if (body.id !== 'earth') {
      const count = T.craters || 40;
      for (let c = 0; c < count; c++) {
        const ca = hashInt(c, seed + 500) * TAU;
        const w = (150 + hashInt(c, seed + 600) * 1400); // bề rộng (m)
        const depth = w * (0.08 + 0.08 * hashInt(c, seed + 700));
        const half = (w * 1.6) / body.radius;
        const i0 = Math.floor(((ca - half) / TAU) * N), i1 = Math.ceil(((ca + half) / TAU) * N);
        for (let i = i0; i <= i1; i++) {
          const idx = ((i % N) + N) % N;
          const d = angleDiff((idx / N) * TAU, ca) * body.radius / (w / 2); // -1..1 trong lòng hố
          const ad = Math.abs(d);
          if (ad > 1.6) continue;
          let dh;
          if (ad < 1) dh = -depth * (1 - d * d) + depth * 0.25 * smooth(0.7, 1, ad);
          else dh = depth * 0.25 * (1 - smooth(1, 1.6, ad));
          h[idx] += dh;
        }
      }
    }
    body.terrain = { N, h, bio, moist, flats: [], pads: [], maxH: 0, minH: 0 };
    recomputeRange(body);
  }

  function recomputeRange(body) {
    const t = body.terrain;
    let mx = -Infinity, mn = Infinity;
    for (let i = 0; i < t.N; i++) { if (t.h[i] > mx) mx = t.h[i]; if (t.h[i] < mn) mn = t.h[i]; }
    t.maxH = mx; t.minH = mn;
  }

  function rawHeight(body, theta) {
    const t = body.terrain;
    const x = (wrapAngle(theta) / TAU) * t.N;
    const i = Math.floor(x);
    const f = x - i;
    const a = t.h[i % t.N], b = t.h[(i + 1) % t.N];
    return a + (b - a) * f;
  }

  function indexAt(body, theta) {
    const t = body.terrain;
    return Math.round((wrapAngle(theta) / TAU) * t.N) % t.N;
  }

  RS.Terrain = {
    BIOME, BIOME_NAME, wrapAngle, angleDiff, hashInt, fbm,

    init(bodies) {
      for (const b of bodies) generate(b);
    },

    // Làm phẳng một đoạn bề mặt quanh góc theta, rộng `width` mét (có đoạn chuyển tiếp `blend` mét).
    flatten(body, theta, width, blend) {
      const t = body.terrain;
      const target = Math.max(0, rawHeight(body, theta));
      t.flats.push({ theta: wrapAngle(theta), half: width / 2, blend: blend || width * 0.6, level: target });
      return target;
    },

    clearFlats(bodies) {
      for (const b of bodies) { b.terrain.flats = []; b.terrain.pads = []; }
    },

    // Độ cao bề mặt rắn (m). Biển: trả về đáy biển (âm).
    groundHeight(body, theta) {
      let h = rawHeight(body, theta);
      const flats = body.terrain.flats;
      for (let k = 0; k < flats.length; k++) {
        const f = flats[k];
        const d = Math.abs(angleDiff(theta, f.theta)) * body.radius;
        if (d <= f.half) return f.level;
        if (d < f.half + f.blend) {
          const u = smooth(0, 1, (d - f.half) / f.blend);
          h = f.level + (h - f.level) * u;
        }
      }
      return h;
    },

    isSea(body, theta) {
      if (body.id !== 'earth') return false;
      const i = indexAt(body, theta);
      if (body.terrain.bio[i] !== BIOME.SEA) return false;
      // bệ / đoạn phẳng trên biển không có
      return RS.Terrain.groundHeight(body, theta) < 0;
    },

    // Độ cao bề mặt để va chạm / đứng: mặt nước biển = 0.
    surfaceHeight(body, theta) {
      const h = RS.Terrain.groundHeight(body, theta);
      return h < 0 && body.id === 'earth' ? 0 : h;
    },

    surfaceRadius(body, theta) {
      return body.radius + RS.Terrain.surfaceHeight(body, theta);
    },

    biome(body, theta) {
      return body.terrain.bio[indexAt(body, theta)];
    },

    biomeName(body, theta) {
      if (RS.Terrain.onPad(body, theta)) return 'Bệ';
      return BIOME_NAME[RS.Terrain.biome(body, theta)];
    },

    onPad(body, theta) {
      for (const p of body.terrain.pads) {
        if (Math.abs(angleDiff(theta, p.theta)) * body.radius <= p.half) return p;
      }
      return null;
    },

    // Độ dốc (rad) của bề mặt, dấu theo chiều tăng θ.
    slope(body, theta) {
      const d = 12 / body.radius;
      const h1 = RS.Terrain.surfaceHeight(body, theta - d), h2 = RS.Terrain.surfaceHeight(body, theta + d);
      return Math.atan2(h2 - h1, 2 * 12);
    },

    // Pháp tuyến bề mặt hướng ra ngoài tại góc theta.
    normal(body, theta, out) {
      const s = RS.Terrain.slope(body, theta);
      const ux = Math.cos(theta), uy = Math.sin(theta);
      const tx = -uy, ty = ux;
      const k = Math.tan(s);
      let nx = ux - tx * k, ny = uy - ty * k;
      const l = Math.hypot(nx, ny) || 1;
      out = out || {};
      out.x = nx / l; out.y = ny / l;
      return out;
    },

    // Điểm trên bề mặt (toạ độ thế giới).
    surfacePoint(body, theta, extra) {
      const r = RS.Terrain.surfaceRadius(body, theta) + (extra || 0);
      return { x: body.x + Math.cos(theta) * r, y: body.y + Math.sin(theta) * r };
    },

    // Khoảng cách từ điểm (x, y) tới bề mặt bên dưới (âm = đã chìm vào trong).
    altitude(body, x, y) {
      const dx = x - body.x, dy = y - body.y;
      return Math.hypot(dx, dy) - RS.Terrain.surfaceRadius(body, Math.atan2(dy, dx));
    },

    // Tìm một góc có quần xã thuộc danh sách, gần góc `near` nhất, cách các điểm `avoid` ít nhất `gap` m.
    findAngle(body, near, biomes, avoid, gap) {
      const N = body.terrain.N;
      const start = Math.round((wrapAngle(near) / TAU) * N);
      for (let k = 0; k < N; k++) {
        for (const dir of [1, -1]) {
          const i = ((start + dir * k) % N + N) % N;
          const th = (i / N) * TAU;
          const b = RS.Terrain.biome(body, th);
          if (!biomes.includes(b)) continue;
          if (RS.Terrain.isSea(body, th) && !biomes.includes(BIOME.SEA)) continue;
          let ok = true;
          for (const a of avoid || []) if (Math.abs(angleDiff(th, a)) * body.radius < (gap || 0)) ok = false;
          // đoạn xung quanh phải cùng loại (không sát bờ)
          for (const off of [-300, 300]) {
            const bb = RS.Terrain.biome(body, th + off / body.radius);
            if (biomes.includes(BIOME.SEA) ? bb !== BIOME.SEA : bb === BIOME.SEA) ok = false;
          }
          if (ok) return th;
          if (k === 0) break;
        }
      }
      return wrapAngle(near);
    },
  };
})();
