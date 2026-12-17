// tree.js — НОВЫЙ ДВИЖОК ОБВОДКИ: дерево линий поверх слоя зрения (vision.js)
//
// Принцип (по согласованию):
//   1) от конца ствола строится дерево ветвей; слияние ветвей в одной вершине
//      процесс останавливает — контуров в дереве быть не должно;
//   2) мышь подсвечивает ветвь от конца ствола до вершины под мышью;
//   3) клик — выбрать ветвь, остальные отваливаются, дерево растёт от нового конца;
//   4) граница квадранта (z = L/2 при симметрии или ось r=0) — автофиксация контура.
// Клавиши: Enter — зафиксировать, Backspace — убрать последний сегмент, Esc — отмена.
//
// Выносливость прохода: при промахе прицеливания/пробника трасса идёт прямо
// ещё до T2_GAP шагов (перескакивает штрихи и штриховку), потом ветвь кончается.

const T2_STEP   = 8;     // шаг вдоль линии, px картинки
const T2_HMAX   = 80;    // макс. шагов одной ветви
const T2_SNAP   = 4;     // радиус прицеливания поперёк линии, px
const T2_DARK   = 25;    // порог темноты против фона, уровней серого
const T2_DMAX   = 10;    // макс. глубина дерева (вершин от конца ствола)
const T2_NMAX   = 350;   // макс. число вершин за раунд
const T2_ANGTOL = 25;    // скачок угла больше этого (град) = вершина-разветвление
const T2_Q      = 4;     // квант карты посещённости, px
const T2_GAP    = 4;     // сколько шагов можно идти прямо при промахе

let treeMode = null;
let tSvg2 = null, btnTree2 = null;

function t2Key(ix, iy) { return Math.round(ix/T2_Q) + ':' + Math.round(iy/T2_Q); }

function angDiff2(a, b) {
  let d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
}

// HUD дерева — тот же элемент, что у зрения
function t2Hud(extra, warn) {
  if (typeof visionHud !== 'function') return;
  const base = 'ОБВОДКА (дерево)  |  шаг ' + T2_STEP + ' px, бюджет промаха ' + T2_GAP +
    '\nМышь — подсветка ветви, клик — выбрать' +
    '\nEnter — зафиксировать, Backspace — убрать сегмент, Esc — отмена' +
    '\nВетвей: ' + (treeMode ? treeMode.edges.length : 0) +
    ', вершин: ' + (treeMode ? treeMode.nodes.length : 0) +
    ', сегментов ствола: ' + (treeMode ? treeMode.trunk.length : 0) +
    (extra ? '\n' + extra : '');
  visionHud(base, !!warn);
}

// ===== ЗОНА КВАДРАНТА (в px картинки) =====
function t2Zone() {
  const c = img.cal;
  const D = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
  const k = c.len / D;
  const xEnd = rev.sym ? (c.ix1 + c.ix2) / 2 : c.ix2;
  return { x1:c.ix1, y1:c.iy1, x2:xEnd, top:c.iy1 - rev.R/k,
           k, ux:(c.ix2-c.ix1)/D, uy:(c.iy2-c.iy1)/D };
}

// ===== ВСЕ ОРИЕНТАЦИИ В ТОЧКЕ (не только лучшая) =====
function t2AllAngles(ix, iy) {
  if (!visionReady()) return [];
  const out = [];
  for (const ang of V_DIR) {
    const c = vRay(ix, iy, ang, 0);
    if (!c) continue;
    const p1 = vRay(ix, iy, ang,  V_OFF);
    const p2 = vRay(ix, iy, ang, -V_OFF);
    if (!p1 || !p2) continue;
    const conf = (p1.s + p2.s) / 2 - c.s;
    if (conf >= V_THR) out.push({ ang, conf });
  }
  out.sort((a, b) => b.conf - a.conf);
  const res = [];
  for (const a of out) {
    if (res.some(r => angDiff2(r.ang, a.ang) < Math.PI/12)) continue;
    res.push(a);
  }
  return res;
}

