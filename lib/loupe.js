// loupe.js — ЛУПА-ЗАМОРОЗКА, АВТО-ТОЧКА, ПОДТВЕРЖДЕНИЕ ТОЧКИ

let loupe = null, loupeCanvas = null, loupeCtx = null, loupeInfo = null;
let loupeZoom = 10;

const scanCv = document.createElement('canvas');
const scanCtx = scanCv.getContext('2d', { willReadFrequently: true });

function refineActive() {
  return img.calibMode && img.draft && img.draft.phase === 'refine';
}

function freezeLoupe() {
  if (!img.obj) return;
  const cw = loupeCanvas.width, ch = loupeCanvas.height;
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  const srcW = cw / loupeZoom, srcH = ch / loupeZoom;
  const cx = img.cur ? img.cur.ix : W/2;
  const cy = img.cur ? img.cur.iy : H/2;
  const keepPos = img.freeze && img.freeze.lx !== null ? img.freeze : null;
  img.freeze = {
    ax: clamp(cx, srcW/2, Math.max(srcW/2, W - srcW/2)),
    ay: clamp(cy, srcH/2, Math.max(srcH/2, H - srcH/2)),
    srcW, srcH, mx:null, my:null,
    lx: keepPos ? keepPos.lx : null,
    ly: keepPos ? keepPos.ly : null
  };
}

function drawLoupe() {
  if (typeof trace !== 'undefined' && trace) return;
  if (!refineActive() || !img.obj || !img.freeze) {
    loupe.style.display = 'none';
    return;
  }
  loupe.style.display = 'block';
  const F = img.freeze;
  const cw = loupeCanvas.width, ch = loupeCanvas.height;
  const map = imgMap();

  if (img.cur) {
    if (F.lx === null) {
      const pt = svg.createSVGPoint();
      pt.x = map.k*img.cur.ix + map.e; pt.y = map.k*img.cur.iy + map.f;
      const sp = pt.matrixTransform(svg.getScreenCTM());
      const rect = wrap.getBoundingClientRect();
      let lx = sp.x - rect.left - cw/2;
      let ly = sp.y - rect.top - ch - 20;
      if (ly < 4) ly = sp.y - rect.top + 28;
      lx = clamp(lx, 4, Math.max(4, rect.width - cw - 4));
      ly = clamp(ly, 4, Math.max(4, rect.height - ch - 4));
      F.lx = lx; F.ly = ly;
    }
    loupe.style.left = F.lx + 'px';
    loupe.style.top  = F.ly + 'px';
  }

  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  const baseSx = F.ax - F.srcW/2, baseSy = F.ay - F.srcH/2;
  const sx = clamp(baseSx, 0, Math.max(0, W - F.srcW));
  const sy = clamp(baseSy, 0, Math.max(0, H - F.srcH));
  const sw = Math.min(F.srcW, W - sx), sh = Math.min(F.srcH, H - sy);
  const ctx = loupeCtx;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.imageSmoothingEnabled = false;
  if (sw > 0 && sh > 0)
    ctx.drawImage(img.obj, sx, sy, sw, sh,
      (sx - baseSx)*loupeZoom, (sy - baseSy)*loupeZoom,
      sw*loupeZoom, sh*loupeZoom);

  const src = img.draft.pts[img.draft.refineIdx];
  if (src) {
    const ox = cw/2 + (src.ix - F.ax)*loupeZoom;
    const oy = ch/2 + (src.iy - F.ay)*loupeZoom;
    if (ox > -30 && oy > -30 && ox < cw + 30 && oy < ch + 30) {
      ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ox - 10, oy); ctx.lineTo(ox + 10, oy);
      ctx.moveTo(ox, oy - 10); ctx.lineTo(ox, oy + 10);
      ctx.stroke();
    }
  }

  if (img.cur) {
    const cx = cw/2 + (img.cur.ix - F.ax)*loupeZoom;
    const cy = ch/2 + (img.cur.iy - F.ay)*loupeZoom;
    ctx.strokeStyle = '#e91e63'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 0); ctx.lineTo(cx, ch);
    ctx.moveTo(0, cy); ctx.lineTo(cw, cy);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 7, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 1.4, 0, Math.PI*2);
    ctx.fillStyle = '#e91e63'; ctx.fill();
  }

  loupeInfo.textContent = 'ЗАМОРОЗКА ×' + loupeZoom.toFixed(0) +
    '  точка №' + (img.draft.refineIdx + 1) +
    '  |  ' + loupeZoom.toFixed(0) + ' экр.px мыши = 1 px картинки' +
    '  |  стрелки: 1 px (Shift 0.25)  A: авто  Enter: подтвердить  Esc: закрыть';
}

function nudgeCur(dix, diy) {
  if (!img.cur || !img.obj || !refineActive()) return;
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  img.cur.ix = clamp(img.cur.ix + dix, 0, W);
  img.cur.iy = clamp(img.cur.iy + diy, 0, H);
  renderSVG();
}

