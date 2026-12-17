// ===== Универсальные функции =====

// Кубическая Безье по скаляру: p0..p3 — {v}, t — параметр 0..1
function bez(p0, p1, p2, p3, t) {
  const s = 1 - t;
  return s*s*s*p0.v + 3*s*s*t*p1.v + 3*s*t*t*p2.v + t*t*t*p3.v;
}

// Ограничение значения диапазоном
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// Линейная интерполяция
function lerp(a, b, t) { return a + (b - a) * t; }
