// mask.js — АВТО-ПОИСК ДЕТАЛИ НА ЧЕРТЕЖЕ
//
// Сценарий: тело вращения + зеркальная симметрия. Из картинки убираются все
// точки, у которых нет коррелятов во всех четырёх квадрантах (зеркало по оси
// вращения и по плоскости лево=право). Размерные линии, надписи, допуски не
// зеркалятся — исчезают. При rev.sym=false фильтр деградирует до двух квадрантов.
//
// Интерфейс: кнопка «Авто-поиск детали на чертеже» открывает окно с прогресс-баром
// на 9 шагов. Каждый шаг выполняется автоматически, в лог пишется
// «Шаг N — действие (мс) — результат». По завершении окно предлагает решение:
// «Записать профиль в контур» (Enter) или «Отмена» (Esc).
//
// ТОЛЩИНА ЛИНИЙ. Первый шаг измеряет толщину штриха и, если линия тоньше
// допуска зеркального фильтра, утолщает её на 1–2 px. Иначе разбор чертежа
// рассыпается: квадрант-фильтр ищет зеркального двойника в пределах эрозии,
// а тонкий штрих эрозия съедает целиком — так «Колёса электровоза.gif» давали
// 867 точек обрывка вместо силуэта. Утолщение возвращается в шаге «Профиль»
// (эрозия тела больше на столько же), поэтому граница остаётся на середине линии.
// K (Л) — послойная диагностика поверх холста без модального окна (для отладки).
//
// ЗАПИСЬ ПРОФИЛЯ: чистка петель (деспайкер) + прижим опорных точек к кромке
// силуэта. Кривая Безье сэмплируется (Catmull-Rom, все сегменты включая крайние),
// точки, порождающие вылет за контур, ОПУСКАЮТСЯ по r (только вниз — петли
// невозможны по построению). Маска силуэта живёт в памяти до конца сессии,
// поэтому кнопка «Убрать петли» работает и после записи контура.

const M4_THR   = 160;  // порог темноты, уровни серого
const M4_ERODE = 1;    // допуск зеркала (радиус эрозии), px
const M4_DIL   = 5;    // диаметр замыкания, px
const M4_OPEN  = 7;    // диаметр открытия, px
const M4_AXIS_BAND = 3;   // полоса вокруг оси, где ищем штрихпунктир, px
const M4_AXIS_MINLEN = 80;// минимальная длина найденной осевой линии, px
const M4_MIN_CORE = 4;    // какой толщины штрих обязан остаться ПОСЛЕ эрозии допуска, px
const M4_THICK_MAX = 2;   // больше не утолщаем: начнут слипаться соседние линии

// Пиксельные константы калибруются под размер чертежа: на мелких изображениях
// эрозия 1 px и ядра 5/7 px съедают весь контур.
const M4_REF_W = 3380;
function m4Scale() { return Math.max(0.2, Math.min(1, vW / M4_REF_W)); }
function m4Erode() { return vW < 1500 ? 0 : M4_ERODE; }
// Допуск зеркала, px. На растре и скане левая и правая половины расходятся
// на 1–3 px: линии нарисованы с разной толщиной и попадают в разные пиксели.
// Жёсткая проверка «пиксель в пиксель» оставляет от детали только длинные
// вертикали (так gif давал полосу 105 px вместо колеса). Допуск — 0.1 %
// длины калибровки, в пределах 1..4 px.
function m4MirrorTol(D) {
  return Math.max(1, Math.min(4, Math.round((D || 0) / 1000)));
}
function m4Dil() { return Math.max(M4_DIL, Math.round(M4_DIL * m4Scale())); }
function m4Open() { return Math.max(1, Math.round(M4_OPEN * m4Scale())); }

let mMaskU8 = null, mMaskW = 0, mMaskH = 0, mMaskCal = null, mMaskEdgeR = null;
let mDbgInput = null;
// Толщина линий, измеренная на старте пайплайна, и бинарная карта штрихов
// после утолщения (её видят квадрант-фильтр, бинаризация и всё остальное).
let m4Stroke = 0, m4Thick = 0, m4Ink = null;

const M4_NAMES = [
  'Толщина линий',
  'Квадрант-фильтр',
  'Бинаризация',
  'Удаление разметки',
  'Совмещение с фильтром',
  'Крупнейшая компонента',
  'Заливка дыр',
  'Открытие',
  'Профиль'
];

let mSteps = [], mState = -1, mRunning = false, mDone = false;
let mOverlay = null, mRafOn = false, mBlinkTimer = null;
function mStopBlink() {
  if (mBlinkTimer) { clearInterval(mBlinkTimer); mBlinkTimer = null; }
}
let mCommitBtn2 = null;
let mModal = null, mBarCells = [], mCap = null, mLog = null;
let mBtnOk = null, mBtnNo = null;
let mDebugPanel = null, mTabBox = null, mStepCanvas = null, mStepText = null, mBtnDebug = null;

// ===== ФИЛЬТР ЧЕТЫРЁХ КВАДРАНТОВ =====
function m4At(m, w, h, x, y) {
  if (x < 0 || y < 0 || x >= w || y >= h) return 0;
  return m[y * w + x];
}

function m4MinFilter(src, w, h, r) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 255;
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) { const v = src[row + xx]; if (v < m) m = v; }
      tmp[row + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 255;
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let yy = y0; yy <= y1; yy++) { const v = tmp[yy * w + x]; if (v < m) m = v; }
      out[y * w + x] = m;
    }
  }
  return out;
}

// Утолщение (max-фильтр): тот же радиус и та же двумерная развёртка, что у
// m4MinFilter, но наружу, а не внутрь. Нужно ровно одно — вернуть штриху
// толщину, которую съедает эрозия допуска.
function m4MaxFilter(src, w, h, r) {
  if (!r) return src;
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 0;
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) { const v = src[row + xx]; if (v > m) m = v; }
      tmp[row + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 0;
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let yy = y0; yy <= y1; yy++) { const v = tmp[yy * w + x]; if (v > m) m = v; }
      out[y * w + x] = m;
    }
  }
  return out;
}

// Толщина штриха: медиана вертикального прогона в первом тёмном пикселе
// столбца. Медиана, а не среднее: длинные горизонтальные линии и рамки дают
// длинные прогоны, но их меньшинство. Так же измеряет шаг «Профиль», поэтому
// оба места говорят об одном и том же штрихе.
function m4FirstRunMedian(m, w, h) {
  const lens = [];
  for (let x = 1; x < w - 1; x++) {
    let yt = -1;
    for (let y = 0; y < h; y++) { if (m[y * w + x]) { yt = y; break; } }
    if (yt < 0) continue;
    let lo = yt; while (lo - 1 >= 0 && m[(lo - 1) * w + x]) lo--;
    let hi = yt; while (hi + 1 < h && m[(hi + 1) * w + x]) hi++;
    lens.push(hi - lo + 1);
  }
  if (!lens.length) return 0;
  lens.sort((a, b) => a - b);
  return lens[lens.length >> 1];
}

// Готовим карту штрихов на старте: порог + утолщение, если линия тонкая.
// Возвращает { dark, ink, stroke, thick, added }.
function m4PrepareInk() {
  const w = vW, h = vH;
  const dark = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) dark[i] = vGray[i] < M4_THR ? 255 : 0;
  const stroke = m4FirstRunMedian(dark, w, h);
  // Сколько не хватает штриху, чтобы после эрозии допуска остался рабочий костяк.
  const need = M4_MIN_CORE + 2 * m4Erode() - stroke;
  const thick = Math.max(0, Math.min(M4_THICK_MAX, Math.ceil(need / 2)));
  const ink = thick ? m4MaxFilter(dark, w, h, thick) : dark;
  let added = null, addPx = 0;
  if (thick) {
    added = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (ink[i] && !dark[i]) { added[i] = 255; addPx++; }
  }
  m4Stroke = stroke; m4Thick = thick; m4Ink = ink;
  return { dark: dark, ink: ink, stroke: stroke, thick: thick, added: added, addPx: addPx };
}

function m4Quad() {
  if (!visionReady()) return null;
  const w = vW, h = vH;
  // Карту штрихов готовит шаг «Толщина линий»: он уже учёл, насколько тонок
  // штрих, и утолстил его. Если шаг не выполнялся — считаем порог здесь.
  const dark = m4Ink || (() => {
    const d = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) d[i] = vGray[i] < M4_THR ? 255 : 0;
    return d;
  })();
  const c = img.cal;
  const D = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
  const tol = m4MirrorTol(D);
  const er = m4MaxFilter(dark, w, h, tol);
  const ux = (c.ix2 - c.ix1) / D, uy = (c.iy2 - c.iy1) / D;
  const nx = -uy, ny = ux;
  const s1 = c.ix1 * ux + c.iy1 * uy, s2 = c.ix2 * ux + c.iy2 * uy;
  const t1 = c.ix1 * nx + c.iy1 * ny;
  const useLR = !!rev.sym;

  const out = new Uint8Array(w * h);
  let cnt = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!er[i]) continue;
      const s = x * ux + y * uy, t = x * nx + y * ny;
      const t2 = 2 * t1 - t;
      if (!m4At(er, w, h, Math.round(s * ux + t2 * nx),
                        Math.round(s * uy + t2 * ny))) continue;
      if (useLR) {
        const sb = s1 + s2 - s;
        if (!m4At(er, w, h, Math.round(sb * ux + t * nx),
                          Math.round(sb * uy + t * ny))) continue;
        if (!m4At(er, w, h, Math.round(sb * ux + t2 * nx),
                          Math.round(sb * uy + t2 * ny))) continue;
      }
      out[i] = 255; cnt++;
    }
  }
  const killed = new Uint8Array(w * h);
  let killedCnt = 0;
  for (let i = 0; i < w * h; i++) {
    if (dark[i] && !out[i]) { killed[i] = 255; killedCnt++; }
  }
  return { mask: out, killed, w, h, cnt, killedCnt, tol };
}

