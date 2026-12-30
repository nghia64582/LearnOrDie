// rocket-sim – định dạng chung cho mọi con số hiển thị: tối đa 1 chữ số thập phân.
(function () {
  'use strict';
  const RS = (window.RS = window.RS || {});

  function valid(v) { return typeof v === 'number' && Number.isFinite(v); }
  function round1(v) {
    const r = Math.abs(v) >= 1e21 ? v : Number(v.toFixed(1));
    return r === 0 ? 0 : r; // bỏ -0
  }

  // Giữ tối đa 1 chữ số thập phân và bỏ ".0" ở số nguyên.
  RS.fmtNum = function (v) {
    if (!valid(v)) return '—';
    return String(round1(v));
  };

  function unit(v, suffix) {
    return valid(v) ? RS.fmtNum(v) + suffix : '—';
  }

  RS.fmtSigned = function (v) {
    if (!valid(v)) return '—';
    const r = round1(v);
    return (r > 0 ? '+' : '') + String(r);
  };

  RS.fmtSignedDist = function (v) {
    if (!valid(v)) return '—';
    const r = round1(v);
    if (r === 0) return '0 m';
    return (r > 0 ? '+' : '−') + RS.fmtDist(Math.abs(v));
  };

  RS.fmtDist = function (m) {
    if (!valid(m)) return '—';
    if (Math.abs(round1(m)) < 1000) return unit(m, ' m');
    return unit(m / 1000, ' km');
  };

  RS.fmtSpeed = function (v, signed) {
    if (!valid(v)) return '—';
    return (signed ? RS.fmtSigned(v) : RS.fmtNum(v)) + ' m/s';
  };

  RS.fmtMass = function (kg) { return unit(kg, ' kg'); };

  // Góc tính bằng độ.
  RS.fmtAngle = function (deg) { return unit(deg, '°'); };

  // Điểm luôn hiển thị với 1 chữ số thập phân.
  RS.fmtScore = function (v) {
    if (!valid(v)) return '—';
    return round1(v).toFixed(1);
  };

  // Phần trăm tính trên thang 0–100.
  RS.fmtPct = function (pct) { return unit(pct, '%'); };

  RS.fmtTime = function (t) {
    if (!valid(t)) return '—';
    const units = [[1, 60, 's'], [60, 60, ' phút'], [3600, 24, ' giờ'], [86400, Infinity, ' ngày']];
    const a = Math.abs(t);
    for (const [div, limit, suffix] of units) {
      const v = round1(a / div);
      if (v < limit) return RS.fmtNum(t < 0 ? -v : v) + suffix;
    }
    return '—';
  };
})();
