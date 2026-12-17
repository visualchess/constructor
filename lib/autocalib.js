// autocalib.js — АВТО-ПРОВЕРКА И УТОЧНЕНИЕ КАЛИБРОВКИ
// Вызывается вручную кнопкой рядом с группой калибровки.
// Ничего не применяет к изображению автоматически: только считает,
// показывает детали и спрашивает, сохранять ли результат в config.json.

let lastOrientation = null, lastAxes = null, lastAutoCalib = null;

function acTrace(text) {
  const el = document.getElementById('autoCalTrace');
  if (el) el.textContent = text;
  console.log(text);
}

function acParabolaVertex(y0, y1, y2, step) {
  const d = y0 - 2 * y1 + y2;
  if (Math.abs(d) < 1e-9) return 0;
  return 0.5 * (y0 - y2) / d * step;
}

async function autoCheckOrientation() {
  if (typeof visionReady !== 'function' || !visionReady()) {
    acTrace('ОРИЕНТАЦИЯ: нет чертежа.'); return null;
  }
  if (typeof cvLoad === 'function') await cvLoad();
  const src = cv.imread(vCv);
  const gray = new cv.Mat(); cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const small = new cv.Mat();
  const W = 800, H = Math.round(gray.rows * W / gray.cols);
  cv.resize(gray, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  const bw = new cv.Mat();
  cv.threshold(small, bw, 160, 255, cv.THRESH_BINARY_INV);

  const sweep = [];
  for (let a = -0.3; a <= 0.3001; a += 0.02) {
    const M = cv.getRotationMatrix2D(new cv.Point(W / 2, H / 2), a, 1);
    const rot = new cv.Mat(); cv.warpAffine(bw, rot, M, new cv.Size(W, H));
    const pv = new cv.Mat(); cv.reduce(rot, pv, 0, cv.REDUCE_SUM, cv.CV_32F);
    const m1 = new cv.Mat(), s1 = new cv.Mat(); cv.meanStdDev(pv, m1, s1);
    const sv = s1.data64F ? s1.data64F[0] : s1.data[0];
    const ph = new cv.Mat(); cv.reduce(rot, ph, 1, cv.REDUCE_SUM, cv.CV_32F);
    const m2 = new cv.Mat(), s2 = new cv.Mat(); cv.meanStdDev(ph, m2, s2);
    const sh = s2.data64F ? s2.data64F[0] : s2.data[0];
    sweep.push({ a: +a.toFixed(3), v: sv, h: sh });
    rot.delete(); M.delete(); pv.delete(); m1.delete(); s1.delete();
    ph.delete(); m2.delete(); s2.delete();
  }
  src.delete(); gray.delete(); small.delete(); bw.delete();

  let iv = 0, ih = 0;
  sweep.forEach((p, i) => {
    if (p.v > sweep[iv].v) iv = i;
    if (p.h > sweep[ih].h) ih = i;
  });
  const fv = acParabolaVertex(sweep[Math.max(0, iv - 1)].v, sweep[iv].v,
    sweep[Math.min(sweep.length - 1, iv + 1)].v, 0.02);
  const fh = acParabolaVertex(sweep[Math.max(0, ih - 1)].h, sweep[ih].h,
    sweep[Math.min(sweep.length - 1, ih + 1)].h, 0.02);
  lastOrientation = {
    angle: +(sweep[iv].a + fv).toFixed(4),
    angleH: +(sweep[ih].a + fh).toFixed(4),
    vertStd: Math.round(sweep[iv].v), horizStd: Math.round(sweep[ih].h)
  };
  return lastOrientation;
}

function autoFindAxes() {
  if (typeof visionReady !== 'function' || !visionReady()) {
    acTrace('ОСИ СИММЕТРИИ: нет чертежа.'); return null;
  }
  const sw = Math.ceil(vW / 800), sh = Math.ceil(vH / 600);
  const W = Math.floor(vW / sw), H = Math.floor(vH / sh);
  const b = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      b[y * W + x] = vGray[(y * sh) * vW + (x * sw)] < 160 ? 1 : 0;

  const cy = img.cal ? img.cal.iy1 / sh : H / 2;
  const cx = img.cal ? (img.cal.ix1 + img.cal.ix2) / 2 / sw : W / 2;
  let bestY = cy, scoreY = -1;
  for (let y0 = Math.max(1, Math.round(cy) - 30);
       y0 <= Math.min(H - 2, Math.round(cy) + 30); y0++) {
    let s = 0;
    for (let y = 0; y < H; y++) {
      const y2 = 2 * y0 - y;
      if (y2 < 0 || y2 >= H) continue;
      const r1 = y * W, r2 = y2 * W;
      for (let x = 0; x < W; x++) if (b[r1 + x] && b[r2 + x]) s++;
    }
    if (s > scoreY) { scoreY = s; bestY = y0; }
  }
  let bestX = cx, scoreX = -1;
  for (let x0 = Math.max(1, Math.round(cx) - 30);
       x0 <= Math.min(W - 2, Math.round(cx) + 30); x0++) {
    let s = 0;
    for (let x = 0; x < W; x++) {
      const x2 = 2 * x0 - x;
      if (x2 < 0 || x2 >= W) continue;
      for (let y = 0; y < H; y++) if (b[y * W + x] && b[y * W + x2]) s++;
    }
    if (s > scoreX) { scoreX = s; bestX = x0; }
  }
  lastAxes = {
    iy: +(bestY * sh).toFixed(2),
    ix: +(bestX * sw).toFixed(2),
    scoreY: scoreY, scoreX: scoreX
  };
  return lastAxes;
}

async function autoCalibRun() {
  const modal = document.getElementById('autoCalibModal');
  const details = document.getElementById('autoCalibDetails');
  if (!modal || !details) return null;
  if (typeof visionReady !== 'function' || !visionReady()) {
    acTrace('АВТОКАЛИБРОВКА: нет чертежа.');
    details.textContent = 'Нет загруженного чертежа.';
    modal.style.display = 'flex';
    return null;
  }

  acTrace('АВТОКАЛИБРОВКА: считаю ориентацию…');
  const o = await autoCheckOrientation();
  acTrace('АВТОКАЛИБРОВКА: ищу оси симметрии…');
  const a = autoFindAxes();
  if (!o || !a) {
    details.textContent = 'Не удалось рассчитать параметры.';
    modal.style.display = 'flex';
    return null;
  }

  const cal = img.cal || {};
  const midX = (cal.ix1 + cal.ix2) / 2;
  const dy = Math.abs(((cal.iy1 + cal.iy2) / 2) - a.iy);
  const dx = Math.abs(midX - a.ix);
  const aligned = Math.abs(o.angle) < 0.02 && Math.abs(o.angleH) < 0.02;
  const text =
    'ОРИЕНТАЦИЯ\n' +
    '  лучший угол: ' + o.angle + '° (по строкам ' + o.angleH + '°)\n' +
    '  резкость проекций: верт. ' + o.vertStd + ', гориз. ' + o.horizStd + '\n' +
    '  вывод: ' + (aligned ? 'чертёж выровнен' : 'есть наклон — нужна правка') + '\n\n' +
    'ОСИ СИММЕТРИИ\n' +
    '  r = 0   → iy = ' + a.iy + '  (сейчас iy1=' + (cal.iy1 != null ? cal.iy1.toFixed(2) : '—') +
      ', iy2=' + (cal.iy2 != null ? cal.iy2.toFixed(2) : '—') + '; Δ=' + dy.toFixed(2) + ' px)\n' +
    '  z = L/2 → ix = ' + a.ix + '  (сейчас середина=' + (isFinite(midX) ? midX.toFixed(2) : '—') +
      '; Δ=' + dx.toFixed(2) + ' px)\n' +
    '  корреляция отражений: ' + a.scoreY + ' / ' + a.scoreX + '\n\n' +
    'Изображение и калибровка НЕ изменены. Сохранить результаты в config.json?';

  lastAutoCalib = {
    checkedAt: new Date().toISOString(),
    orientation: o,
    axes: a,
    current: {
      ix1: cal.ix1, iy1: cal.iy1, ix2: cal.ix2, iy2: cal.iy2,
      midX: isFinite(midX) ? midX : null
    },
    delta: { iyPx: +dy.toFixed(2), ixPx: +dx.toFixed(2) },
    aligned: aligned
  };
  details.textContent = text;
  acTrace('АВТОКАЛИБРОВКА: расчёт завершён. ' +
    'угол=' + o.angle + '°, iy=' + a.iy + ', ix=' + a.ix);
  modal.style.display = 'flex';
  return lastAutoCalib;
}

function autoCalibSaveToConfig() {
  if (!lastAutoCalib) return;
  if (typeof setConfigCalibration === 'function')
    setConfigCalibration(lastAutoCalib);
  const modal = document.getElementById('autoCalibModal');
  if (modal) modal.style.display = 'none';
  const details = document.getElementById('autoCalibDetails');
  if (details) details.textContent += '\n\nСохранено в config.json.';
  if (typeof calStatus !== 'undefined' && calStatus)
    calStatus.textContent = 'Результаты авто-проверки калибровки сохранены в config.json.';
}

// Обратная совместимость с кнопками старой диагностики на вкладке Вид
async function visionCheckOrientation() { return autoCheckOrientation(); }
function visionFindAxes() { return autoFindAxes(); }