function m4ArrToUrl(m, w, h, r, g, b) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) if (m[i]) {
    id.data[i*4] = r; id.data[i*4+1] = g; id.data[i*4+2] = b; id.data[i*4+3] = 200;
  }
  ctx.putImageData(id, 0, 0);
  return c.toDataURL();
}

function mHexRgb(hex) {
  const s = String(hex || '').replace('#', '');
  if (s.length !== 6) return [255, 154, 162];
  return [parseInt(s.slice(0,2),16), parseInt(s.slice(2,4),16), parseInt(s.slice(4,6),16)];
}

// Растровый слой удаляемых точек с учётом заданной «толщины» (дилатация)
function mThickenUrl(arr, w, h, hex, radius) {
  const rgb = mHexRgb(hex);
  const r = Math.max(1, Math.min(40, parseInt(radius, 10) || 1));
  if (typeof cv !== 'undefined' && cv.Mat && cv.dilate && cv.getStructuringElement) {
    try {
      const src = new cv.Mat(h, w, cv.CV_8UC1);
      src.data.set(arr);
      const k = cv.getStructuringElement(cv.MORPH_ELLIPSE,
        { width: 2 * r + 1, height: 2 * r + 1 });
      const dst = new cv.Mat();
      cv.dilate(src, dst, k);
      k.delete();
      const url = m4ArrToUrl(dst.data, w, h, rgb[0], rgb[1], rgb[2]);
      src.delete(); dst.delete();
      return url;
    } catch (e) { /* fallback на тонкий слой */ }
  }
  return m4ArrToUrl(arr, w, h, rgb[0], rgb[1], rgb[2]);
}

function m4CvToUrl(mat) {
  return m4ArrToUrl(mat.data, vW, vH, 255, 152, 0);
}

// Шаг 1: выжившие — зелёным, убитые квадрант-фильтром — красным
function m4QuadColorUrl(q) {
  const c = document.createElement('canvas'); c.width = q.w; c.height = q.h;
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(q.w, q.h); const d = id.data;
  const add = mHexRgb(dbgAddedColor), rem = mHexRgb(dbgRemovedColor);
  for (let i = 0; i < q.w * q.h; i++) {
    if (q.mask[i]) {
      d[i*4] = add[0]; d[i*4+1] = add[1]; d[i*4+2] = add[2]; d[i*4+3] = 230;
    } else if (q.killed[i]) {
      d[i*4] = rem[0]; d[i*4+1] = rem[1]; d[i*4+2] = rem[2]; d[i*4+3] = 230;
    }
  }
  ctx.putImageData(id, 0, 0);
  return c.toDataURL();
}

// Шаг 4: крупнейшая компонента (добавляемая) — зелёным, остальные (удаляемые) — розовым
function m4ComponentsColorUrl(src, w, h, best) {
  const add = mHexRgb(dbgAddedColor), rem = mHexRgb(dbgRemovedColor);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(w, h); const d = id.data;
  for (let i = 0; i < w * h; i++) {
    const lbl = src[i];
    if (!lbl) continue;
    const p = (lbl === best) ? add : rem;
    d[i*4] = p[0]; d[i*4+1] = p[1]; d[i*4+2] = p[2];
    d[i*4+3] = (lbl === best) ? 235 : 120;
  }
  ctx.putImageData(id, 0, 0);
  return c.toDataURL();
}

// ===== OPENCV =====
function cvLoad() {
  return new Promise((res, rej) => {
    if (window.cv && window.cv.getBuildInformation) return res();
    const s = document.createElement('script');
    s.src = 'lib/opencv.js';
    s.onload = () => {
      const t0 = Date.now();
      const wait = () => {
        if (window.cv && window.cv.getBuildInformation) res();
        else if (Date.now() - t0 > 30000) rej(new Error('opencv.js не инициализировался'));
        else setTimeout(wait, 100);
      };
      wait();
    };
    s.onerror = () => rej(new Error('файл lib/opencv.js не найден'));
    document.head.appendChild(s);
  });
}

// ===== МОДАЛЬНОЕ ОКНО =====
function mEnsureModal() {
  if (mModal) return mModal;
  mModal = document.createElement('div');
  mModal.id = 'mask-modal';
  mModal.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.55);' +
    'z-index:400; display:none; justify-content:center; align-items:center;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#fff; border-radius:10px; padding:18px 22px; width:760px;' +
    'max-width:92vw; max-height:92vh; overflow-y:auto;' +
    'box-shadow:0 8px 30px rgba(0,0,0,0.4); font:13px/1.5 sans-serif;';
  const title = document.createElement('div');
  title.textContent = 'Авто-поиск детали на чертеже';
  title.style.cssText = 'font-weight:bold; font-size:15px; margin-bottom:12px;';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex; gap:4px; margin-bottom:5px;';
  mBarCells = [];
  for (let i = 0; i < M4_NAMES.length; i++) {
    const c = document.createElement('div');
    c.style.cssText = 'flex:1; height:14px; background:#e0e0e0; border-radius:3px;' +
      'transition:background 0.2s;';
    c.title = (i + 1) + '. ' + M4_NAMES[i];
    bar.appendChild(c); mBarCells.push(c);
  }
  mCap = document.createElement('div');
  mCap.style.cssText = 'font-size:11px; color:#777; margin-bottom:8px;';
  mCap.textContent = '—';
  mLog = document.createElement('div');
  mLog.style.cssText = 'max-height:46vh; overflow-y:auto; background:#f7f7f7;' +
    'border:1px solid #e5e5e5; border-radius:5px; padding:8px 10px;' +
    'font:13px/1.6 Consolas, monospace; white-space:pre-wrap;';
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex; gap:10px; justify-content:flex-end; margin-top:14px;';
  mBtnNo = document.createElement('button');
  mBtnNo.textContent = 'Отмена (Esc)';
  mBtnNo.style.cssText = 'padding:6px 14px; background:#f0f0f0; color:#000;' +
    'border:1px solid #adadad; border-radius:4px; cursor:pointer;';
  mBtnOk = document.createElement('button');
  mBtnOk.textContent = 'Записать профиль в контур (Enter)';
  mBtnOk.style.cssText = 'padding:6px 14px; background:#f0f0f0; color:#000;' +
    'border:1px solid #adadad; border-radius:4px; cursor:pointer; font-weight:bold; display:none;';
  mBtnOk.onclick = () => mCommit();
  mBtnNo.onclick = () => mCancel();
  const mBtnMin = document.createElement('button');
  mBtnMin.textContent = 'Свернуть';
  mBtnMin.style.cssText = 'padding:6px 14px; background:#f0f0f0; color:#000;' +
    'border:1px solid #adadad; border-radius:4px; cursor:pointer;';
  mBtnMin.title = 'Скрыть окно, оставить этапы на холсте';
  mBtnMin.onclick = () => mModalClose();
  foot.appendChild(mBtnMin); foot.appendChild(mBtnNo); foot.appendChild(mBtnOk);
  box.append(title, bar, mCap, mLog, foot);
  mModal.appendChild(box);
  document.body.appendChild(mModal);
  return mModal;
}

function mModalOpen() {
  mEnsureModal();
  mBarCells.forEach(c => c.style.background = '#e0e0e0');
  mLog.textContent = '';
  mCap.textContent = 'Подготовка…';
  mBtnOk.style.display = 'none';
  mDone = false;
  mModal.style.display = 'flex';
}
function mModalClose() { if (mModal) mModal.style.display = 'none'; }

function mLogLine(s) {
  mLog.textContent += (mLog.textContent ? '\n' : '') + s;
  mLog.scrollTop = mLog.scrollHeight;
}

function mBarDone(i) { mBarCells[i].style.background = '#4caf50'; }
function mBarCur(i)  { mBarCells[i].style.background = '#ffb300'; }

// ===== ВЕРТИКАЛЬНЫЙ СПИСОК ЭТАПОВ НА ВКЛАДКЕ «КОНТУР» =====
function mEnsureDebugPanel() {
  if (mDebugPanel) return;
  mDebugPanel = document.getElementById('maskStepsPanel');
  mTabBox = document.getElementById('maskStepsList');
  mStepText = document.getElementById('maskStepInfo');
  mCommitBtn2 = document.getElementById('maskCommitBtn');
  if (mCommitBtn2) mCommitBtn2.onclick = () => mCommit();
}

function mDebugOpen() {
  mEnsureDebugPanel();
  if (!mDebugPanel) return;
  mDebugPanel.style.display = 'block';
  // Показываем вкладку, где теперь живут этапы построения контура
  const tab = document.querySelector('#leftTabs .left-tab[data-tab="contour"]');
  if (tab && !tab.classList.contains('active')) tab.click();
  mBuildTabs();
  if (mSteps.length) mShowStep(mSteps.length - 1);
}

function mDebugClose() {
  if (!mDebugPanel) return;
  mDebugPanel.style.display = 'none';
}

function mBuildTabs() {
  if (!mTabBox) return;
  mTabBox.innerHTML = '';

  // Закладка «0. Чертёж» — показать исходное изображение без масок
  const origBtn = mMakeTabBtn(0, 'Чертёж', null, -1);
  mTabBox.appendChild(origBtn);

  mSteps.forEach((st, i) => {
    const short = st.name.split('(')[0].trim();
    mTabBox.appendChild(mMakeTabBtn(i + 1, short, st, i));
  });
  mUpdateTabState(mState);
}

