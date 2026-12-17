// calib.js — КАЛИБРОВКА: фазы, применение, поворот, модалка оси

let btnCal = null, btnCalApply = null, btnAutoPt = null, calStatus = null;

function initCalib() {
  btnCal = document.getElementById('btnCal');
  btnCalApply = document.getElementById('btnCalApply');
  btnAutoPt = document.getElementById('btnAutoPt');
  calStatus = document.getElementById('calStatus');

  btnCal.onclick = () => {
    if (!img.obj) return;
    if (img.calibMode) { exitCalib(); return; }
    img.calibMode = true;
    img.draft = { pts:[], phase:'set1', refineIdx:0 };
    img.cur = null;
    svg.classList.add('calib-mode');
    btnCal.style.background = '#cce4f7'; btnCal.style.color = '#000';
    btnCal.textContent = 'ВЫХОД из калибровки (Esc)';
    btnCalApply.style.display = 'block';
    btnAutoPt.style.display = 'block';
    calStatus.textContent = 'Фаза 1: наведите мишень на НАЧАЛО отрезка и кликните.';
    renderSVG();
  };

  btnCalApply.onclick = () => {
    if (!img.draft || img.draft.pts.length < 2) {
      calStatus.textContent = 'Сначала поставьте обе точки!';
      return;
    }
    applyCal();
  };

  btnAutoPt.onclick = () => autoSnapVertical();

  document.getElementById('axisAvg').onclick = () => {
    document.getElementById('axisModal').style.display = 'none';
    if (!pendingAxis) return;
    const { p1, p2 } = pendingAxis; pendingAxis = null;
    const iyA = (p1.iy + p2.iy) / 2;
    doFinalizeCal({ ix:p1.ix, iy:iyA }, { ix:p2.ix, iy:iyA }, Math.abs(p2.ix - p1.ix));
  };

  document.getElementById('axisRotate').onclick = () => {
    document.getElementById('axisModal').style.display = 'none';
    if (!pendingAxis) return;
    const { p1, p2 } = pendingAxis; pendingAxis = null;
    const rot = rotateImageForAxis(p1, p2);
    const newIm = new Image();
    newIm.onload = () => {
      img.obj = newIm;
      img.url = rot.url;
      img.name = (img.name || 'Картинка') + ' (повёрнута)';
      addToHistory(rot.url, img.name);
      if (img.draft) img.draft.pts = [rot.np1, rot.np2];
      doFinalizeCal(rot.np1, rot.np2, Math.abs(rot.np2.ix - rot.np1.ix));
    };
    newIm.src = rot.url;
  };

  document.getElementById('axisCancel').onclick = () => {
    document.getElementById('axisModal').style.display = 'none';
    pendingAxis = null;
    calStatus.textContent = 'Применение отменено. Уточните точки лупой (Enter) или выберите способ выравнивания.';
  };

  document.getElementById('calLen').oninput = () => {
    if (img.cal && img.cal.ok) {
      applyCal();
    } else if (img.draft && img.draft.pts.length >= 2) {
      const p1 = img.draft.pts[0], p2 = img.draft.pts[1];
      const pxDist = Math.hypot(p2.ix - p1.ix, p2.iy - p1.iy);
      const len = Math.max(0.001, parseFloat(document.getElementById('calLen').value) || 1);
      calStatus.textContent = 'Предварительный масштаб: 1 px = ' + (len/pxDist).toFixed(5) +
        ' м (экран не меняется).';
    }
    renderSVG();
  };
}

function exitCalib() {
  img.calibMode = false; img.draft = null; img.cur = null; img.freeze = null;
  svg.classList.remove('calib-mode');
  btnCal.style.background = ''; btnCal.style.color = '';
  btnCal.textContent = 'Калибровка: 2 клика по чертежу';
  btnCalApply.style.display = 'none';
  btnAutoPt.style.display = 'none';
  calStatus.textContent = img.cal ? 'Калибровка сохранена: отрезок = ' + img.cal.len + ' м.'
                                  : 'Калибровка не выполнена.';
  renderSVG();
}

// Постановка точки из клика по холсту (вызывается из ui.js)
function commitCalPoint() {
  if (!img.obj || !img.cur) { calStatus.textContent = 'Сначала наведите мишень мышью.'; return; }
  const d = img.draft;
  if (d.phase === 'set1') {
    d.pts[0] = { ix:img.cur.ix, iy:img.cur.iy };
    d.pts.length = 1;
    d.phase = 'set2';
    calStatus.textContent = 'Точка №1 поставлена. Фаза 2: наведите мишень на КОНЕЦ отрезка и кликните.';
  } else if (d.phase === 'set2') {
    d.pts[1] = { ix:img.cur.ix, iy:img.cur.iy };
    d.phase = 'done';
    const pxDist = Math.hypot(d.pts[1].ix - d.pts[0].ix, d.pts[1].iy - d.pts[0].iy);
    const len = Math.max(0.001, parseFloat(document.getElementById('calLen').value) || 1);
    calStatus.textContent = 'Обе точки поставлены. Лупа — по клику на красном кружке. ' +
      'Можете сразу жать «Применить». Предв.: 1 px = ' + (len/pxDist).toFixed(5) + ' м.';
  }
  renderSVG();
}

