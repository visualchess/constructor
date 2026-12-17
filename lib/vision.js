// vision.js — СЛОЙ 1 «БИОНИЧЕСКОГО ЗРЕНИЯ»: датчики ориентации в узлах решётки
//
// Экспериментальный прототип. В трассёр ничего не вносит — работает рядом.
// Клавиши (рус. раскладка учтена):
//   V — построить/показать слой ориентаций (решётка 8 px)
//   C — убрать слой
//   M — пробник под мышью вкл/выкл
//   B — бенчмарк производительности в консоль
//
// Состояние всегда видно на HUD в левом верхнем углу холста.

const V_R    = 12;   // радиус пробника, px картинки (длина полу-луча)
const V_STEP = 1;    // шаг сэмплирования вдоль луча, px
const V_OFF  = 5;    // отступ боковых лучей поперёк, px
const V_THR  = 12;   // порог уверенности, серых уровней на пиксель
const V_ANGS = 12;   // число направлений (шаг 15°, 0..165°)

let vGray = null, vW = 0, vH = 0, vUrl = null;
let vLayerOn = false, vNodes = 0, vLastMs = 0;
let probeOn = false, probeLayer = null, probeLast = null;
const vCv  = document.createElement('canvas');
const vCtx = vCv.getContext('2d', { willReadFrequently:true });

const V_DIR = [];
for (let k = 0; k < V_ANGS; k++) V_DIR.push(k * Math.PI / V_ANGS);

// ===== Серый кэш картинки (лениво, один раз на изображение) =====
function visionReady() {
  if (!img.obj) return false;
  if (vUrl === img.url && vGray) return true;
  vW = img.obj.naturalWidth; vH = img.obj.naturalHeight;
  if (!vW || !vH) return false;
  vCv.width = vW; vCv.height = vH;
  vCtx.drawImage(img.obj, 0, 0);
  let d;
  try { d = vCtx.getImageData(0, 0, vW, vH).data; }
  catch(e) { console.warn('vision: изображение недоступно для анализа'); return false; }
  vGray = new Uint8ClampedArray(vW * vH);
  for (let i = 0; i < vW * vH; i++)
    vGray[i] = (d[i*4] + d[i*4+1] + d[i*4+2]) / 3;
  vUrl = img.url;
  return true;
}

function vG(x, y) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= vW || y >= vH) return null;
  return vGray[y * vW + x];
}

// Средняя яркость вдоль луча. Луч строго в кадре, иначе null.
function vRay(ix, iy, ang, off) {
  const px = -Math.sin(ang) * off, py = Math.cos(ang) * off;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let sum = 0, cnt = 0;
  for (let t = -V_R; t <= V_R; t += V_STEP) {
    const v = vG(ix + px + dx*t, iy + py + dy*t);
    if (v === null) return null;
    sum += v; cnt++;
  }
  return { s: sum / cnt, cnt };
}

// ПРОБНИК узла: направление, у которого центральный луч темнее боковых.
// conf — контраст «боковые минус центр» в серых уровнях НА ПИКСЕЛЬ.
function visionProbe(ix, iy) {
  if (!visionReady()) return null;
  let best = null;
  for (const ang of V_DIR) {
    const c  = vRay(ix, iy, ang, 0);
    if (!c) continue;
    const p1 = vRay(ix, iy, ang,  V_OFF);
    const p2 = vRay(ix, iy, ang, -V_OFF);
    if (!p1 || !p2) continue;
    const conf = (p1.s + p2.s) / 2 - c.s;   // ИСПРАВЛЕНО: без деления на cnt
    if (!best || conf > best.conf)
      best = { ang, conf, dark: c.s, bg: (p1.s + p2.s) / 2 };
  }
  return best;
}

// Слой 1 по решётке: узлы, прошедшие порог уверенности
function visionScanGrid(step) {
  if (!visionReady()) return null;
  const nodes = [];
  let maxConf = 0;
  for (let y = Math.round(step/2); y < vH; y += step)
    for (let x = Math.round(step/2); x < vW; x += step) {
      const p = visionProbe(x, y);
      if (!p) continue;
      if (p.conf > maxConf) maxConf = p.conf;
      if (p.conf >= V_THR)
        nodes.push({ ix:x, iy:y, ang:p.ang, conf:p.conf });
    }
  return { nodes, maxConf };
}

// ===== HUD: состояние всегда на виду =====