function mMakeTabBtn(num, label, st, idx) {
  const btn = document.createElement('button');
  btn.className = 'mask-tab';
  const cvs = document.createElement('canvas');
  cvs.width = 72; cvs.height = 44;
  const txt = document.createElement('div');
  txt.className = 'mask-step-text';
  const title = document.createElement('div');
  title.className = 'mask-step-title';
  title.textContent = num + '. ' + label;
  const desc = document.createElement('div');
  desc.className = 'mask-step-desc';
  desc.textContent = st
    ? (st.goal + (st.note ? ' (' + st.note + ')' : ''))
    : 'Исходный чертёж без масок — для сравнения.';
  txt.appendChild(title); txt.appendChild(desc);
  btn.appendChild(cvs); btn.appendChild(txt);
  btn.title = st ? st.name : 'Исходный чертёж';
  btn.onclick = () => {
    if (idx < 0) mShowOriginal();
    else mShowStep(idx);
  };

  const ctx = cvs.getContext('2d');
  ctx.fillStyle = '#f5f5f5'; ctx.fillRect(0, 0, cvs.width, cvs.height);
  if (st && st.img) {
    const stepUrl = mStepImageUrl(st);
    let thumbDiff = st.diffImg;
    if (st.diff) {
      const rgb = mHexRgb(dbgRemovedColor);
      thumbDiff = m4ArrToUrl(st.diff, vW, vH, rgb[0], rgb[1], rgb[2]);
    }
    const img = new Image();
    img.onload = () => mDrawThumb(img, st.pts, ctx, cvs.width, cvs.height, thumbDiff);
    img.src = stepUrl;
  } else if (st && st.pts && st.pts.length) {
    mDrawThumb(null, st.pts, ctx, cvs.width, cvs.height);
  } else if (!st && img.obj) {
    const im = new Image();
    im.onload = () => mDrawThumb(im, null, ctx, cvs.width, cvs.height);
    im.src = img.url;
  }
  return btn;
}

