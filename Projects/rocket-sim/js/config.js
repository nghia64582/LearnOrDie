// rocket-sim – toàn bộ thông số chỉnh được nằm ở đây.
// Đơn vị: mét (m), giây (s), kilôgam (kg), Newton (N). Trục Y hướng lên.
(function () {
  'use strict';
  const RS = (window.RS = window.RS || {});

  RS.CONFIG = {
    G: 1.0,                 // Hằng số hấp dẫn (đã gộp vào khối lượng hành tinh: mu = G * mass)
    dt: 1 / 120,            // Bước vật lý cố định (s)
    maxStepsPerFrame: 1500, // Giới hạn số bước vật lý mỗi khung hình (tránh treo máy khi tua 1000x)
    // Tốc độ thay đổi ga khi giữ W/S, tính theo thời gian thực, dùng cho mọi phương tiện.
    throttleBands: [
      { from: 0.00, to: 0.10, rate: 0.05 }, // 0–10%: 5%/s
      { from: 0.10, to: 0.30, rate: 0.10 }, // 10–30%: 10%/s
      { from: 0.30, to: 0.60, rate: 0.15 }, // 30–60%: 15%/s
      { from: 0.60, to: 1.00, rate: 0.20 }, // 60–100%: 20%/s
    ],
    warpLevels: [1, 2, 5, 10, 50, 100, 1000],
    maxWarpWhileThrusting: 2, // Khi đang đốt động cơ chỉ cho tua tối đa 2x
    nearSurfaceAlt: 3000,     // Dưới độ cao này (m, ngoài khí quyển) thì tự hạ về 1x

    // Hệ hành tinh "đồ chơi": Trái Đất đứng yên ở gốc, Mặt Trăng quay quanh Trái Đất,
    // Sao Hỏa quay chậm quanh Trái Đất ở xa.
    bodies: [
      {
        id: 'earth', name: 'Trái Đất', radius: 60000, surfaceGravity: 9.81,
        orbit: null, // cố định tại (0, 0)
        atmosphere: { height: 12000, rho0: 1.2, scaleHeight: 2200 },
        color: '#2f7fd6', landColor: '#3f9b4f', atmoColor: 'rgba(120,190,255,',
      },
      {
        id: 'moon', name: 'Mặt Trăng', radius: 16000, surfaceGravity: 1.62,
        orbit: { parent: 'earth', radius: 420000, period: 5400, phase: 0.9 },
        atmosphere: null,
        color: '#9a9a9a', landColor: '#7d7d7d', atmoColor: null,
      },
      {
        id: 'mars', name: 'Sao Hỏa', radius: 32000, surfaceGravity: 3.71,
        orbit: { parent: 'earth', radius: 1600000, period: 40000, phase: 0.35 },
        atmosphere: { height: 9000, rho0: 0.35, scaleHeight: 1800 },
        color: '#c1552f', landColor: '#a3441f', atmoColor: 'rgba(255,170,120,',
      },
    ],

    // Địa hình thủ tục (xem js/terrain.js). seed đổi thì hình dạng bề mặt đổi theo.
    terrain: {
      earth: { seed: 20261229, samples: 16384, seaLevel: 0.5, mountainHeight: 2600, mountainLine: 1100, polarStart: 0.9 },
      moon: { seed: 77, samples: 8192, craters: 70 },
      mars: { seed: 4242, samples: 8192, craters: 45, polarStart: 0.93 },
      maxSlopeDeg: 22,        // dốc hơn mức này khi hạ cánh = đổ / nổ
      padBlend: 250,          // m: đoạn chuyển tiếp quanh vùng làm phẳng
      detailZoom: 0.06,       // px/m: từ mức zoom này trở lên vẽ lớp bề mặt đúng độ dày
    },

    rocket: {
      payloadMass: 600,   // khoang đầu (kg)
      length: 24,         // chiều dài tên lửa (m) – dùng để vẽ và tính điểm chạm đất
      width: 5,
      // stages[0] = tầng dưới cùng (cháy trước). Mỗi tầng có khối lượng khô, nhiên liệu, lực đẩy, Isp.
      stages: [
        { name: 'Tầng 1', dryMass: 1500, fuelMass: 14000, thrust: 420000, isp: 280 },
        { name: 'Tầng 2', dryMass: 700, fuelMass: 6500, thrust: 110000, isp: 320 },
      ],
      g0: 9.80665,
      rotateSpeed: 1.2,        // rad/s khi giữ A/D
      dragCd: 0.5,
      dragArea: 12,            // m^2
      type: 'rocket',
    },

    // Các loại phương tiện. Mỗi nhiệm vụ chọn một loại.
    vehicles: {
      lander: {
        type: 'lander', name: 'Tàu đổ bộ',
        payloadMass: 300, length: 9, width: 6, legSpan: 11,
        stages: [{ name: 'Tàu đổ bộ', dryMass: 1400, fuelMass: 1600, thrust: 95000, isp: 310 }],
        g0: 9.80665, rotateSpeed: 1.6, dragCd: 0.6, dragArea: 14,
      },
      missile: {
        type: 'missile', name: 'Tên lửa tấn công',
        payloadMass: 60, length: 7, width: 1.2,
        stages: [{ name: 'Động cơ', dryMass: 140, fuelMass: 110, thrust: 42000, isp: 230 }],
        maxG: 40, g0: 9.80665, rotateSpeed: 2.2, dragCd: 0.3, dragArea: 1.0,
      },
      interceptor: {
        type: 'missile', name: 'Tên lửa đánh chặn',
        payloadMass: 40, length: 6.5, width: 1.1,
        stages: [{ name: 'Động cơ', dryMass: 120, fuelMass: 300, thrust: 80000, isp: 250 }],
        maxG: 40, g0: 9.80665, rotateSpeed: 2.6, dragCd: 0.25, dragArea: 0.25,
      },
    },

    landing: {
      safeSpeed: 10,        // m/s: chậm hơn mức này + đứng thẳng = hạ cánh an toàn
      destroySpeed: 35,     // m/s: nhanh hơn mức này = nổ
      safeTiltDeg: 25,      // lệch so với phương thẳng đứng tối đa để hạ cánh an toàn
      crashTiltDeg: 60,     // nghiêng hơn mức này khi chạm đất = nổ
      damagePerMps: 4.0,    // % cấu trúc mất cho mỗi m/s vượt safeSpeed
      damagePerTiltDeg: 1.5,
    },

    hazards: {
      maxG: 6,              // quá số G này thì cấu trúc bị trừ dần
      gDamageRate: 8,       // %/s cho mỗi G vượt
      heatFluxLimit: 1.0,   // ngưỡng thông lượng nhiệt (đã chuẩn hoá)
      heatDamageRate: 12,   // %/s khi nhiệt vượt ngưỡng
      heatNorm: 2.0e7,      // hệ số chuẩn hoá: flux = rho * v^3 / heatNorm
    },

    prediction: {
      steps: 900,           // số bước dự đoán tối đa
      dt: 1.5,              // s mỗi bước dự đoán (cố định)
      refreshMs: 200,       // thời gian thực giữa hai lần tính lại (ms)
      thrustRefreshMs: 100, // cập nhật nhanh hơn khi đang đốt động cơ
    },

    explosion: {
      minCount: 30,             // số hạt khi va chạm ở ngưỡng nổ
      maxCount: 400,            // số hạt tối đa của một vụ nổ
      maxParticles: 600,        // giới hạn tổng số hạt cùng lúc
      fullCountSpeed: 300,      // m/s: từ tốc độ va chạm này trở lên tạo maxCount hạt
      speedFactor: 0.85,        // tốc độ hạt / tốc độ va chạm
      minBaseSpeed: 15,         // m/s tối thiểu cho vụ nổ ở tốc độ thấp (ví dụ nghiêng quá mức)
      maxBaseSpeed: 1200,       // m/s: giới hạn tốc độ cơ sở của hạt
      spread: [0.55, 1.45],     // độ ngẫu nhiên của tốc độ hạt
      kindSpeed: { fire: 0.65, spark: 1.15, smoke: 0.3, debris: 0.85, splash: 0.6, drop: 0.9, foam: 0.4 },
      surfaceSkimFraction: 0.18, // tỉ lệ hạt bắn vào mặt đất rồi nảy / trượt theo bề mặt
      lifetime: {               // giây: [nhỏ nhất, lớn nhất]
        fire: [0.55, 1.25],
        spark: [0.8, 1.8],
        smoke: [2.2, 3.6],
        debris: [2.8, 4.5],
        dust: [0.6, 1.2],
      },
      gravity: true,            // hạt chịu trọng lực của thiên thể
      drag: true,               // hạt chịu lực cản trong khí quyển
      dragRates: { fire: 1.1, spark: 0.45, smoke: 1.3, debris: 0.18, dust: 2.0 },
      bounce: 0.38,             // hệ số nảy trên mặt đất
      groundFriction: 12,       // m/s²: giảm tốc khi trượt trên mặt đất
      maxSubsteps: 60,
      flashDuration: 0.22,
      flashRadius: 22,          // m
      shockwaveDuration: 0.65,
      shake: { enabled: true, min: 2, max: 10, duration: 0.5 }, // biên độ (px), thời gian (s)
      hardLandingCount: 12,
      hardLandingSpeedFactor: 0.45,
      overlayDelay: 1.2,        // giây trước khi hiện màn hình thông báo nổ
    },

    camera: {
      startZoom: 1.6,       // px mỗi mét lúc ở bệ phóng
      minZoom: 0.00008,
      maxZoom: 12,
      zoomStep: 1.15,
      followLerp: 0.15,
    },

    missions: [
      { id: 'alt10', text: 'Bay lên qua độ cao 10 km' },
      { id: 'orbit', text: 'Vào quỹ đạo ổn định quanh Trái Đất (điểm gần nhất cao hơn khí quyển)' },
      { id: 'moon', text: 'Hạ cánh an toàn lên Mặt Trăng' },
      { id: 'mars', text: 'Hạ cánh an toàn lên Sao Hỏa' },
      { id: 'return', text: 'Thưởng: quay về hạ cánh an toàn trên Trái Đất' },
    ],
  };
})();