// ===== ПРИЦЕЛИВАНИЕ ПОПЕРЁК ЛИНИИ =====
function t2Snap(ix, iy, ang) {
  const px = -Math.sin(ang), py = Math.cos(ang);
  const vals = {};
  for (let o = -T2_SNAP-4; o <= T2_SNAP+4; o++) {
    const v = vG(ix + px*o, iy + py*o);
    if (v === null) return null;
    vals[o] = v;
  }
  const bg = (vals[-T2_SNAP-4] + vals[-T2_SNAP-3] +
              vals[T2_SNAP+3] + vals[T2_SNAP+4]) / 4;
  let bestO = null, bestV = 1e9;
  for (let o = -T2_SNAP; o <= T2_SNAP; o++)
    if (vals[o] < bestV) { bestV = vals[o]; bestO = o; }
  if (bestV > bg - T2_DARK) return null;
  let a = bestO, b = bestO;
  while (a-1 >= -T2_SNAP   && vals[a-1] < bg - T2_DARK) a--;
  while (b+1 <= T2_SNAP+4  && vals[b+1] < bg - T2_DARK) b++;
  return { off: (a+b)/2, dark: bestV, bg };
}

// ===== ПРОХОД ПО ЛИНИИ (выносливый) =====
function t2Walk(node, dirx, diry) {
  const rg = treeMode.zone;
  const norm = Math.hypot(dirx, diry) || 1;
  dirx /= norm; diry /= norm;
  let ang = Math.atan2(diry, dirx);
  const pts = [{ ix:node.ix, iy:node.iy }];
  let cx = node.ix, cy = node.iy;
  let end = 'horizon', bnd = null;
  let miss = 0;

  for (let s = 0; s < T2_HMAX; s++) {
    const nx = cx + dirx*T2_STEP, ny = cy + diry*T2_STEP;
    if (nx < rg.x1-2 || ny < rg.top-2) {
      end='boundary'; bnd = ny < rg.top-2 ? 'r' : 'z';
      pts.push({ix:nx, iy:ny}); break;
    }
    if (nx > rg.x2+2) { end='boundary'; bnd='z'; pts.push({ix:nx, iy:ny}); break; }
    if (ny > rg.y1+2) { end='boundary'; bnd='axis'; pts.push({ix:nx, iy:ny}); break; }

    // прицеливание — мягкое: промах не убивает, идём прямо из бюджета промахов
    const sn = t2Snap(nx, ny, ang);
    let sx = nx, sy = ny, good = true;
    if (sn) {
      sx = nx - Math.sin(ang)*sn.off;
      sy = ny + Math.cos(ang)*sn.off;
    } else good = false;

    const key = t2Key(sx, sy);
    if (treeMode.visited.has(key)) {
      end = 'merge';
      if (good) pts.push({ ix:sx, iy:sy });
      break;
    }

    const p = visionProbe(sx, sy);
    if (!p || p.conf < V_THR) good = false;

    if (!good) {
      miss++;
      if (miss > T2_GAP) { end = 'end'; break; }
      cx = nx; cy = ny;
      pts.push({ ix:nx, iy:ny });
      continue;
    }
    miss = 0;

    const dAng = angDiff2(p.ang, ang);
    if (dAng > T2_ANGTOL * Math.PI/180) {
      end = 'junction';
      treeMode.visited.add(key);
      pts.push({ ix:sx, iy:sy });
      break;
    }
    if (dAng <= Math.PI/12) ang = p.ang;   // мягко уточняем направление

    treeMode.visited.add(key);
    cx = sx; cy = sy;
    pts.push({ ix:sx, iy:sy });
  }
  return { pts, end, bnd, pos: pts[pts.length-1] };
}

// ===== КАНДИДАТЫ ИЗ ВЕРШИНЫ =====
function t2Cands(node) {
  const list = t2AllAngles(node.ix, node.iy);
  const out = [];
  for (const a of list) {
    for (const s of [1, -1]) {
      const dx = Math.cos(a.ang)*s, dy = Math.sin(a.ang)*s;
      if (node.dArr && (dx*node.dArr.x + dy*node.dArr.y) < -0.5) continue;
      out.push({ dx, dy, ang:a.ang, conf:a.conf });
    }
  }
  return out;
}

