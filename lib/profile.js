// profile.js — КОНТУР ДЕТАЛИ И ОТРИСОВКА ХОЛСТА

// ===== ЗАМКНУТЫЙ КОНТУР =====
let loopCtx = { n:0, hasC:false, sorted:[] };

function buildLoop() {
  // Порядок точек — это порядок обхода контура, и он неприкосновенен.
  // Раньше здесь стояла сортировка по z. Она ломала профиль: на вертикальной
  // кромке фланца z соседних точек почти одинаков, а на заходе-отборе гребня
  // z вообще идёт назад (наплыв). После сортировки управляющие точки Безье
  // попадали на СОСЕДНИЕ сегменты, ломаная ходила вверх-вниз по кромке —
  // на чертеже это выглядело как «новые дефекты». Индекс i в loop, в
  // rev.pts и в fitFwd обязан означать один и тот же сегмент.
  const A = rev.pts.slice();
  const n = A.length;
  const loop = [];
  loopCtx = { n, hasC:false, sorted:A };
  if (!n) return loop;

  for (let i = 0; i < n; i++)
    loop.push({ z:A[i].z, r:A[i].r, role:'U', i });
  if (rev.sym) {
    loopCtx.hasC = Math.abs((rev.L - A[n-1].z) - A[n-1].z) > 1e-6;
    for (let i = n-1; i >= 0; i--) {
      const mz = rev.L - A[i].z;
      if (i === n-1 && !loopCtx.hasC) continue;
      loop.push({ z:mz, r:A[i].r, role:'M', i });
    }
  }
  const T = loop.length;
  for (let j = T-1; j >= 0; j--) {
    const v = loop[j];
    loop.push({ z:v.z, r:-v.r, role:'R', src:v });
  }
  const clean = [];
  loop.forEach(v => {
    const q = clean[clean.length-1];
    if (q && Math.abs(q.z-v.z) < 1e-6 && Math.abs(q.r-v.r) < 1e-6) return;
    clean.push(v);
  });
  if (clean.length > 1) {
    const f = clean[0], l = clean[clean.length-1];
    if (Math.abs(f.z-l.z) < 1e-6 && Math.abs(f.r-l.r) < 1e-6) clean.pop();
  }
  autoFixBezierLoops(clean);
  return clean;
}

// Ключ сегмента для флажка (общий для парных сегментов)
function outKey(loop, i) {
  const v = loop[i];
  const S = loopCtx.sorted, n = loopCtx.n;
  if (v.role === 'U') {
    if (v.i < n - 1) return 'u' + S[v.i].id;
    return loopCtx.hasC ? 'c' : (n >= 2 ? 'u' + S[n-2].id : null);
  }
  if (v.role === 'M') {
    if (v.i > 0) return 'u' + S[v.i-1].id;
    return null;
  }
  if (v.role === 'R') {
    const s = v.src;
    if (s.role === 'U') return s.i > 0 ? 'u' + S[s.i-1].id : null;
    if (s.role === 'M') return s.i < n - 1 ? 'u' + S[s.i].id : 'c';
  }
  return null;
}

function getFlag(key) {
  // Явный ручной флажок имеет приоритет; затем авто-выбор оптимизатора.
  if (rev.flags[key] !== undefined) return rev.flags[key];
  if (rev.flagsAuto && rev.flagsAuto[key] !== undefined) return rev.flagsAuto[key];
  return true;
}
function setFlag(key) {
  // Клик по сегменту всегда создаёт явный флажок поверх авто-значения.
  rev.flags[key] = !getFlag(key);
}

// Информация о сегменте: ключ, флажок, контрольные точки Безье
function segInfo(loop, L, i) {
  const a = loop[i], b = loop[(i+1)%L];
  const key = outKey(loop, i);
  const flag = key ? getFlag(key) : false;
  const p0 = loop[(i-1+L)%L], p3 = loop[(i+2)%L];
  let c1 = { z:a.z + (b.z - p0.z)/6, r:a.r + (b.r - p0.r)/6 };
  let c2 = { z:b.z - (p3.z - a.z)/6, r:b.r - (p3.r - a.r)/6 };
  const ov = rev.ctrl && key ? rev.ctrl[key] : null;
  if (flag && ov && ov.c1off && ov.c2off) {
    // rev.ctrl хранит смещения для U-сегмента. Для зеркальных квадрантов
    // применяем те же отражения, что и к концам: z → L−z и/или r → −r.
    let sz = 1, sr = 1, swap = false;
    if (a.role === 'M') { sz = -1; swap = true; }
    else if (a.role === 'R' && a.src) {
      if (a.src.role === 'U') { sr = -1; swap = true; }
      else if (a.src.role === 'M') { sz = -1; sr = -1; }
    }
    let o1 = ov.c1off, o2 = ov.c2off;
    if (swap) { const t = o1; o1 = o2; o2 = t; }
    c1 = { z: a.z + sz * o1.dz, r: a.r + sr * o1.dr };
    c2 = { z: b.z + sz * o2.dz, r: b.r + sr * o2.dr };
  } else if (flag && ov && ov.c1 && ov.c2) { // старый абсолютный формат
    c1 = ov.c1; c2 = ov.c2;
  }
  return { key, flag, c1, c2 };
}