function visionHud(text, warn) {
  let hud = document.getElementById('visionHud');
  if (!hud) {
    hud = document.createElement('div');
    hud.id = 'visionHud';
    hud.style.cssText =
      'position:absolute; top:8px; left:8px; z-index:60;' +
      'background:rgba(255,255,255,0.92); border:1px solid #9c27b0;' +
      'border-radius:4px; padding:6px 10px; font:11px/1.5 Arial, sans-serif;' +
      'color:#333; pointer-events:none; white-space:pre-wrap;' +
      'overflow-wrap:anywhere; box-sizing:border-box;' +
      'max-width:min(520px, calc(100% - 16px));';
    const host = document.getElementById('canvasWrap');
    if (host) host.appendChild(hud);
  }
  hud.textContent = text;
  hud.style.borderColor = warn ? '#e91e63' : '#9c27b0';
  hud.style.color = warn ? '#b00020' : '#333';
}

function hudBase() {
  return 'ЗРЕНИЕ (слой 1)  |  решётка 8 px, порог ' + V_THR +
    '\nV — слой ориентаций   C — убрать слой' +
    '\nM — пробник под мышью   B — бенчмарк (консоль)' +
    '\nСлой: ' + (vLayerOn ? 'ВКЛ (' + vNodes + ' узлов, ' + vLastMs.toFixed(0) + ' мс)' : 'выкл') +
    '   Пробник: ' + (probeOn ? 'ВКЛ' : 'выкл');
}

// ===== ВИЗУАЛИЗАЦИЯ СЛОЯ =====

function visionDebug() {
  if (!M) { console.warn('vision: холст ещё не инициализирован'); return; }
  if (!img.obj) {
    visionHud('ЗРЕНИЕ: нет чертежа.\nСначала «Импорт чертежа…» или «Вставить» из истории.', true);
    return;
  }
  const t0 = performance.now();
  const res = visionScanGrid(8);
  if (!res) return;
  vNodes = res.nodes.length;
  vLastMs = performance.now() - t0;

  if (vLayerOn) {
    const old = svg.querySelector('#vision-layer');
    if (old) old.remove();
  }

  if (!vNodes) {
    vLayerOn = false;
    visionHud('Слой не построен: ни один узел не прошёл порог.\n' +
      'Максимальная уверенность на картинке: ' + res.maxConf.toFixed(1) +
      ' (порог ' + V_THR + ').\nУменьшите V_THR в vision.js примерно до ' +
      Math.max(3, Math.round(res.maxConf/2)) + ' и нажмите V ещё раз.', true);
    console.log('vision: 0 сигнальных узлов; maxConf = ' + res.maxConf.toFixed(1));
    return;
  }

  const g = el('g', { id:'vision-layer', 'pointer-events':'none', transform: worldTransform() });
  const map = imgMap();
  const sw = px => px / M.k;
  const MAXDRAW = 5000;
  const drawn = vNodes > MAXDRAW
    ? res.nodes.slice().sort((a,b) => b.conf - a.conf).slice(0, MAXDRAW)
    : res.nodes;
  drawn.forEach(n => {
    const p = imgPxToSvg(map, n.ix, n.iy);
    const len = sw(3 + Math.min(11, n.conf));
    const a = n.ang;
    g.appendChild(el('line', {
      x1: p.x - Math.cos(a)*len, y1: p.y - Math.sin(a)*len,
      x2: p.x + Math.cos(a)*len, y2: p.y + Math.sin(a)*len,
      stroke: 'hsl(' + Math.round(a*180/Math.PI/15)*15 + ',90%,45%)',
      'stroke-width': sw(1.2),
      opacity: Math.min(1, 0.25 + n.conf/60)
    }));
  });
  svg.appendChild(g);
  vLayerOn = true;

  const trimmed = vNodes > MAXDRAW
    ? ', показаны ' + MAXDRAW + ' самых уверенных'
    : '';
  visionHud(hudBase() + '\nСлой построен' + trimmed);
  console.log('vision: сигнальных узлов ' + vNodes + trimmed +
    ', maxConf ' + res.maxConf.toFixed(1) + ', за ' + vLastMs.toFixed(0) + ' мс');
}

function visionDebugOff() {
  if (!svg) return;
  const old = svg.querySelector('#vision-layer');
  if (old) old.remove();
  vLayerOn = false; vNodes = 0;
  visionHud(hudBase());
}

// ===== ПРОБНИК ПОД МЫШЬЮ =====