// ===== ПОСТРОЕНИЕ ДЕРЕВА =====
function t2Build() {
  let frontier = [treeMode.root];
  let built = 0;
  while (frontier.length) {
    if (treeMode.nodes.length >= T2_NMAX) break;
    const next = [];
    for (const nd of frontier) {
      if (nd.depth >= T2_DMAX) continue;
      for (const cand of t2Cands(nd)) {
        const w = t2Walk(nd, cand.dx, cand.dy);
        if (w.pts.length < 2) continue;
        const to = { ix:w.pos.ix, iy:w.pos.iy, depth: nd.depth + 1,
                     end: w.end, bnd: w.bnd, parent: null,
                     dArr: { x: cand.dx, y: cand.dy } };
        const e = { from: nd, pts: w.pts, ang: cand.ang,
                    conf: cand.conf, to: to };
        to.parent = e;
        treeMode.edges.push(e);
        treeMode.nodes.push(to);
        built++;
        if (w.end !== 'merge' && w.end !== 'boundary') next.push(to);
        if (treeMode.nodes.length >= T2_NMAX) break;
      }
    }
    frontier = next;
  }
  return built;
}

// ===== ПУТЬ ОТ СТВОЛА К ВЕРШИНЕ =====
function t2PathTo(node) {
  const out = [];
  let n = node;
  while (n && n.parent) { out.unshift(n.parent); n = n.parent.from; }
  return out;
}

// ===== ОТРИСОВКА =====
function t2Render() {
  if (!treeMode || !M) return;
  tSvg2.style.display = 'block';
  tSvg2.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
  tSvg2.setAttribute('preserveAspectRatio', 'none');
  tSvg2.innerHTML = '';
  const map = imgMap();
  if (!map) return;
  const sw = px => px / M.k;
  const P = (ix, iy) => imgPxToSvg(map, ix, iy);
  const poly = (pts, stroke, width, extra) => {
    const s = pts.map(p => { const q = P(p.ix, p.iy);
      return q.x.toFixed(1) + ',' + q.y.toFixed(1); }).join(' ');
    return el('polyline', Object.assign({ points:s, fill:'none', stroke,
      'stroke-width':sw(width), 'pointer-events':'none',
      'stroke-linejoin':'round', 'stroke-linecap':'round' }, extra || {}));
  };

  const gS = el('g', {});
  const rg = treeMode.zone;
  const za = P(rg.x1, rg.top), zb = P(rg.x2, rg.y1);
  gS.appendChild(el('rect', { x:-M.vbW, y:-M.vbH, width:3*M.vbW, height:3*M.vbH,
    fill:'rgba(0,0,0,0)', 'pointer-events':'all' }));
  gS.appendChild(el('rect', { x:za.x, y:za.y, width:zb.x-za.x, height:zb.y-za.y,
    fill:'rgba(156,39,176,0.05)', stroke:'#9c27b0', 'stroke-width':sw(1),
    'stroke-dasharray':sw(4)+' '+sw(3), 'pointer-events':'none' }));

  for (const e of treeMode.edges)
    gS.appendChild(poly(e.pts, '#9c27b0', 1.3, { opacity:0.75 }));

  // узлы дерева — точки, чтобы «куда смотреть» было видно сразу
  for (const n of treeMode.nodes) {
    const p = P(n.ix, n.iy);
    gS.appendChild(el('circle', { cx:p.x, cy:p.y, r:sw(2), fill:'#9c27b0',
      opacity:0.9, 'pointer-events':'none' }));
  }

  if (treeMode.trunk.length) {
    const tp = [];
    treeMode.trunk.forEach(e => e.pts.forEach(p => tp.push(p)));
    gS.appendChild(poly(tp, '#1565c0', 2.6));
  }
  const r0 = P(treeMode.root.ix, treeMode.root.iy);
  gS.appendChild(el('circle', { cx:r0.x, cy:r0.y, r:sw(5), fill:'none',
    stroke:'#1565c0', 'stroke-width':sw(1.6), 'pointer-events':'none' }));

  const gH = el('g', {});
  gS.setAttribute('transform', worldTransform());
  gH.setAttribute('transform', worldTransform());
  tSvg2.appendChild(gS);
  tSvg2.appendChild(gH);
  treeMode.gHover = gH;
}