// ===== АВТОМАТИЧЕСКОЕ УДАЛЕНИЕ ПАРАЗИТНЫХ ПЕТЕЛЬ БЕЗЬЕ =====
function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t, u2 = u*u, u3 = u2*u, t2 = t*t, t3 = t2*t;
  return {
    z: u3*p0.z + 3*u2*t*p1.z + 3*u*t2*p2.z + t3*p3.z,
    r: u3*p0.r + 3*u2*t*p1.r + 3*u*t2*p2.r + t3*p3.r
  };
}

// Настоящая петля — это самопересечение кривой. Раньше здесь проверялись
// эвристики «контрольные точки по разные стороны хорды»; они принимали за
// петлю обычный S-изгиб (переход гребень→катание) и заменяли хорошую кривую
// хордой с ошибкой до 12 px. Проверяем именно пересечение сегментов
// сэмплированной кривой — так же, как это делает демо fitCubicBezier.html
// (hasLoop, 80 сэмплов, несмежные сегменты).
function hasBezierLoop(a, b, c1, c2) {
  const N = 80, q = [];
  for (let i = 0; i <= N; i++) q.push(cubicPoint(a, c1, c2, b, i / N));

  const on = (p, u, v) =>
    Math.min(u.z, v.z) <= p.z && p.z <= Math.max(u.z, v.z) &&
    Math.min(u.r, v.r) <= p.r && p.r <= Math.max(u.r, v.r);
  const ccw = (p, u, v) => (u.z - p.z) * (v.r - p.r) - (u.r - p.r) * (v.z - p.z);
  const inter = (p1, p2, p3, p4) => {
    const a1 = ccw(p1, p2, p3), a2 = ccw(p1, p2, p4);
    const a3 = ccw(p3, p4, p1), a4 = ccw(p3, p4, p2);
    if (((a1 > 0 && a2 < 0) || (a1 < 0 && a2 > 0)) &&
        ((a3 > 0 && a4 < 0) || (a3 < 0 && a4 > 0))) return true;
    const eps = 1e-12;
    return (Math.abs(a1) < eps && on(p3, p1, p2)) ||
           (Math.abs(a2) < eps && on(p4, p1, p2)) ||
           (Math.abs(a3) < eps && on(p1, p3, p4)) ||
           (Math.abs(a4) < eps && on(p2, p3, p4));
  };
  for (let i = 0; i < N; i++)
    for (let j = i + 2; j < N; j++)
      if (inter(q[i], q[i + 1], q[j], q[j + 1])) return true;
  return false;
}

function autoFixBezierLoops(loop) {
  const L = loop.length;
  for (let i = 0; i < L; i++) {
    const key = outKey(loop, i);
    if (!key) continue;
    if (rev.flags[key] === false || rev.flags[key] === true) continue; // ручной флажок
    const info = segInfo(loop, L, i); // учитывает flagsAuto и сохранённые rev.ctrl
    if (!info.flag) continue;
    const a = loop[i], b = loop[(i+1)%L];
    if (hasBezierLoop(a, b, info.c1, info.c2)) {
      // Петлю дал авто-выбор — меняем именно авто-слой, не ручной.
      if (rev.flagsAuto && rev.flagsAuto[key] !== undefined) rev.flagsAuto[key] = false;
      else rev.flags[key] = false;
    }
  }
}