// ===== СОГЛАШЕНИЕ О КАЛИБРОВКЕ =====
// 1) Калибровка — основополагающая информация детали.
// 2) Калибровочные точки всегда лежат на оси вращения: после применения
//    ноль r привязывается к прямой, проходящей через них (r1 = 0).
//    Если точки на разной высоте — спрашиваем: осреднить или повернуть.
// 3) При «Зеркальной по длине» линия отражения ложится на середину
//    между калибровочными точками: z1 = 0, z2 = L, z = L/2 — центр рамки.
function calPtsNow() {
  if (img.draft && img.draft.pts.length >= 2) return img.draft.pts;
  if (img.cal && img.cal.ok) return [
    { ix:img.cal.ix1, iy:img.cal.iy1 }, { ix:img.cal.ix2, iy:img.cal.iy2 }];
  return null;
}

function doFinalizeCal(p1, p2, hdist) {
  if (!img.obj) return false;
  const len = Math.max(0.001, parseFloat(document.getElementById('calLen').value) || 1);
  const k = len / hdist;
  const H = img.obj.naturalHeight;

  rev.L = len;
  rev.R = Math.max(k * p1.iy, k * (H - p1.iy));

  if (!(img.cal && img.cal.ok)) img.off = { z:0, r:0 };

  img.cal = { ix1:p1.ix, iy1:p1.iy, ix2:p2.ix, iy2:p2.iy,
              z1:0, r1:0, len, ok:true };

  img.draft = null;
  img.calibMode = false; img.cur = null; img.freeze = null;
  svg.classList.remove('calib-mode');
  btnCal.style.background = ''; btnCal.style.color = '';
  btnCal.textContent = 'Калибровка: 2 клика по чертежу';
  btnCalApply.style.display = 'none';
  btnAutoPt.style.display = 'none';
  calStatus.textContent = 'ОСЬ: r = 0 проходит через калибровочные точки. ' +
    'Решётка ' + rev.L.toFixed(3) + ' × ' + (2*rev.R).toFixed(3) + ' м, 1 px = ' + k.toFixed(5) + ' м. ' +
    (rev.sym ? 'Линия отражения — z = ' + (rev.L/2).toFixed(3) + ' м (посередине между точками). ' : '') +
    'Затем обводите контур.';
  resetWorldView();
  renderSVG(); rebuild3D();
  return true;
}

function rotateImageForAxis(p1, p2) {
  const im = img.obj;
  const W = im.naturalWidth, H = im.naturalHeight;
  const ang = Math.atan2(p2.iy - p1.iy, p2.ix - p1.ix);
  const c = Math.cos(ang), s = Math.sin(ang);
  const tf = (x, y) => {
    const dx = x - p1.ix, dy = y - p1.iy;
    return [ p1.ix + dx*c + dy*s, p1.iy - dx*s + dy*c ];
  };
  const cs = [[0,0],[W,0],[0,H],[W,H]].map(q => tf(q[0], q[1]));
  const minX = Math.min(cs[0][0], cs[1][0], cs[2][0], cs[3][0]);
  const maxX = Math.max(cs[0][0], cs[1][0], cs[2][0], cs[3][0]);
  const minY = Math.min(cs[0][1], cs[1][1], cs[2][1], cs[3][1]);
  const maxY = Math.max(cs[0][1], cs[1][1], cs[2][1], cs[3][1]);
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(maxX - minX);
  cv.height = Math.ceil(maxY - minY);
  const ctx = cv.getContext('2d');
  ctx.translate(-minX, -minY);
  ctx.translate(p1.ix, p1.iy);
  ctx.rotate(-ang);
  ctx.translate(-p1.ix, -p1.iy);
  ctx.drawImage(im, 0, 0);
  const n1 = tf(p1.ix, p1.iy), n2 = tf(p2.ix, p2.iy);
  return {
    url: cv.toDataURL('image/png'),
    np1: { ix: n1[0] - minX, iy: n1[1] - minY },
    np2: { ix: n2[0] - minX, iy: n2[1] - minY }
  };
}

function applyCal() {
  const pts = calPtsNow();
  if (!pts || !img.obj) return false;
  const p1 = pts[0], p2 = pts[1];
  const dx = Math.abs(p2.ix - p1.ix);
  const dy = p2.iy - p1.iy;
  if (dx < 1e-6) {
    calStatus.textContent = 'Точки на одной вертикали — это не осевой отрезок. Поставьте их слева и справа.';
    return false;
  }
  if (Math.abs(dy) > 3) {
    pendingAxis = { p1:{ix:p1.ix, iy:p1.iy}, p2:{ix:p2.ix, iy:p2.iy} };
    document.getElementById('axisMsg').textContent =
      'Разница высот точек: ' + Math.abs(dy).toFixed(1) + ' px. ' +
      'По соглашению обе лежат на оси вращения. Как поступить?';
    document.getElementById('axisModal').style.display = 'flex';
    document.getElementById('axisAvg').focus();
    return false;
  }
  return doFinalizeCal(p1, p2, dx);
}