function t2RenderHover() {
  if (!treeMode || !treeMode.gHover) return;
  treeMode.gHover.innerHTML = '';
  const nh = treeMode.hovered;
  if (!nh) return;
  const map = imgMap();
  if (!map) return;
  const sw = px => px / M.k;
  const P = (ix, iy) => imgPxToSvg(map, ix, iy);
  const pts = [];
  t2PathTo(nh).forEach(e => e.pts.forEach(p => pts.push(p)));
  if (!pts.length) return;
  const s = pts.map(p => { const q = P(p.ix, p.iy);
    return q.x.toFixed(1) + ',' + q.y.toFixed(1); }).join(' ');
  treeMode.gHover.appendChild(el('polyline', { points:s, fill:'none',
    stroke:'#00c853', 'stroke-width':sw(3.2), opacity:0.9,
    'stroke-linejoin':'round', 'stroke-linecap':'round', 'pointer-events':'none' }));
  const q = P(nh.ix, nh.iy);
  treeMode.gHover.appendChild(el('circle', { cx:q.x, cy:q.y, r:sw(6), fill:'none',
    stroke:'#00c853', 'stroke-width':sw(2), 'pointer-events':'none' }));
}

// ===== МЫШЬ =====
function t2Hover(evt) {
  if (!treeMode || !M) return;
  const m = svgPt(evt);
  const map = imgMap();
  if (!map) return;
  let best = null, bd = 1e9;
  for (const n of treeMode.nodes) {
    const p = imgPxToSvg(map, n.ix, n.iy);
    const d = Math.hypot(p.x - m.x, p.y - m.y);
    if (d < bd) { bd = d; best = n; }
  }
  const nh = bd <= 20/M.k ? best : null;
  if (nh !== treeMode.hovered) { treeMode.hovered = nh; t2RenderHover(); }
  calStatus.textContent = nh
    ? ('Ветка: глубина ' + nh.depth + ', шагов ' +
       (t2PathTo(nh).reduce((s,e) => s + e.pts.length - 1, 0)) +
       (nh.end === 'boundary' ? ', доходит до границы' : '') +
       '. Клик — выбрать.')
    : 'Мимо ветви. Точки узлов — фиолетовые, ведите мышь к ближней.';
}

function t2Click(evt) {
  if (!treeMode) return;
  evt.preventDefault();
  const nh = treeMode.hovered;
  if (!nh) {
    calStatus.textContent = 'Клик мимо ветви. Сначала наведите мышь на фиолетовую точку узла.';
    return;
  }
  treeMode.trunk = treeMode.trunk.concat(t2PathTo(nh));
  treeMode.root = nh;
  treeMode.edges = [];
  treeMode.nodes = [nh];
  const t0 = performance.now();
  t2Build();
  const ms = performance.now() - t0;
  t2Hud('Выбрано. Дерево перестроено за ' + ms.toFixed(0) + ' мс.');
  if (nh.end === 'boundary' && nh.bnd !== 'r') { t2Render(); t2Commit(); return; }
  calStatus.textContent = 'Ветвь выбрана, дерево перестроено: ' + treeMode.edges.length +
    ' ветвей за ' + ms.toFixed(0) + ' мс. Клик — следующая ветвь; Enter — зафиксировать.';
  t2Render();
}

// ===== КЛАВИАТУРА =====
function t2Back() {
  if (!treeMode || !treeMode.trunk.length) {
    calStatus.textContent = 'Ствол пуст — убирать нечего.';
    return;
  }
  const e = treeMode.trunk.pop();
  treeMode.root = e.from;
  treeMode.edges = [];
  treeMode.nodes = [treeMode.root];
  t2Build();
  t2Hud('Сегмент убран.');
  calStatus.textContent = 'Сегмент убран, дерево перестроено. Backspace — ещё, Enter — зафиксировать.';
  t2Render();
}

