// rocket-sim – toàn bộ thông số chỉnh được nằm ở đây.
// Đơn vị: mét (m), giây (s), kilôgam (kg), Newton (N). Trục Y hướng lên.
(function () {
  'use strict';
  const RS = (window.RS = window.RS || {});

  RS.CONFIG = {
    G: 1.0,                 // Hằng số hấp dẫn (đã gộp vào khối lượng hành tinh: mu = G * mass)
    dt: 1 / 120,            // Bước vật lý cố định (s)
    maxStepsPerFrame: 1500, // Giới hạn số bước vật lý mỗi khung hình (tránh treo máy khi tua 1000x)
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
      throttleRate: 0.8,       // thay đổi ga mỗi giây khi giữ W/S
      dragCd: 0.5,
      dragArea: 12,            // m^2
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