// ===== ОТРИСОВКА ХОЛСТА =====
function renderSVG() {
  M = metrics();
  svg.innerHTML = '';
  svg.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
  svg.setAttribute('preserveAspectRatio', 'none');
  const k = M.k;
  const sw = px => px / k;

  drawImgLayer();

  const s = gridStep();
  const gGrid = el('g', { stroke:'#dcdcdc', 'stroke-width':sw(1) });
  for (let z = 0; z <= rev.L + 1e-9; z += s)
    gGrid.appendChild(el('line', { x1:X(z), y1:Y(rev.R), x2:X(z), y2:Y(-rev.R) }));
  for (let r = s; r <= rev.R + 1e-9; r += s) {
    gGrid.appendChild(el('line', { x1:X(0), y1:Y(r), x2:X(rev.L), y2:Y(r) }));
    gGrid.appendChild(el('line', { x1:X(0), y1:Y(-r), x2:X(rev.L), y2:Y(-r) }));
  }
  svg.appendChild(gGrid);

  const frame = el('g', { fill:'none', stroke:'#999', 'stroke-width':sw(1.5) });
  frame.appendChild(el('rect', { x:X(0), y:Y(rev.R), width:rev.L, height:rev.R }));
  svg.appendChild(frame);

  svg.appendChild(el('line', { x1:X(0), y1:Y(0), x2:X(rev.L), y2:Y(0),
    stroke:'#444', 'stroke-width':sw(1.5) }));

  const gTxt = el('g', { fill:'#666', 'font-size':sw(10), 'font-family':'Arial' });
  for (let z = 0; z <= rev.L + 1e-9; z += s) {
    const shown = rev.origin === 'center' ? Math.abs(z - rev.L/2) : z;
    const txt = (rev.origin === 'center' && z < rev.L/2 ? '−' : '') + shown.toFixed(2);
    const t1 = el('text', { x:X(z), y:Y(-rev.R) + sw(14), 'text-anchor':'middle' });
    t1.textContent = txt; gTxt.appendChild(t1);
    const t2 = el('text', { x:X(z), y:Y(rev.R) - sw(4), 'text-anchor':'middle' });
    t2.textContent = txt; gTxt.appendChild(t2);
  }
  for (let r = s; r <= rev.R + 1e-9; r += s) {
    const t1 = el('text', { x:X(0) - sw(5), y:Y(r) + sw(3.5), 'text-anchor':'end' });
    t1.textContent = r.toFixed(2);
    gTxt.appendChild(t1);
    const t2 = el('text', { x:X(0) - sw(5), y:Y(-r) + sw(3.5), 'text-anchor':'end' });
    t2.textContent = (-r).toFixed(2);
    gTxt.appendChild(t2);
  }
  svg.appendChild(gTxt);

  // Границы замороженного окна лупы — пока лупа открыта
  if (refineActive() && img.freeze && img.obj) {
    const map = imgMap();
    const F = img.freeze;
    const x1 = map.k*(F.ax - F.srcW/2) + map.e;
    const y1 = map.k*(F.ay - F.srcH/2) + map.f;
    svg.appendChild(el('rect', { x:x1, y:y1,
      width:F.srcW*map.k, height:F.srcH*map.k,
      fill:'none', stroke:'#1565c0', 'stroke-width':sw(1),
      'stroke-dasharray': sw(4)+' '+sw(3) }));
  }

  // Контур: гладкая линия + флажки (без пунктирной подложки разметки)
  const loop = buildLoop();
  const L = loop.length;
  if (L > 1) {
    let dC = 'M ' + X(loop[0].z) + ' ' + Y(loop[0].r);
    for (let i = 0; i < L; i++) {
      const seg = segInfo(loop, L, i);
      const b = loop[(i+1)%L];
      if (!seg.flag) dC += ' L ' + X(b.z) + ' ' + Y(b.r);
      else dC += ' C ' + X(seg.c1.z) + ' ' + Y(seg.c1.r) + ' '
                    + X(seg.c2.z) + ' ' + Y(seg.c2.r) + ' '
                    + X(b.z) + ' ' + Y(b.r);
    }
    svg.appendChild(el('path', { d:dC + ' Z', fill:'none', stroke:'#1565c0',
      'stroke-width':sw(2), 'stroke-linejoin':'round' }));

    // Невидимые хит-полосы сегментов: клик = смена флажка
    for (let i = 0; i < L; i++) {
      const v = loop[i];
      if (v.role === 'R') continue;
      const seg = segInfo(loop, L, i);
      if (!seg.key) continue;
      const b = loop[(i+1)%L];
      const hit = el('path', {
        d: 'M ' + X(v.z) + ' ' + Y(v.r) + ' L ' + X(b.z) + ' ' + Y(b.r),
        fill:'none', stroke:'rgba(255,136,0,0)', 'stroke-width':sw(10),
        'pointer-events':'stroke', cursor:'pointer' });
      hit.addEventListener('mouseenter', () =>
        hit.setAttribute('stroke', 'rgba(255,136,0,0.35)'));
      hit.addEventListener('mouseleave', () =>
        hit.setAttribute('stroke', 'rgba(255,136,0,0)'));
      hit.addEventListener('mousedown', ev => {
        setFlag(seg.key);
        renderSVG(); rebuild3D();
        ev.stopPropagation(); ev.preventDefault();
      });
      svg.appendChild(hit);
    }
  }

  // Точки контура
  rev.pts.forEach((p, i) => {
    svg.appendChild(el('circle', { cx:X(p.z), cy:Y(p.r), r:sw(4.5),
      fill: i === selIdx ? '#ff8800' : '#1565c0', stroke:'#222', 'stroke-width':sw(1) }));
    if (rev.sym) svg.appendChild(el('circle', { cx:X(rev.L - p.z), cy:Y(p.r), r:sw(3),
      fill:'#88aacc', 'fill-opacity':0.6, 'pointer-events':'none' }));
  });

  // Прицел калибровки
  if (img.calibMode) {
    const map = imgMap();
    const cg = el('g', { id:'crosshair' });
    if (img.cur) {
      const p = imgPxToSvg(map, img.cur.ix, img.cur.iy);
      cg.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
    } else cg.style.display = 'none';
    const cCol = '#e91e63';
    cg.appendChild(el('line', { x1:0, y1:-M.vbH, x2:0, y2:M.vbH,
      stroke:cCol, 'stroke-width':sw(0.8), 'stroke-opacity':0.55 }));
    cg.appendChild(el('line', { x1:-M.vbW, y1:0, x2:M.vbW, y2:0,
      stroke:cCol, 'stroke-width':sw(0.8), 'stroke-opacity':0.55 }));
    cg.appendChild(el('circle', { cx:0, cy:0, r:16/k, fill:'none',
      stroke:cCol, 'stroke-width':sw(1.2) }));
    cg.appendChild(el('circle', { cx:0, cy:0, r:1.6/k, fill:cCol }));
    svg.appendChild(cg);
  }

  // Оборачиваем всё содержимое в группу зума/панорамы
  const gWorld = el('g', { id:'world', transform: worldTransform() });
  while (svg.firstChild) gWorld.appendChild(svg.firstChild);
  svg.appendChild(gWorld);

  // Стрелки координат живут в отдельном поверхностном слое — синхронизируем
  // его viewBox/трансформацию и перерисовываем по последней позиции мыши.
  const co = document.getElementById('coord-overlay');
  if (co) {
    co.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
    co.setAttribute('preserveAspectRatio', 'none');
    const cg = co.querySelector('#coordGuide');
    if (cg) cg.setAttribute('transform', worldTransform());
  }
  if (typeof updateCoordGuide === 'function' && lastMouseZ != null)
    updateCoordGuide(lastMouseZ, lastMouseR);

  drawLoupe();
}