function mDrawThumb(srcImg, pts, ctx, cw, ch, diffImg) {
  ctx.fillStyle = '#f5f5f5'; ctx.fillRect(0, 0, cw, ch);
  let minX = 0, minY = 0, maxX = cw, maxY = ch;
  if (srcImg) { maxX = srcImg.width; maxY = srcImg.height; }
  else if (pts && pts.length) {
    minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
    for (const p of pts) {
      const x = p.ix != null ? p.ix : p.z;
      const y = p.iy != null ? p.iy : p.r;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const w = maxX - minX, h = maxY - minY;
  const scale = w && h ? Math.min(cw / w, ch / h) * 0.92 : 1;
  const dx = (cw - w * scale) / 2 - minX * scale;
  const dy = (ch - h * scale) / 2 - minY * scale;
  if (srcImg) ctx.drawImage(srcImg, 0, 0, srcImg.width, srcImg.height,
    dx, dy, srcImg.width * scale, srcImg.height * scale);
  if (pts && pts.length >= 2) {
    ctx.strokeStyle = '#ff8800'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = dx + (p.ix != null ? p.ix : p.z) * scale;
      const y = dy + (p.iy != null ? p.iy : p.r) * scale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  if (diffImg && srcImg) {
    const d = new Image();
    d.onload = () => {
      ctx.save(); ctx.globalAlpha = 0.9;
      ctx.drawImage(d, 0, 0, d.width, d.height,
        dx, dy, d.width * scale, d.height * scale);
      ctx.restore();
    };
    d.src = diffImg;
  }
}

function mUpdateTabState(activeIdx) {
  if (!mTabBox) return;
  Array.from(mTabBox.children).forEach((btn, i) => {
    btn.classList.toggle('active', i === activeIdx + 1);
  });
}

function mShowOriginal() {
  mState = -1;
  mUpdateTabState(-1);
  mClearOverlay();
  if (mStepText) mStepText.textContent = 'Исходный чертёж. Колёса с размерами и штриховкой.';
}

function mShowStep(i) {
  mEnsureDebugPanel();
  if (i < 0 || i >= mSteps.length) return;
  mState = i;
  mUpdateTabState(i);
  mDraw();
  const st = mSteps[i];
  let info = 'Шаг ' + (i + 1) + ': ' + st.name;
  if (st.ms != null) info += ' | ' + st.ms + ' мс';
  if (st.goal) info += '\nЗачем: ' + st.goal;
  if (st.note) info += '\n' + st.note;
  if (st.pts && st.pts.length) info += ' | точек: ' + st.pts.length;
  if (mStepText) mStepText.textContent = info;
}

function mRunStopState() {
  mRunning = false;
}

// Исполнение одного шага с замером времени и записью в лог
async function mDoStep(idx, fn) {
  mBarCur(idx);
  mCap.textContent = 'Шаг ' + (idx + 1) + ' из ' + M4_NAMES.length + ': ' + M4_NAMES[idx] + '…';
  await new Promise(r => setTimeout(r, 60));
  const t0 = performance.now();
  const res = await fn();
  const ms = (performance.now() - t0).toFixed(0);
  mBarDone(idx);
  mLogLine('Шаг ' + (idx + 1) + ' — ' + M4_NAMES[idx] + ' (' + ms + ' мс) — ' + res);
  if (mSteps[idx]) mSteps[idx].ms = parseInt(ms, 10);
  mBuildTabs();
  if (mSteps.length) mShowStep(mSteps.length - 1);
  return res;
}

// ===== ПРЕДПРОВЕРКА =====
function m4Precheck() {
  if (!img.obj) return 'Чертёж не загружен. Сначала «Импорт чертежа…» или вставка из буфера.';
  if (!(img.cal && img.cal.ok)) return 'Калибровка не выполнена. Сначала жёлтая кнопка «Калибровка: 2 клика по чертежу».';
  if (!visionReady()) return 'Слой зрения не готов — обновите страницу (Ctrl+F5).';
  return null;
}

// ===== ПАЙПЛАЙН =====
async function mAutoRun() {
  if (mRunning) return;
  if (treeMode) { calStatus.textContent = 'Сначала закройте дерево (Esc).'; return; }
  const pre = m4Precheck();
  if (pre) {
    mModalOpen();
    mLogLine('АВТО-ПОИСК ОСТАНОВЛЕН: ' + pre);
    mCap.textContent = 'Ошибка исходных данных';
    return;
  }
  mRunning = true;
  mModalOpen();
  mSteps = [];
  mDebugOpen();
  if (mCommitBtn2) mCommitBtn2.style.display = 'none';

  let quad = null, quadObj = null, bin = null, binF = null, comp = null,
      filledC = null, opened = null, openedU8 = null;
  let inkU8 = null;
  const keep = [];
  let fatal = null;

  try {
    // Шаг 1. Толщина линий — до всего остального. Мелкий чертёж после
    // масштабирования к эталонной ширине остаётся тонким; без утолщения
    // эрозия допуска съедает штрих, и квадрант-фильтр не находит зеркал.
    await mDoStep(0, async () => {
      const ink = m4PrepareInk();
      mSteps = [{
        name: 'Толщина линий (' + ink.stroke + ' px)',
        img: m4ArrToUrl(ink.ink, vW, vH, 255, 152, 0),
        // Добавленные пиксели показываем зелёным — это не удаление.
        diffImg: ink.added ? m4ArrToUrl(ink.added, vW, vH,
          ...mHexRgb(dbgAddedColor)) : null,
        goal: 'Измерить толщину штриха и, если линия тоньше допуска зеркального фильтра, утолщить её.',
        note: ink.thick
          ? 'штрих ' + ink.stroke + ' px → ' + (ink.stroke + 2 * ink.thick) +
            ' px; зелёным ' + ink.addPx.toLocaleString('ru-RU') + ' px утолщения'
          : 'штрих ' + ink.stroke + ' px — утолщение не нужно'
      }];
      return 'штрих ' + ink.stroke + ' px' + (ink.thick
        ? ', утолщён на ' + ink.thick + ' px до ' + (ink.stroke + 2 * ink.thick) + ' px'
        : ', утолщение не нужно');
    });

    // Шаг 2. Квадрант-фильтр
    await mDoStep(1, async () => {
      const q = m4Quad();
      if (!q) throw new Error('чертёж недоступен для анализа');
      quadObj = q;                     // объект маски — в переменную для пайплайна
      mSteps.push({ name: 'Квадрант-фильтр (' + (rev.sym ? 4 : 2) + ' зеркала)',
        img: m4QuadColorUrl(q), qObj: q,
        diff: q.killed,
        goal: 'Убрать всё, что не зеркалится: размерные линии и надписи не имеют двойников.',
        note: q.cnt.toLocaleString('ru-RU') + ' выживших, ' +
              q.killedCnt.toLocaleString('ru-RU') + ' убито; допуск зеркала ' +
              q.tol + ' px' });
      return (rev.sym ? 4 : 2) + ' зеркала (допуск ' + q.tol + ' px), ' +
        q.cnt.toLocaleString('ru-RU') +
        ' выживших точек (контур + осевые), ' + q.killedCnt.toLocaleString('ru-RU') +
        ' без зеркальных двойников';
    });
    quad = quadObj;                    // в quad попадает маска, а не строка лога
    keep.push(quad);

    // Шаг 3. Бинаризация (включая загрузку OpenCV)
    bin = await mDoStep(2, async () => {
      try { await cvLoad(); }
      catch (e) { throw new Error(e.message + ' — скачайте: curl -L -o lib\\opencv.js https://docs.opencv.org/4.x/opencv.js'); }
      // Работаем по той же карте штрихов, что и квадрант-фильтр, — иначе
      // утолщение шага 1 развалится на границе двух шагов.
      const b = new cv.Mat(vH, vW, cv.CV_8UC1);
      b.data.set(m4Ink);
      keep.push(b);
      mSteps.push({ name: 'Бинаризация (' + M4_THR + (m4Thick ? ' + ' + m4Thick : '') + ')',
        img: m4CvToUrl(b),
        goal: 'Разделить чертёж на чёрные линии и белый фон по порогу серого.',
        note: 'порог ' + M4_THR + ': всё светлее — белое, темнее — чёрное' +
              (m4Thick ? '; штрих утолщён на ' + m4Thick + ' px' : '') });
      return 'тёмные пиксели помечены' + (m4Thick ? ', штрих утолщён на ' + m4Thick + ' px' : '');
    });
    bin = keep[keep.length - 1];

    // Шаг 3.5. Удаление разметки: горизонтальная осевая + текстовые блобы.
    // Морфология и Hough резали тонкий контур, поэтому осевую зачищаем полосой
    // вокруг калибровки, а текст вырезаем по компактным компонентам.
    bin = await mDoStep(3, async () => {
      const anno = new cv.Mat.zeros(bin.rows, bin.cols, cv.CV_8UC1);
      const ad = anno.data;
      const c = img.cal || {};
      const yAxis = Math.round(c.iy1 || bin.rows / 2);
      const xa = Math.round(c.ix1 || 0) + 20;
      const xb = Math.round(c.ix2 || bin.cols) - 20;
      // Удаляем полосу вокруг оси только там, где это штрихпунктир, а не вал.
      // Штрихпунктир: в колонке x тёмный пиксель есть ТОЛЬКО внутри полосы
      // (выше и ниже — белый фон). Вал: тёмный пиксель тянется непрерывно
      // вдоль горизонтали, и над/под полосой тоже есть тёмное (границы вала).
      let axisPx = 0, keptVal = 0;
      const probeUp = Math.max(4, M4_AXIS_BAND + 2);   // насколько выше полосы искать продолжение
      for (let x = xa; x <= xb; x++) {
        // есть ли тёмный пиксель непосредственно ВЫШЕ полосы (значит линия толще
        // полосы — это вал или контур, а не тонкий штрихпунктир)
        let hasAbove = false, hasBelow = false;
        const yTopProbe = yAxis - M4_AXIS_BAND - 1;
        const yBotProbe = yAxis + M4_AXIS_BAND + 1;
        if (yTopProbe >= 0 && bin.data[yTopProbe * bin.cols + x]) hasAbove = true;
        if (yBotProbe < bin.rows && bin.data[yBotProbe * bin.cols + x]) hasBelow = true;
        const isShaft = hasAbove || hasBelow;   // линия толще полосы → вал/контур
        for (let y = yAxis - M4_AXIS_BAND; y <= yAxis + M4_AXIS_BAND; y++) {
          if (y < 0 || y >= bin.rows) continue;
          const i = y * bin.cols + x;
          if (bin.data[i]) {
            if (isShaft) { keptVal++; continue; }   // не удаляем вал
            axisPx++;
            ad[i] = 255;
          } else if (!isShaft) {
            ad[i] = 255;   // пустоту в полосе штрихпунктира всё равно помечаем
          }
        }
      }
      const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
      const n = cv.connectedComponentsWithStats(bin, labels, stats, cents, 8, cv.CV_32S);
      // Главная компонента = силуэт детали. Компактный «текстовый» блоб,
      // лежащий ВНУТРИ её габарита, — часть детали (гребень колеса), не надпись.
      let main = -1, mainArea = 0;
      for (let i = 1; i < n; i++) {
        const a = stats.intAt(i, cv.CC_STAT_AREA);
        if (a > mainArea) { mainArea = a; main = i; }
      }
      const ml = main > 0 ? stats.intAt(main, cv.CC_STAT_LEFT) : 0;
      const mt = main > 0 ? stats.intAt(main, cv.CC_STAT_TOP) : 0;
      const mw = main > 0 ? stats.intAt(main, cv.CC_STAT_WIDTH) : bin.cols;
      const mh = main > 0 ? stats.intAt(main, cv.CC_STAT_HEIGHT) : bin.rows;
      const isText = new Uint8Array(n);
      let textCount = 0;
      for (let i = 1; i < n; i++) {
        const area = stats.intAt(i, cv.CC_STAT_AREA);
        const w = stats.intAt(i, cv.CC_STAT_WIDTH);
        const h = stats.intAt(i, cv.CC_STAT_HEIGHT);
        const x = stats.intAt(i, cv.CC_STAT_LEFT);
        const y = stats.intAt(i, cv.CC_STAT_TOP);
        const cx = x + w / 2, cy = y + h / 2;
        const insideBody = cx >= ml - 20 && cx <= ml + mw + 20 &&
                           cy >= mt - 20 && cy <= mt + mh + 20;
        if (insideBody) continue;
        const sc = m4Scale();
        if (area >= 2 && area <= 600 * sc * sc && w <= 60 * sc && h <= 60 * sc &&
            Math.max(w, h) / Math.min(w, h) < 3) {
          isText[i] = 1; textCount++;
        }
      }
      const ld = labels.data32S;
      let textPx = 0;
      for (let i = 0; i < ld.length; i++) {
        if (isText[ld[i]]) { ad[i] = 255; textPx++; }
      }
      const annoArr = Uint8Array.from(ad);
      const inv = new cv.Mat(); cv.bitwise_not(anno, inv);
      const clean = new cv.Mat(); cv.bitwise_and(bin, inv, clean);
      anno.delete(); inv.delete(); labels.delete(); stats.delete(); cents.delete();
      keep.push(clean);
      mSteps.push({ name: 'Удаление разметки', img: m4CvToUrl(clean),
        diff: annoArr,
        goal: 'Убрать штрихпунктирную ось и надписи, не трогая контур.',
        note: 'ось ' + axisPx + ' px, текст ' + textCount + ' блобов / ' +
              textPx.toLocaleString('ru-RU') + ' px' });
      return 'осевая ' + axisPx + ' px, сохранён вал ' + keptVal + ' px, текст ' + textCount + ' блобов';
    });
    bin = keep[keep.length - 1];

    // Шаг 4. Совмещение
    binF = await mDoStep(4, async () => {
      const bf = new cv.Mat(); bin.copyTo(bf);
      const diff = new Uint8Array(vW * vH);
      let cut = 0;
      for (let i = 0; i < bf.data.length; i++) {
        if (!quad.mask[i]) {
          if (bin.data[i]) { diff[i] = 255; cut++; }
          bf.data[i] = 0;
        }
      }
      keep.push(bf);
      mSteps.push({ name: 'Бинаризация × квадрант-фильтр', img: m4CvToUrl(bf),
        diff: diff,
        diffImg: m4ArrToUrl(diff, vW, vH, 220, 50, 50),
        goal: 'Соединить два результата: убрать тёмные пиксели, у которых нет зеркальных двойников.',
        note: 'розовым — ' + cut.toLocaleString('ru-RU') + ' px без зеркал' });
      return 'остались только зеркально-устойчивые тёмные пиксели; красным ' +
        cut.toLocaleString('ru-RU') + ' отрезанных';
    });
    binF = keep[keep.length - 1];
    inkU8 = Uint8Array.from(binF.data);

    // Шаг 5. Крупнейшая компонента
    comp = await mDoStep(5, async () => {
      const dilPx = m4Dil();
      const kd = cv.getStructuringElement(cv.MORPH_ELLIPSE, { width: dilPx, height: dilPx });
      const dil = new cv.Mat(); cv.dilate(binF, dil, kd);
      const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
      const n = cv.connectedComponentsWithStats(dil, labels, stats, cents, 8, cv.CV_32S);
      // При зеркальной симметрии профиль строится по ЛЕВОЙ половине: правая —
      // её отражение. Поэтому и тело выбираем по весу в рабочей половине,
      // иначе «крупнейшей» окажется правое колесо и профиль выйдет пустым.
      const cal5 = img.cal || {};
      const xMid = rev.sym ? (cal5.ix1 + cal5.ix2) / 2 : Infinity;
      let leftCnt = null;
      if (rev.sym) {
        leftCnt = new Int32Array(n);
        const ld = labels.data32S;
        for (let i = 0; i < ld.length; i++) {
          const l = ld[i];
          if (l > 0 && (i % vW) <= xMid) leftCnt[l]++;
        }
      }
      let best = -1, bestA = -1;
      for (let i = 1; i < n; i++) {
        const a = stats.intAt(i, cv.CC_STAT_AREA);
        const score = leftCnt ? leftCnt[i] : a;
        if (score > bestA) { bestA = score; best = i; }
      }
      const bestArea = best >= 0 ? stats.intAt(best, cv.CC_STAT_AREA) : 0;
      const c0 = new cv.Mat.zeros(bin.rows, bin.cols, cv.CV_8UC1);
      if (best >= 0)
        for (let i = 0; i < labels.data32S.length; i++)
          if (labels.data32S[i] === best) c0.data[i] = 255;
      const labelsArr = Int32Array.from(labels.data32S);
      const colorUrl = m4ComponentsColorUrl(labelsArr, bin.cols, bin.rows, best);
      let smallCnt = 0;
      for (let i = 1; i < n; i++) {
        if (i !== best && stats.intAt(i, cv.CC_STAT_AREA) > 4) smallCnt++;
      }
      [kd, dil, labels, stats, cents].forEach(m => m.delete());
      const smallArr = new Uint8Array(binF.data.length);
      for (let i = 0; i < binF.data.length; i++)
        if (binF.data[i] && labelsArr[i] !== best) smallArr[i] = 255;
      keep.push(c0);
      mSteps.push({ name: 'Крупнейшая компонента (' + bestArea + ' px)', img: colorUrl,
        labels: labelsArr, w: bin.cols, h: bin.rows, best: best,
        diff: smallArr,
        goal: 'Выбрать силуэт детали и отбросить весь мелкий мусор вокруг него.',
        note: 'зелёным — тело, розовым — ' + smallCnt + ' мелких компонент' });
      return 'тело детали: ' + bestArea.toLocaleString('ru-RU') + ' px, отрезано мелких: ' + smallCnt;
    });
    comp = keep[keep.length - 1];

    // Шаг 6. Заливка дыр
    filledC = await mDoStep(6, async () => {
      const conts = new cv.MatVector();
      const hier = new cv.Mat();
      cv.findContours(comp, conts, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let fc = new cv.Mat.zeros(bin.rows, bin.cols, cv.CV_8UC1);
      let bi = 0, ba = 0;
      for (let i = 0; i < conts.size(); i++) {
        const a = cv.contourArea(conts.get(i));
        if (a > ba) { ba = a; bi = i; }
      }
      if (conts.size() > 0) cv.drawContours(fc, conts, bi, new cv.Scalar(255), -1);
      conts.delete(); hier.delete();

      // дыры = залитая площадь минус исходная компонента
      const holes = new Uint8Array(vW * vH);
      let holePx = 0;
      for (let i = 0; i < fc.data.length; i++) {
        if (fc.data[i] && !comp.data[i]) { holes[i] = 255; holePx++; }
      }
      let holeCount = 0;
      if (holePx > 0) {
        const hm = new cv.Mat(comp.rows, comp.cols, cv.CV_8UC1);
        hm.data.set(holes);
        const hl = new cv.Mat(), hs = new cv.Mat(), hc = new cv.Mat();
        const hn = cv.connectedComponentsWithStats(hm, hl, hs, hc, 8, cv.CV_32S);
        for (let i = 1; i < hn; i++) {
          if (hs.intAt(i, cv.CC_STAT_AREA) > 4) holeCount++;
        }
        [hm, hl, hs, hc].forEach(m => m.delete());
      }

      keep.push(fc);
      mSteps.push({ name: 'Заливка дыр', img: m4CvToUrl(fc),
        diff: holes,
        diffImg: m4ArrToUrl(holes, vW, vH, 220, 50, 50),
        goal: 'Закрыть внутренние пустоты силуэта, чтобы получить сплошную деталь.',
        note: 'розовым — ' + holeCount + ' дыр, ' +
          holePx.toLocaleString('ru-RU') + ' px' });
      return 'силуэт сплошной, площадь ' + ba.toLocaleString('ru-RU') +
        ' px; залито дыр: ' + holeCount + ' (' + holePx.toLocaleString('ru-RU') + ' px)';
    });
    filledC = keep[keep.length - 1];

    // Шаг 7. Открытие
    opened = await mDoStep(7, async () => {
      const openPx = m4Open();
      const ko = cv.getStructuringElement(cv.MORPH_ELLIPSE, { width: openPx, height: openPx });
      const op = new cv.Mat(); cv.morphologyEx(filledC, op, cv.MORPH_OPEN, ko);
      ko.delete();
      const diff = new Uint8Array(vW * vH);
      let cut = 0;
      for (let i = 0; i < op.data.length; i++) {
        if (filledC.data[i] && !op.data[i]) { diff[i] = 255; cut++; }
      }
      keep.push(op);
      mSteps.push({ name: 'Открытие (' + openPx + ' px)', img: m4CvToUrl(op),
        diff: diff,
        diffImg: m4ArrToUrl(diff, vW, vH, 220, 50, 50),
        goal: 'Срезать тонкие перемычки-перебежчики, не изменив основную форму детали.',
        note: 'розовым — ' + cut.toLocaleString('ru-RU') + ' px, срезанных открытием' });
      return 'тонкие линии-перебежчики срезаны: ' + cut.toLocaleString('ru-RU') + ' px';
    });
    opened = keep[keep.length - 1];
    openedU8 = opened.data;

    // Шаг 8. Профиль — обход границы тела (честно для горизонтали, вертикали, угла).
    await mDoStep(8, async () => {
      const c = img.cal;
      const D = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
      const k = c.len / D;
      const ux = (c.ix2 - c.ix1) / D, uy = (c.iy2 - c.iy1) / D;
      const xA = Math.round(c.ix1);
      const xB = Math.round(rev.sym ? (c.ix1 + c.ix2) / 2 : c.ix2);
      const yAxis = Math.round(c.iy1);
      const yTop = Math.max(0, Math.round(c.iy1 - rev.R / k) - 5);

      // Оценка толщины линии контура (медиана прогона штриха) — только как
      // скаляр для отступа к середине линии. Медиана устойчива к вертикалям.
      const lens = [];
      for (let x = xA; x <= xB; x++) {
        let yt = -1;
        for (let y = yTop; y <= yAxis; y++) { if (inkU8[y * vW + x]) { yt = y; break; } }
        if (yt < 0) continue;
        let lo = yt; while (lo - 1 >= 0 && inkU8[(lo-1)*vW + x]) lo--;
        let hi = yt; while (hi + 1 < yAxis && inkU8[(hi+1)*vW + x]) hi++;
        lens.push(hi - lo + 1);
      }
      let STROKE = 3;
      if (lens.length) { lens.sort((a,b)=>a-b); STROKE = lens[lens.length >> 1]; }
      // Эрозия тела возвращает штрих к середине линии: 1 px — обычный отступ,
      // плюс столько, на сколько штрих утолщили на старте. Ограничение снизу —
      // чтобы на совсем тонком штрихе тело не исчезло совсем.
      const erodePx = Math.max(0, Math.min(1 + m4Thick, Math.floor((STROKE - 2) / 2)));

      // Эрозия тела на половину толщины линии: граница эродированного тела =
      // середина линии контура (ГОСТ: деталь = середина линии).
      const ke = cv.getStructuringElement(cv.MORPH_ELLIPSE,
        { width: 2*erodePx+1, height: 2*erodePx+1 });
      const midBody = new cv.Mat();
      cv.erode(opened, midBody, ke);
      ke.delete();
      keep.push(midBody);

      // Внешний контур эродированного тела — замкнутая кривая, честная для всех
      // ориентаций кромок. Берём ВСЕ точки границы (CHAIN_APPROX_NONE).
      const conts = new cv.MatVector();
      const hier = new cv.Mat();
      cv.findContours(midBody, conts, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      let bi = 0, ba = 0;
      for (let i = 0; i < conts.size(); i++) {
        const a = cv.contourArea(conts.get(i));
        if (a > ba) { ba = a; bi = i; }
      }
      const rawPts = [];
      if (conts.size() > 0) {
        const cnt = conts.get(bi);
        const cd = cnt.data32S;
        for (let i = 0; i < cnt.total(); i++) {
          const x = cd[i*2], y = cd[i*2+1];
          if (y <= yAxis && x >= xA && x <= xB) rawPts.push([x, y]);
        }
      }
      conts.delete(); hier.delete();
      mDbgInput = {
        cal:  { ix1:c.ix1, iy1:c.iy1, ix2:c.ix2, iy2:c.iy2, len:c.len, k:k, ux:ux, uy:uy },
        geom: { xA, xB, yAxis, yTop, R:rev.R, sym:rev.sym, STROKE, erodePx,
                strokeIn: m4Stroke, thick: m4Thick },
        boundary: rawPts.slice()   // ПОРЯДОК ОБХОДА КОНТУРА, без сортировки
      };

      if (rawPts.length < 5) throw new Error('граница тела почти пуста');
      // Фильтр (y <= ось, x в интервале) разрывает замкнутую цепочку на две
      // дуги: левую и правую половины профиля. Находим шов — максимальный
      // скачок между соседними точками — и склеиваем дуги заново.
      let seam = 0, seamGap = -1;
      for (let i = 0; i < rawPts.length - 1; i++) {
        const dx = rawPts[i + 1][0] - rawPts[i][0];
        const dy = rawPts[i + 1][1] - rawPts[i][1];
        const gap = dx * dx + dy * dy;
        if (gap > seamGap) { seamGap = gap; seam = i; }
      }
      const ordered0 = rawPts.slice(seam + 1).concat(rawPts.slice(0, seam + 1));
      const ordered = (ordered0.length > 1 && ordered0[0][0] > ordered0[ordered0.length - 1][0])
        ? ordered0.slice().reverse() : ordered0;
      const cal = { ix1: c.ix1, iy1: c.iy1, k: k, ux: ux, uy: uy };
      const head = ordered.slice(0,6).map(([x,y])=>{const q=mPxToZR({x,y},cal);return `(${x},${y}) z=${q.z.toFixed(3)} r=${q.r.toFixed(3)}`;}).join('  ');
      const tail = ordered.slice(-6).map(([x,y])=>{const q=mPxToZR({x,y},cal);return `(${x},${y}) z=${q.z.toFixed(3)} r=${q.r.toFixed(3)}`;}).join('  ');
      mLogLine('CHAIN head: '+head);
      mLogLine('CHAIN tail: '+tail);
      let maxXg = -1; for (let i=0;i<opened.data.length;i++) if (opened.data[i]) { const xx=i%vW; if (xx>maxXg) maxXg=xx; }
      mLogLine('BODY rightmost x = '+maxXg+' (ix2='+Math.round(c.ix2)+', xB='+xB+')');

      // 1. Срезка мелких гребней-артефактов ДО разбиения на сегменты.
      const cut = mCutRidges(ordered.map(([x, y]) => ({ x: x, y: y })), cal);

      // 2. Жадная подгонка ломаной кубическими Безье (ядро из cubicfit.js).
      if (typeof CubicFit === 'undefined' || !CubicFit)
        throw new Error('CubicFit не загружен — проверьте подключение lib/cubicfit.js');
      // Параметры вызова приведены к настройкам демо fitCubicBezier.html:
      // допуск = σ (минимум 0.5 px), чистка выбросов включена, стыковка
      // касательных выключена, проверка петель при разбиении выключена.
      // Демо подаёт цепочку в порядке findContours — от правого торца к левому.
      // Разворачиваем к тому же порядку; при записи в контур развернём назад.
      const demoChain = cut.pts.slice().reverse();
      const fit = CubicFit.fitCubicPolyline(demoChain, {
        tolFloor: 0.5,
        joinTangents: false,
        clean: true,
        chordThreshold: 1.5,
        absLimitFactor: 2,
        guard: false,
        onStep: info => mLogLine('БЕЗЬЕ шаг ' + info.stepNo +
          ': сегмент [' + info.worstI0 + '..' + info.worstI1 + '] RMS ' + info.worstRms +
          ', разрыв #' + info.splitAt + ', кандидатов ' + info.nCandidates +
          ', MSE ' + info.before.toFixed(3) + ' → ' + info.after.toFixed(3) +
          ', СКО ' + info.sigmaRms.toFixed(3) + 'σ')
      });
      if (!fit || !fit.segs.length) throw new Error('подгонка Безье не дала сегментов');
      const seed = fit.steps[0];
      mLogLine('БЕЗЬЕ старт: точек ' + cut.pts.length + ', σ=' + fit.stats.sigma.toFixed(3) +
        ' px, допуск ' + fit.stats.tol.toFixed(3) + ' px, выбросов убрано ' +
        fit.stats.removed + ', посев границ ' + seed.seed +
        ', касательные t1=(' + seed.t1.x.toFixed(3) + ';' + seed.t1.y.toFixed(3) +
        ') t2=(' + seed.t2.x.toFixed(3) + ';' + seed.t2.y.toFixed(3) + ')' +
        ', C1=(' + seed.c1.x + ';' + seed.c1.y + ') C2=(' + seed.c2.x + ';' + seed.c2.y + ')');

      // Разворачиваем сегменты в порядок роста z и меняем концы/направляющие
      // местами: тот же контур, но от левого торца к правому.
      const orderedSegs = fit.segs.slice().reverse().map(s => ({
        p0: s.p1, p1: s.p0, c1: s.c2, c2: s.c1,
        chordMode: s.chordMode, rms: s.rms, sse: s.sse,
        i0: s.i0, i1: s.i1
      }));
      // Концы сегментов — общие точки контура: их число = число сегментов + 1.
      const pts = [mPxToZR(orderedSegs[0].p0, cal)];
      for (const s of orderedSegs) pts.push(mPxToZR(s.p1, cal));

      // Верхняя граница по колонкам (для проверки вылетов оптимизатором).
      mMaskEdgeR = new Float32Array(vW).fill(-1);
      for (const [x, y] of rawPts) {
        const dx = x - c.ix1, dy = y - c.iy1;
        const r = (dx * uy - dy * ux) * k;
        if (mMaskEdgeR[x] < r) mMaskEdgeR[x] = r;
      }
      const gF = pts[0], gL = pts[pts.length - 1];
      mLogLine('GREEN first z=' + gF.z.toFixed(4) + ' r=' + gF.r.toFixed(4) +
        ' | last z=' + gL.z.toFixed(4) + ' r=' + gL.r.toFixed(4));

      // Цепочка, которую реально получил подгонщик (после склейки шва, срезки
      // гребней и разворота). Нужна для экспорта CSV и сохраняется в сессию:
      // после перезагрузки mSteps уже пуст, а сравнить с демо надо именно её.
      mDbgInput.fitChain = fit.pts.map(p => [p.x, p.y]);

      mSteps.push({ name: 'Профиль: ' + rawPts.length + ' точек ‒ срезка ' + cut.cut +
                         ' → Безье ' + fit.segs.length + ' сегментов',
                    img: m4CvToUrl(midBody), pts: pts, rawPts: rawPts, fit: fit,
                    fitFwd: orderedSegs, fitReversed: true,
                    goal: 'Снять кромку обходом границы тела и аппроксимировать её кубическими Безье.',
                    note: 'розовым — все колонки, зелёным — ' + pts.length +
                          ' опорных точек; σ=' + fit.stats.sigma.toFixed(2) + ' px, допуск ' +
                          fit.stats.tol.toFixed(2) + ' px; выбросов ' + fit.stats.removed +
                          ', посев ' + seed.seed + ', стыковка ' + (fit.stats.joinTangents ? 'вкл' : 'выкл') +
                          ', петли ' + (fit.stats.guardUsed ? 'защита' : 'без защиты') +
                          '; сегментов ' + fit.segs.length + ' (хорд ' + fit.stats.nChords +
                          '), СКО ' + fit.stats.sigmaRms.toFixed(3) + 'σ, MSE ' +
                          fit.stats.mse.toFixed(3) + ', шагов ' + fit.stats.steps +
                          '; срезка гребней ' + cut.cut + ' точек (порог ' + cut.amp + ' px)' });
      mMaskU8 = new Uint8Array(opened.data);
      mMaskW = vW; mMaskH = vH;
      mMaskCal = cal;
      return rawPts.length + ' точек → ' + pts.length + ' точек / ' +
             fit.segs.length + ' сегментов Безье (СКО ' + fit.stats.sigmaRms.toFixed(3) + 'σ)';
    });

    // Готово: итог и решение пользователя
    mDone = true;
    if (mBtnDebug) mBtnDebug.style.display = 'block';
    if (mCommitBtn2) mCommitBtn2.style.display = 'inline-block';
    mCap.textContent = 'Авто-поиск завершён — требуется ваше решение';
    mLogLine('───');
    mLogLine('АВТО-ПОИСК ЗАВЕРШЁН. Профиль построен: ' +
      mSteps[mSteps.length - 1].pts.length + ' точек (синяя линия на чертеже).');
    mLogLine('ДАЛЕЕ — ВАШ ВЫБОР:');
    mLogLine('• «Записать профиль в контур» (или Enter) — точки заменят текущий контур, 3D пересоберётся;');
    mLogLine('• «Отмена» (или Esc) — чертёж и контур останутся как были.');
    mBtnOk.style.display = 'inline-block';
    // Автосохранение дампа шага 7
    saveDump('1.html', getDumpHTML('step7'));
    mDumpContourInput();

    mState = mSteps.length - 1;
    mRafStart(); mDraw();
  } catch (err) {
    fatal = err.message || String(err);
    mCap.textContent = 'Ошибка на шаге ' + (mBarCells.findIndex(c =>
      c.style.background.indexOf('255, 179') >= 0) + 1);
    mLogLine('ОШИБКА: ' + fatal);
    if (fatal.indexOf('opencv') >= 0 || fatal.indexOf('curl') >= 0)
      mLogLine('Подсказка: в консоли Windows, в папке проекта:\ncurl -L -o lib\\opencv.js https://docs.opencv.org/4.x/opencv.js');
    keep.forEach(m => { try { m.delete(); } catch (e) {} });
    mRunStopState();
    return;
  }
  keep.forEach(m => { try { m.delete(); } catch (e) {} });
  mRunStopState();
}

// Срезка мелких «гребней»-артефактов ДО разбиения на сегменты.
// Узкий выброс (амплитуда <= порог и размах <= порог) заменяется точкой на
// прямой между соседями. Настоящий гребень колеса имеет гораздо больший размах
// и не трогается. Пороги масштабируются вместе с чертежом.
const M4_RIDGE_PX = 10;   // амплитуда, px на эталонной ширине
const M4_RIDGE_SPAN = 40; // размах вдоль цепочки, px на эталонной ширине
function mCutRidges(chain, cal) {
  const amp = Math.max(6, Math.round(M4_RIDGE_PX * m4Scale()));
  const span = Math.max(20, Math.round(M4_RIDGE_SPAN * m4Scale()));
  let out = chain.map(p => ({ x: p.x, y: p.y }));
  let cut = 0;
  const h = 3;
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const next = out.slice();
    for (let k = h; k < out.length - h; k++) {
      const a = out[k - h], d = out[k + h], b = out[k];
      const width = Math.hypot(d.x - a.x, d.y - a.y);
      if (width > span || width < 1e-9) continue; // широкий выступ — не артефакт
      const dx = d.x - a.x, dy = d.y - a.y, l2 = dx * dx + dy * dy;
      const t = Math.max(0, Math.min(1, ((b.x - a.x) * dx + (b.y - a.y) * dy) / l2));
      const dev = Math.hypot(b.x - (a.x + t * dx), b.y - (a.y + t * dy));
      if (dev > amp && dev <= 4 * amp) {
        // Срезаем гребень по прямой между опорными точками окна.
        for (let j = k - 1; j <= k + 1; j++) {
          const p = out[j];
          if (!p) continue;
          const tj = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
          next[j] = { x: a.x + tj * dx, y: a.y + tj * dy };
        }
        cut++; changed = true;
      }
    }
    out = next;
    if (!changed) break;
  }
  return { pts: out, cut: cut, amp: amp, span: span };
}

// Перевод пиксельной точки в метрику детали (обратный mZRtoPx).
function mPxToZR(q, cal) {
  const c = cal || mMaskCal;
  if (!c) return { z: 0, r: 0 };
  const dx = q.x - c.ix1, dy = q.y - c.iy1;
  return {
    ix: q.x, iy: q.y,
    z: clamp((dx * c.ux + dy * c.uy) * c.k, 0, zLimit()),
    r: clamp((dx * c.uy - dy * c.ux) * c.k, 0, rev.R)
  };
}

// ===== ОВЕРЛЕЙ НА ХОЛСТЕ =====
function mEnsureOverlay() {
  if (mOverlay) return mOverlay;
  mOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  mOverlay.id = 'mask-overlay';
  mOverlay.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; ' +
    'pointer-events:none; z-index:15; display:block;';
  document.getElementById('canvasWrap').appendChild(mOverlay);
  return mOverlay;
}

function mSyncLoop() {
  if (mState < 0) { mRafOn = false; if (mOverlay) mOverlay.innerHTML = ''; return; }
  if (M && mOverlay) {
    mOverlay.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
    mOverlay.setAttribute('preserveAspectRatio', 'none');
    const g = mOverlay.querySelector('#mask-world');
    if (g) g.setAttribute('transform', worldTransform());
  }
  requestAnimationFrame(mSyncLoop);
}

function mWorldGroup(parent) {
  const g = el('g', { id: 'mask-world', transform: worldTransform() });
  parent.appendChild(g);
  return g;
}

function mRafStart() { if (!mRafOn) { mRafOn = true; requestAnimationFrame(mSyncLoop); } }

// Картинка шага пересобирается из исходных данных при смене цветов,
// поэтому шаги 1 и 4 тоже реагируют на настройки, а не только шаг 7.
function mStepImageUrl(st) {
  if (!st) return null;
  if (st.qObj) return m4QuadColorUrl(st.qObj);
  if (st.labels) return m4ComponentsColorUrl(st.labels, st.w, st.h, st.best);
  return st.img;
}

function refreshMaskDraw() {
  if (mState >= 0) mDraw();
  mBuildTabs();
}

function mDraw() {
  if (mState < 0 || !mSteps.length) return;
  mRafStart();
  const ov = mEnsureOverlay();
  const map = imgMap();
  if (!map) return;
  ov.innerHTML = '';
  const g = mWorldGroup(ov);
  const st = mSteps[mState];
  const a = imgPxToSvg(map, 0, 0), b = imgPxToSvg(map, vW, vH);
  const rem = mHexRgb(dbgRemovedColor), add = mHexRgb(dbgAddedColor);
  const remCss = 'rgb(' + rem.join(',') + ')', addCss = 'rgb(' + add.join(',') + ')';
  const ptR = dbgPointWidth / M.k;

  // 1) Самый нижний слой над чертежом — всё, что удаляется (мигалка на JS)
  let diffUrl = st.diffImg;
  if (st.diff)
    diffUrl = mThickenUrl(st.diff, vW, vH, dbgRemovedColor, dbgPointWidth);
  if (diffUrl) {
    const diffImg = el('image', { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y,
      href: diffUrl, 'xlink:href': diffUrl, 'image-rendering': 'pixelated',
      opacity: 0.9 });
    g.appendChild(diffImg);
    mStopBlink();
    let hi = false, ticks = 0;
    mBlinkTimer = setInterval(() => {
      hi = !hi; ticks++;
      diffImg.setAttribute('opacity', hi ? 0.9 : 0.15);
      if (ticks >= 10) { mStopBlink(); diffImg.setAttribute('opacity', 0.9); }
    }, 300);
  }

  // 2) Результат шага (пересобирается под текущие цвета)
  const stepImg = mStepImageUrl(st);
  if (stepImg)
    g.appendChild(el('image', { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y,
      href: stepImg, 'xlink:href': stepImg, 'image-rendering': 'pixelated',
      opacity: 0.75 }));

  // 3) Сырые колонки (кандидаты, которые будут отброшены)
  if (st.rawPts && st.rawPts.length) {
    st.rawPts.forEach((p) => {
      const q = imgPxToSvg(map, p[0], p[1]);
      g.appendChild(el('circle', { cx: q.x, cy: q.y, r: ptR * 0.6,
        fill: remCss, opacity: 0.8 }));
    });
  }

  // 4) Верхний слой — точки, которые остаются/добавляются
  if (st.pts && st.pts.length) {
    if (showStepPolyline) {
      const s = st.pts.map(p => {
        const q = imgPxToSvg(map, p.ix, p.iy);
        return q.x.toFixed(1) + ',' + q.y.toFixed(1);
      }).join(' ');
      g.appendChild(el('polyline', { points: s, fill: 'none', stroke: addCss,
        'stroke-width': 2 / M.k, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        opacity: 0.85 }));
    }
    st.pts.forEach(p => {
      const q = imgPxToSvg(map, p.ix, p.iy);
      g.appendChild(el('circle', { cx: q.x, cy: q.y, r: ptR, fill: addCss }));
    });
  }
  if (typeof hudBase === 'function')
    visionHud('МАСКА: ' + st.name + (st.note ? ' — ' + st.note : ''));
}

function mClearOverlay() {
  mStopBlink();
  mState = -1;
  if (mOverlay) mOverlay.innerHTML = '';
  if (typeof hudBase === 'function') visionHud(hudBase());
}

function mCommit() {
  if (!mDone || mRunning) return;
  const st = mSteps[mSteps.length - 1];
  if (!st || !st.pts || !st.pts.length) return;
  rev.pts = st.pts.map(p => ({ z: p.z, r: p.r, id: ++uid }));
  rev.ctrl = {};      // новые точки — старые направляющие больше недействительны
  rev.flags = {};     // явные флажки от прежнего контура
  rev.flagsAuto = {}; // и авто-флажки от прежнего контура

  // Концы сегментов подгонщика — это те же самые rev.pts (общие для соседних
  // сегментов). Направляющие храним в нормализованном виде, чтобы segInfo()
  // отразила их в зеркальные квадранты.
  let log;
  if (st.fit && st.fit.segs.length) {
    const ordered = st.fitFwd || st.fit.segs;
    ordered.forEach((s, i) => {
      const key = 'u' + rev.pts[i].id;
      if (s.chordMode === true) {
        rev.flagsAuto[key] = false;
      } else {
        rev.flagsAuto[key] = true;
        const c1 = mPxToZR(s.c1), c2 = mPxToZR(s.c2);
        rev.ctrl[key] = {
          c1off: { dz: c1.z - rev.pts[i].z, dr: c1.r - rev.pts[i].r },
          c2off: { dz: c2.z - rev.pts[i + 1].z, dr: c2.r - rev.pts[i + 1].r }
        };
      }
    });
    const f = st.fit.stats;
    log = 'ПРОФИЛЬ ЗАПИСАН: ' + rev.pts.length + ' точек, ' + f.nSegs +
      ' сегментов Безье (хорд ' + f.nChords + '), СКО ' + f.sigmaRms.toFixed(3) +
      'σ, σ=' + f.sigma.toFixed(2) + ' px, допуск ' + f.tol.toFixed(2) + ' px';
  } else {
    log = 'ПРОФИЛЬ ЗАПИСАН: ' + rev.pts.length + ' точек (без подгонки Безье)';
  }
  mModalClose();
  mClearOverlay();
  mRunStopState();
  if (mCommitBtn2) mCommitBtn2.style.display = 'none';
  calStatus.textContent = log + '. Правьте мышью и в списке.';
  resetWorldView();
  renderPts(); rebuild3D(); renderSVG();
  // Автосохранение дампа после commit
  saveDump('2.html', getDumpHTML('commit'));
  // И сессии: иначе после перезагрузки восстанавливался ПРЕЖНИЙ контур,
  // и казалось, что новый профиль «не тот» / потерялся.
  sessionSave();
}

function mCancel() {
  mRunStopState();
  mModalClose();
  mClearOverlay();
  mDebugClose();
  if (mCommitBtn2) mCommitBtn2.style.display = 'none';
  calStatus.textContent = 'Авто-поиск отменён, точки контура не тронуты.';
}

// ===== ПРОВЕРКА ВЫЛЕТОВ КРИВОЙ ЗА КОНТУР (сэмплирование) =====

// z,r (м) -> пиксельные координаты чертежа
function mZRtoPx(z, r) {
  const c = mMaskCal, k = c.k;
  const dx = (z * c.ux + r * c.uy) / k;
  const dy = (z * c.uy - r * c.ux) / k;
  return { x: Math.round(c.ix1 + dx), y: Math.round(c.iy1 + dy) };
}

// Радиус верхней кромки силуэта в колонке x (м) или null
function mEdgeRAt(x) {
  if (!mMaskEdgeR || x < 0 || x >= mMaskW) return null;
  const e = mMaskEdgeR[x];
  return e < 0 ? null : e;
}

// ===== ЭКСПОРТ ГРАНИЦЫ ДЛЯ ДЕМО fitCubicBezier.html =====
// Формат демо: CSV без заголовка, X и Y разделены табуляцией.
function mBoundaryNote(text) {
  const el = document.getElementById('boundaryStatus');
  if (el) el.textContent = text;
}

function mBoundaryCSV() {
  const sel = document.getElementById('m-boundary-source');
  const which = sel ? sel.value : 'raw';
  let pts = [];
  if (which === 'fit') {
    const st = mSteps[mSteps.length - 1];
    if (st && st.fit && st.fit.pts) pts = st.fit.pts;
    else if (mDbgInput && mDbgInput.fitChain) pts = mDbgInput.fitChain;
    else pts = [];
  } else {
    pts = (mDbgInput && mDbgInput.boundary) ? mDbgInput.boundary : [];
  }
  const text = pts.map(p => {
    const x = Array.isArray(p) ? p[0] : p.x;
    const y = Array.isArray(p) ? p[1] : p.y;
    return Math.round(x) + '\t' + Math.round(y);
  }).join('\n');
  const hint = document.getElementById('m-boundary-hint');
  if (hint) hint.textContent = 'Источник: ' + (which === 'fit'
      ? 'цепочка после склейки шва и срезки гребней — именно её получает подгонщик'
      : 'сырая граница findContours (порядок обхода; подгонщику она не передаётся)') +
    ' — ' + pts.length + ' точек. Вставляйте в демо как есть, без добавления точек; разделитель — табуляция.';
  const ta = document.getElementById('m-boundary-text');
  if (ta) ta.value = text;
  return { text: text, n: pts.length };
}

function mBoundaryExportOpen() {
  const rawN = (mDbgInput && mDbgInput.boundary) ? mDbgInput.boundary.length : 0;
  const fitN = (mDbgInput && mDbgInput.fitChain) ? mDbgInput.fitChain.length : 0;
  const has = !!(rawN || fitN);
  if (!has) {
    const msg = 'Граница недоступна — сначала «Авто-поиск детали на чертеже».';
    mBoundaryNote(msg);
    calStatus.textContent = msg;
  } else {
    mBoundaryNote('Граница загружена: ' + (fitN || rawN) + ' точек.');
  }
  const old = document.getElementById('m-boundary-modal');
  if (old) old.remove();

  const wrap = document.createElement('div');
  wrap.id = 'm-boundary-modal';
  wrap.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.55);' +
    'z-index:420; display:flex; justify-content:center; align-items:center;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#fff; border-radius:10px; padding:18px 22px; width:640px;' +
    'max-width:92vw; box-shadow:0 8px 30px rgba(0,0,0,0.4); font:13px/1.5 sans-serif;';

  const title = document.createElement('div');
  title.textContent = 'Граница контура для проверки в fitCubicBezier.html';
  title.style.cssText = 'font-weight:bold; font-size:15px; margin-bottom:6px;';

  const row = document.createElement('div');
  row.style.cssText = 'display:flex; align-items:center; gap:10px; margin-bottom:8px;';
  const lab = document.createElement('label');
  lab.textContent = 'Источник:';
  const sel = document.createElement('select');
  sel.id = 'm-boundary-source';
  // Первым и по умолчанию — именно та цепочка, которую получает подгонщик.
  // «Исходная граница» идёт в порядке findContours и подгонщику не передаётся:
  // сравнивать с демо нужно по «Цепочке для подгонщика».
  [['fit', 'Цепочка для подгонщика'], ['raw', 'Исходная граница findContours']].forEach(([v, t]) => {
    const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o);
  });
  sel.value = 'fit';
  sel.onchange = () => mBoundaryCSV();
  row.append(lab, sel);

  const hint = document.createElement('div');
  hint.id = 'm-boundary-hint';
  hint.style.cssText = 'font-size:12px; color:#555; margin-bottom:8px;';

  const ta = document.createElement('textarea');
  ta.id = 'm-boundary-text';
  ta.readOnly = true;
  ta.style.cssText = 'width:100%; height:48vh; box-sizing:border-box; resize:none;' +
    'background:#f7f7f7; border:1px solid #e5e5e5; border-radius:5px;' +
    'padding:8px 10px; font:13px/1.6 Consolas, monospace; white-space:pre;';

  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex; gap:10px; justify-content:flex-end; margin-top:12px;';
  const mkBtn = (txt, fn) => {
    const x = document.createElement('button');
    x.textContent = txt;
    x.style.cssText = 'padding:6px 14px; background:#f0f0f0; color:#000;' +
      'border:1px solid #adadad; border-radius:4px; cursor:pointer;';
    x.onclick = fn;
    return x;
  };
  foot.appendChild(mkBtn('В буфер обмена', () => {
    const text = mBoundaryCSV().text;
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(text).then(() => {
        calStatus.textContent = 'Граница скопирована в буфер (' + text.length + ' знаков).';
        mBoundaryNote('Граница скопирована в буфер — ' + text.length + ' знаков.');
      });
    else { ta.select(); document.execCommand('copy'); mBoundaryNote('Граница скопирована в буфер.'); }
  }));
  foot.appendChild(mkBtn('Скачать CSV', () => {
    const data = mBoundaryCSV();
    const blob = new Blob([data.text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'boundary-' + data.n + 'pts.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    mBoundaryNote('CSV сохранён: boundary-' + data.n + 'pts.csv');
  }));
  foot.appendChild(mkBtn('Закрыть (Esc)', () => wrap.remove()));

  box.append(title, row, hint, ta, foot);
  wrap.appendChild(box);
  document.body.appendChild(wrap);
  const data = mBoundaryCSV();
  if (!data.n) {
    sel.disabled = true;
    foot.querySelectorAll('button').forEach(btn => {
      if (btn.textContent !== 'Закрыть (Esc)') btn.disabled = true;
    });
    hint.textContent = 'Граница недоступна — сначала «Авто-поиск детали на чертеже».';
  } else {
    mBoundaryNote('Граница: ' + data.n + ' точек. CSV готов — скопируйте или скачайте.');
  }
  ta.focus(); ta.select();
  wrap.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); wrap.remove(); } };
}

// Вызов из пайплайна оставлен пустым: окно открывается только по кнопке.
function mDumpContourInput() {}

function mExportOpen() {
  if (!rev.pts.length) {
    calStatus.textContent = 'Контур пуст — экспортировать нечего.';
    return;
  }
  const meta = 'Тип: тело вращения | Длина L = ' + (rev.L || '?') +
    ' м | Радиус R = ' + (rev.R || '?') + ' м | Симметрия: ' +
    (rev.sym ? 'левая = правая' : 'нет') +
    '\nОтсчёт z — от торца, метры. Профиль — верхняя половина сечения.\n' +
    'Точек: ' + rev.pts.length + '\n';

  const old = document.getElementById('m-export-modal');
  if (old) old.remove();

  const wrap = document.createElement('div');
  wrap.id = 'm-export-modal';
  wrap.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.55);' +
    'z-index:420; display:flex; justify-content:center; align-items:center;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#fff; border-radius:10px; padding:18px 22px; width:640px;' +
    'max-width:92vw; box-shadow:0 8px 30px rgba(0,0,0,0.4); font:13px/1.5 sans-serif;';
  const title = document.createElement('div');
  title.textContent = 'Экспорт профиля (' + rev.pts.length + ' точек)';
  title.style.cssText = 'font-weight:bold; font-size:15px; margin-bottom:10px;';
  const ta = document.createElement('textarea');
  ta.readOnly = true;
  ta.style.cssText = 'width:100%; height:46vh; box-sizing:border-box; resize:none;' +
    'background:#f7f7f7; border:1px solid #e5e5e5; border-radius:5px;' +
    'padding:8px 10px; font:13px/1.6 Consolas, monospace; white-space:pre;';
  const lines = meta + '---\n' + rev.pts.map((p, i) =>
    (i + 1) + '. z=' + p.z.toFixed(3) + '  r=' + p.r.toFixed(3)).join('\n');
  ta.value = lines;
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex; gap:10px; justify-content:flex-end; margin-top:12px;';
  function mkBtn(txt, bg, fn) {
    const x = document.createElement('button');
    x.textContent = txt;
    x.style.cssText = 'padding:6px 14px; background:#f0f0f0; color:#000;' +
      'border:1px solid #adadad; border-radius:4px; cursor:pointer;';
    x.onclick = fn;
    return x;
  }
  foot.appendChild(mkBtn('В буфер обмена', '#1565c0', () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lines).then(() =>
        calStatus.textContent = 'Профиль скопирован в буфер обмена.');
    } else {
      ta.select(); document.execCommand('copy');
      calStatus.textContent = 'Профиль скопирован в буфер обмена.';
    }
  }));
  foot.appendChild(mkBtn('Скачать файл', '#2e7d32', () => {
    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'profile-' + new Date().toISOString().slice(0, 10) + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }));
  foot.appendChild(mkBtn('Закрыть (Esc)', '#757575', () => wrap.remove()));
  box.append(title, ta, foot);
  wrap.appendChild(box);
  document.body.appendChild(wrap);
  ta.focus(); ta.select();

  wrap.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); wrap.remove(); }
  };
}