// АВТО-ТОЧКА: центр ближайшей тёмной вертикальной линии
function autoSnapVertical() {
  if (!img.obj || !img.cur || !refineActive()) return false;
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  let R = 40, S = 12;
  if (img.freeze) { R = Math.min(R, Math.floor(img.freeze.srcW/2) - 2);
                    S = Math.min(S, Math.floor(img.freeze.srcH/2) - 2); }
  if (R < 4) R = 4;
  if (S < 2) S = 2;
  const x0 = Math.round(clamp(img.cur.ix - R, 0, Math.max(0, W - 2)));
  const y0 = Math.round(clamp(img.cur.iy - S, 0, Math.max(0, H - 2)));
  const w = Math.min(2*R, W - x0), h = Math.min(2*S, H - y0);
  if (w < 4 || h < 2) return false;
  scanCv.width = w; scanCv.height = h;
  scanCtx.drawImage(img.obj, x0, y0, w, h, 0, 0, w, h);
  let d;
  try { d = scanCtx.getImageData(0, 0, w, h).data; }
  catch(e) { calStatus.textContent = 'Авто-точка: изображение недоступно для анализа.'; return false; }

  const col = new Array(w).fill(0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y*w + x)*4;
      col[x] += (d[i] + d[i+1] + d[i+2]) / 3;
    }
  for (let x = 0; x < w; x++) col[x] /= h;

  let mn = 255, mx = 0;
  for (let x = 0; x < w; x++) { if (col[x] < mn) mn = col[x]; if (col[x] > mx) mx = col[x]; }
  if (mx - mn < 25) {
    calStatus.textContent = 'Авто-точка: линия не найдена (низкий контраст). Мишень не сдвинута.';
    return false;
  }
  const thr = mn + (mx - mn) * 0.5;
  const centerWin = img.cur.ix - x0;
  const runs = [];
  let x = 0;
  while (x < w) {
    if (col[x] < thr) {
      const a = x;
      while (x < w && col[x] < thr) x++;
      let s = 0, sw2 = 0;
      for (let q = a; q < x; q++) { const wt = mx - col[q]; s += q*wt; sw2 += wt; }
      if (sw2 > 0) runs.push({ c: s/sw2, wgt: sw2 });
    } else x++;
  }
  if (!runs.length) {
    calStatus.textContent = 'Авто-точка: линия не найдена. Мишень не сдвинута.';
    return false;
  }
  runs.sort((r1, r2) => Math.abs(r1.c - centerWin) - Math.abs(r2.c - centerWin));
  const wasIx = img.cur.ix;
  img.cur.ix = clamp(x0 + runs[0].c, 0, W);
  const dPx = img.cur.ix - wasIx;
  calStatus.textContent = 'Авто-точка: вертикальная линия, сдвиг ' +
    (dPx >= 0 ? '+' : '') + dPx.toFixed(2) + ' px. Enter — подтвердить.';
  renderSVG();
  return true;
}

function openLoupeOn(idx) {
  const d = img.draft;
  d.phase = 'refine';
  d.refineIdx = idx;
  img.cur = { ix:d.pts[idx].ix, iy:d.pts[idx].iy };
  freezeLoupe();
  calStatus.textContent = 'ЛУПА на точке №' + (idx + 1) + ': мышь в ' + loupeZoom.toFixed(0) +
    ' раз точнее. A — авто, Enter — подтвердить и закрыть, Esc — закрыть без правки.';
  renderSVG();
}

function closeLoupe() {
  if (!refineActive()) return;
  const d = img.draft;
  d.phase = 'done';
  img.freeze = null;
  if (d.pts[d.refineIdx]) img.cur = { ix:d.pts[d.refineIdx].ix, iy:d.pts[d.refineIdx].iy };
  calStatus.textContent = 'Лупа закрыта, точка №' + (d.refineIdx + 1) + ' на месте. ' +
    'Клик по кружку — править снова; «Применить калибровку» — зафиксировать.';
  renderSVG();
}

function confirmRefine() {
  if (!refineActive() || !img.cur) return;
  const d = img.draft;
  d.pts[d.refineIdx] = { ix:img.cur.ix, iy:img.cur.iy };
  closeLoupe();
}

function initLoupe() {
  loupe = document.getElementById('loupe');
  loupeCanvas = document.getElementById('loupeCanvas');
  loupeCtx = loupeCanvas.getContext('2d');
  loupeInfo = document.getElementById('loupeInfo');
  wrap.addEventListener('wheel', e => {
    if (!refineActive()) return;
    e.preventDefault();
    loupeZoom = clamp(loupeZoom * (e.deltaY > 0 ? 0.8 : 1.25), 4, 32);
    freezeLoupe();
    drawLoupe();
  }, { passive:false });
}