// ===== СЛОЙ КАРТИНКИ + калибровочные точки =====
function drawImgLayer() {
  if (!img.obj || !img.show) return;
  const map = imgMap();
  const imageEl = el('image', { x:0, y:0, width:map.W, height:map.H,
    transform:'matrix(' + map.k + ' 0 0 ' + map.k + ' ' + map.e + ' ' + map.f + ')',
    opacity: img.opacity, 'pointer-events':'none' });
  imageEl.setAttribute('href', img.url);
  svg.appendChild(imageEl);

  const color = img.calibMode ? '#e91e63' : '#4caf50';
  if (img.cal && img.cal.ok) drawCalPts(map, [
    { ix:img.cal.ix1, iy:img.cal.iy1 }, { ix:img.cal.ix2, iy:img.cal.iy2 }
  ], color, true);
  if (img.draft && img.draft.pts.length) drawCalPts(map, img.draft.pts, color, img.draft.pts.length === 2);
}

function drawCalPts(map, pts, color, withLine) {
  pts.forEach(p => {
    const sx = map.k * p.ix + map.e, sy = map.k * p.iy + map.f;
    svg.appendChild(el('circle', { cx:sx, cy:sy, r:7/M.k, fill:'none',
      stroke:color, 'stroke-width':1.5/M.k }));
    svg.appendChild(el('line', { x1:sx - 14/M.k, y1:sy, x2:sx + 14/M.k, y2:sy,
      stroke:color, 'stroke-width':1/M.k }));
    svg.appendChild(el('line', { x1:sx, y1:sy - 14/M.k, x2:sx, y2:sy + 14/M.k,
      stroke:color, 'stroke-width':1/M.k }));
  });
  if (withLine && pts.length === 2) {
    const s1x = map.k*pts[0].ix + map.e, s1y = map.k*pts[0].iy + map.f;
    const s2x = map.k*pts[1].ix + map.e, s2y = map.k*pts[1].iy + map.f;
    svg.appendChild(el('line', { x1:s1x, y1:s1y, x2:s2x, y2:s2y, stroke:color,
      'stroke-width':1/M.k, opacity:0.7 }));
  }
}