// ===== КНОПКА И КЛАВИАТУРА =====
function initMask() {
  const b = document.getElementById('btnMaskRun');
  if (b) b.onclick = () => { mAutoRun(); };
  const bb = document.getElementById('btnBoundary');
  if (bb) bb.onclick = () => { mBoundaryExportOpen(); };
  mBtnDebug = document.getElementById('btnMaskDebug');
  if (mBtnDebug) mBtnDebug.onclick = () => { mDebugOpen(); };

  // «Убрать петли» заменено на «Оптимизация контура» — см. lib/contouropt.js
}
document.addEventListener('DOMContentLoaded', initMask);

document.addEventListener('keydown', e => {
  // Модальное окно: Enter — записать, Esc — отмена
  if (mModal && mModal.style.display === 'flex') {
    if (mRunning) return;
    if (e.key === 'Enter') { e.preventDefault(); if (mDone) mCommit(); return; }
    if (e.key === 'Escape') { e.preventDefault(); mCancel(); return; }
  }
  if (mState < 0 || treeMode) return;
  const tag = document.activeElement ? document.activeElement.tagName : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л') {
    e.preventDefault();
    if (mDebugPanel && mDebugPanel.style.display === 'flex' && mSteps.length) {
      if (mState < 0) mShowStep(0);
      else if (mState >= mSteps.length - 1) mShowOriginal();
      else mShowStep(mState + 1);
    } else {
      mState++;
      if (mState >= mSteps.length) mClearOverlay();
      else mDraw();
    }
  } else if (e.key === 'Escape') {
    e.preventDefault(); mClearOverlay();
  }
});