function t2Commit() {
  if (!treeMode) return;
  const c = img.cal;
  const D = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
  const k = c.len / D;
  const ux = (c.ix2 - c.ix1)/D, uy = (c.iy2 - c.iy1)/D;
  const raw = [{ ix:c.ix1, iy:c.iy1 }];
  treeMode.trunk.forEach(e => e.pts.forEach(p => raw.push(p)));
  const pts = [];
  for (const p of raw) {
    const last = pts[pts.length-1];
    if (last && Math.hypot(p.ix - last.ix, p.iy - last.iy) < 1) continue;
    pts.push(p);
  }
  if (pts.length < 3) {
    calStatus.textContent = 'Слишком мало точек (' + pts.length + '). Продолжите выбор ветвей.';
    return;
  }
  rev.pts = pts.map(p => {
    const dx = p.ix - c.ix1, dy = p.iy - c.iy1;
    return { z: clamp((dx*ux + dy*uy)*k, 0, zLimit()),
             r: clamp((dx*uy - dy*ux)*k, 0, rev.R), id: ++uid };
  });
  const nEnd = treeMode.root;
  t2Finish('КОНТУР СОБРАН: ' + rev.pts.length + ' точек (заменили прежний список). ' +
    (nEnd.end === 'boundary' ? 'Дошли до границы квадранта. ' : '') +
    'Точки правятся мышью и в списке.');
}

function t2Finish(msg) {
  treeMode = null;
  tSvg2.style.display = 'none';
  btnTree2.textContent = 'Авто-обводка контура';
  calStatus.textContent = msg;
  if (typeof hudBase === 'function') visionHud(hudBase());
  renderPts(); rebuild3D(); renderSVG();
}

function t2Cancel() {
  treeMode = null;
  tSvg2.style.display = 'none';
  btnTree2.textContent = 'Авто-обводка контура';
  calStatus.textContent = 'Обводка отменена, точки контура не тронуты.';
  if (typeof hudBase === 'function') visionHud(hudBase());
  renderSVG();
}

// ===== СТАРТ =====
function t2Start() {
  if (!img.obj) { calStatus.textContent = 'Сначала загрузите чертёж (Импорт/история).'; return; }
  if (!(img.cal && img.cal.ok)) { calStatus.textContent = 'Сначала примените калибровку.'; return; }
  if (trace) cancelTrace();
  if (img.calibMode) exitCalib();

  const root = { ix:img.cal.ix1, iy:img.cal.iy1, depth:0,
                 end:'start', bnd:null, parent:null, dArr:null };
  treeMode = { root, trunk:[], visited:new Set([t2Key(root.ix, root.iy)]),
               edges:[], nodes:[root], zone:t2Zone(), hovered:null, gHover:null };
  btnTree2.textContent = 'Остановить обводку (дерево)';

  const t0 = performance.now();
  const n = t2Build();
  const ms = performance.now() - t0;

  if (!treeMode.edges.length) {
    t2Hud('Дерево пустое: от стартовой точки линий не видно.', true);
    calStatus.textContent = 'Дерево пустое: от стартовой точки линий не видно. ' +
      'Попробуйте поднять контраст чертежа или уменьшить V_THR.';
    t2Render();
    return;
  }
  t2Hud('Дерево построено за ' + ms.toFixed(0) + ' мс. Фиолетовые точки — узлы, ведите мышь.');
  calStatus.textContent = 'ДЕРЕВО: ' + treeMode.edges.length + ' ветвей, ' +
    treeMode.nodes.length + ' вершин за ' + ms.toFixed(0) + ' мс. ' +
    'Мышь — подсветка ветви, клик — выбрать. Enter — зафиксировать, ' +
    'Backspace — убрать сегмент, Esc — отмена.';
  t2Render();
}

// ===== ИНИЦИАЛИЗАЦИЯ: перехват кнопки и событий =====
function initTree() {
  tSvg2 = document.getElementById('trace-svg');
  btnTree2 = document.getElementById('btnTrace');
  if (!tSvg2 || !btnTree2) return;

  btnTree2.onclick = () => { if (treeMode) t2Cancel(); else t2Start(); };

  tSvg2.addEventListener('mousemove', t2Hover);
  tSvg2.addEventListener('mousedown', t2Click);

  document.addEventListener('keydown', e => {
    if (!treeMode) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === 'Escape')    { e.preventDefault(); t2Cancel(); }
    else if (e.key === 'Enter'){ e.preventDefault(); t2Commit(); }
    else if (e.key === 'Backspace') { e.preventDefault(); t2Back(); }
  });
}
document.addEventListener('DOMContentLoaded', initTree);
