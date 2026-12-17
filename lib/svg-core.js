// svg-core.js — ГЕОМЕТРИЯ ХОЛСТА И ПРЕОБРАЗОВАНИЯ КООРДИНАТ

let svg = null;
let wrap = null;
let readout = null;
const NS = 'http://www.w3.org/2000/svg';

// Создать SVG-элемент с атрибутами
function el(name, attrs) {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// Кубическая Безье по 4 опорным точкам
function bez2(a, b, c, d, t) {
  const s = 1 - t;
  return s*s*s*a + 3*s*s*t*b + 3*s*t*t*c + t*t*t*d;
}

const zLimit = () => rev.sym ? rev.L/2 : rev.L;

// Метрики холста: масштаб и начало координат мира (метры -> viewBox)
function metrics() {
  const cw = wrap.clientWidth, ch = wrap.clientHeight;
  const worldW = rev.L, worldH = 2 * rev.R;
  const padPx = 40;
  const k = Math.min((cw - 2*padPx) / worldW, (ch - 2*padPx) / worldH);
  const vbW = cw / k, vbH = ch / k;
  const x0 = (vbW - worldW) / 2;
  return { k, vbW, vbH, x0, axisY: vbH / 2 };
}
let M = null;
const X = z => M.x0 + z;          // метр по Z -> viewBox X
const Y = r => M.axisY - r;       // метр по R -> viewBox Y

// ===== ЗУМ / ПАНОРАМА =====
let worldView = { panX:0, panY:0, scale:1 };
function resetWorldView() { worldView = { panX:0, panY:0, scale:1 }; }
function worldTransform() {
  return 'translate(' + worldView.panX.toFixed(3) + ' ' + worldView.panY.toFixed(3) +
         ') scale(' + worldView.scale.toFixed(4) + ')';
}
function zoomWorld(factor, cx, cy) {
  const newScale = clamp(worldView.scale * factor, 0.3, 25);
  const ratio = newScale / worldView.scale;
  worldView.panX = cx - (cx - worldView.panX) * ratio;
  worldView.panY = cy - (cy - worldView.panY) * ratio;
  worldView.scale = newScale;
  renderSVG();
}
function panWorld(dx, dy) {
  worldView.panX += dx;
  worldView.panY += dy;
  renderSVG();
}

// Шаг сетки: чтобы линий было не больше ~15 по габариту
function gridStep() {
  const mx = Math.max(rev.L, rev.R);
  for (const s of [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5])
    if (mx / s <= 15) return s;
  return 10;
}

// ===== КАРТИНА: преобразования =====
// map: { k, e, f, W, H, ok } — масштаб и сдвиг картинки в координаты SVG
function imgMap() {
  if (!img.obj) return null;
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  if (img.cal && img.cal.ok) {
    const c = img.cal;
    const pxDist = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
    const k = c.len / pxDist;
    return { k, e: X(c.z1) - k*c.ix1 + img.off.z,
                f: Y(c.r1) - k*c.iy1 - img.off.r, W, H, ok:true };
  }
  // Без калибровки: картинка целиком в рамке L x 2R
  const k = Math.min(rev.L / W, (2*rev.R) / H);
  return { k, e: X(rev.L/2) - k*W/2 + img.off.z,
              f: Y(0) - k*H/2 - img.off.r, W, H, ok:false };
}

function svgToImgPx(map, sx, sy) {
  return { ix: (sx - map.e) / map.k, iy: (sy - map.f) / map.k };
}
function imgPxToSvg(map, ix, iy) {
  return { x: map.k*ix + map.e, y: map.k*iy + map.f };
}

// Экранные координаты события -> координаты SVG
function svgPt(evt) {
  const pt = svg.createSVGPoint();
  pt.x = evt.clientX; pt.y = evt.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

// Координаты SVG -> мировые (метры), с учётом ограничений
const toWorld = m => ({
  z: clamp(m.x - M.x0, 0, zLimit()),
  r: clamp(M.axisY - m.y, 0, rev.R)
});

function initSVG() {
  svg = document.getElementById('profile-svg');
  wrap = document.getElementById('canvasWrap');
  readout = document.getElementById('readout');
  M = metrics();
}