function toggleProbe() {
  probeOn = !probeOn;
  if (probeOn) {
    svg.addEventListener('mousemove', visionProbeMove);
    visionHud(hudBase() + '\nПробник: водите мышью по чертежу.');
    console.log('vision: пробник под мышью ВКЛ (M — выключить)');
  } else {
    svg.removeEventListener('mousemove', visionProbeMove);
    if (probeLayer) probeLayer.remove();
    probeLayer = null; probeLast = null;
    visionHud(hudBase());
    console.log('vision: пробник выключен');
  }
}

function visionProbeMove(evt) {
  if (!visionReady() || !M) return;
  const map = imgMap();
  if (!map) return;
  const m = svgPt(evt);
  const ip = svgToImgPx(map, m.x, m.y);
  const p = visionProbe(ip.ix, ip.iy);
  if (probeLayer) probeLayer.remove();
  probeLayer = el('g', { transform: worldTransform() });
  if (p && p.conf >= V_THR) {
    probeLast = p;
    const sw = px => px / M.k;
    const len = sw(14);
    const deg = Math.round(p.ang * 180 / Math.PI) % 180;
    probeLayer.appendChild(el('line', {
      x1: m.x - Math.cos(p.ang)*len, y1: m.y - Math.sin(p.ang)*len,
      x2: m.x + Math.cos(p.ang)*len, y2: m.y + Math.sin(p.ang)*len,
      stroke:'#e91e63', 'stroke-width': sw(1.6)
    }));
    const t = el('text', { x: m.x + sw(8), y: m.y - sw(6),
      fill:'#e91e63', 'font-size': sw(11), 'font-family':'Arial',
      'pointer-events':'none' });
    t.textContent = deg + '\u00B0  conf ' + p.conf.toFixed(0);
    probeLayer.appendChild(t);
  } else {
    probeLast = null;
    const t = el('text', { x: m.x, y: m.y - 10 / M.k,
      fill:'#e91e63', 'font-size': 10 / M.k, 'font-family':'Arial',
      'pointer-events':'none' });
    t.textContent = p ? ('слабый сигнал: ' + p.conf.toFixed(1))
                      : 'вне чертежа';
    probeLayer.appendChild(t);
  }
  svg.appendChild(probeLayer);
  visionHud(hudBase() + '\nПод мышью: ' +
    (p ? (p.conf >= V_THR
      ? 'угол ' + (Math.round(p.ang*180/Math.PI)%180) + '\u00B0, conf ' + p.conf.toFixed(1)
      : 'слабый сигнал ' + p.conf.toFixed(1) + ' < порога ' + V_THR)
     : 'вне чертежа'), p ? !(p.conf >= V_THR) : true);
}

// ===== БЕНЧМАРК =====

function visionBench() {
  if (!visionReady()) { console.warn('vision: нет чертежа'); return; }
  const t2 = performance.now();
  const N = 1000;
  for (let i = 0; i < N; i++)
    visionProbe(vW/2 + (i % 101) - 50, vH/2 + (i % 73) - 36);
  const t3 = performance.now();
  console.log('Пробник: ' + ((t3-t2)/N).toFixed(3) + ' мс/узел' +
    ' (' + V_DIR.length + ' лучей, R=' + V_R + ' px, шаг ' + V_STEP + ' px)');
  const step = 8;
  const t4 = performance.now();
  const res = visionScanGrid(step);
  const t5 = performance.now();
  console.log('Решётка ' + step + ' px: ' + res.nodes.length +
    ' сигнальных узлов за ' + (t5-t4).toFixed(0) + ' мс' +
    ' (кадр ' + vW + '×' + vH + ', maxConf ' + res.maxConf.toFixed(1) + ')');
  visionHud(hudBase() + '\nБенчмарк: ' + ((t3-t2)/N).toFixed(3) + ' мс/узел; ' +
    'решётка ' + res.nodes.length + ' узлов за ' + (t5-t4).toFixed(0) + ' мс');
  return res.nodes;
}

// ===== СТАРТ/КЛАВИАТУРА =====

function initVision() {
  visionHud(hudBase());
  document.addEventListener('keydown', e => {
    if (trace) return;
    if (typeof refineActive === 'function' && refineActive()) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (k === 'v' || k === 'м')      visionDebug();
    else if (k === 'c' || k === 'с') visionDebugOff();
    else if (k === 'm' || k === 'ь') { if (svg) toggleProbe(); }
    else if (k === 'b' || k === 'б') visionBench();
  });
}
