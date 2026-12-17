// contouropt.js — ОПТИМИЗАЦИЯ КОНТУРА (кнопка «Оптимизация контура»).
//
// Что делает теперь:
//   1. Отпускает ВНУТРЕННИЕ точки контура и подбирает для них лучшее положение
//      вдоль кромки маски. Концы соседних сегментов — одна и та же точка,
//      поэтому число точек не меняется и разрывов не возникает.
//   2. Подбирает направляющие c1/c2 для каждого сегмента (как раньше).
//   3. Показывает СКО по всему контуру и число степеней свободы ДО/ПОСЛЕ:
//      каждая отпущенная точка добавляет одну степень свободы.
//
// Ничего не применяем до подтверждения в модалке.

let lastContourOpt = null;

// Порядок точек — это порядок обхода контура, а не сортировка по z.
// Раньше здесь стояла сортировка. На вертикальных кромках (фланец, торец)
// z соседних точек почти совпадает, и сортировка меняла их местами: ключи
// 'u'+id переставали соответствовать сегментам, направляющие попадали на
// соседние сегменты, профиль «гулял» по кромке. Теперь шаг 7, buildLoop()
// и оптимизатор используют один и тот же порядок — тот, в котором точки
// пришли из подгонщика.
function coSorted(pts) {
  return pts.slice();
}

// Ключ должен совпадать с outKey() в profile.js.
function coKey(A, i) {
  if (i === A.length - 2 && rev.sym) {
    const last = A[A.length - 1];
    const hasC = Math.abs((rev.L - last.z) - last.z) > 1e-6;
    return hasC ? 'c' : 'u' + A[A.length - 2].id;
  }
  return 'u' + A[i].id;
}

function coDerivedCtrl(A, i) {
  const p1 = A[i], p2 = A[i + 1];
  const p0 = A[Math.max(0, i - 1)], p3 = A[Math.min(A.length - 1, i + 2)];
  return {
    c1: { z: p1.z + (p2.z - p0.z) / 6, r: p1.r + (p2.r - p0.r) / 6 },
    c2: { z: p2.z - (p3.z - p1.z) / 6, r: p2.r - (p3.r - p1.r) / 6 }
  };
}

function coGetCtrl(A, i, F, C) {
  const key = coKey(A, i);
  if (F[key] === false) return null;
  const ov = C && C[key];
  return ov && ov.c1 && ov.c2 ? ov : coDerivedCtrl(A, i);
}

function coCurvePoint(A, i, flag, t, ctrl) {
  const p1 = A[i], p2 = A[i + 1];
  if (!flag)
    return { z: p1.z + (p2.z - p1.z) * t, r: p1.r + (p2.r - p1.r) * t };
  const c = ctrl || coDerivedCtrl(A, i);
  return {
    z: bez2(p1.z, c.c1.z, c.c2.z, p2.z, t),
    r: bez2(p1.r, c.c1.r, c.c2.r, p2.r, t)
  };
}

const CO_SAMPLES = 8;
const CO_PENALTY_PX = 1.5;

// Штраф за кубический сегмент задан в пикселях; невязка считается в метрах.
function coPenalty() {
  return CO_SAMPLES * CO_PENALTY_PX * (mMaskCal ? mMaskCal.k : 1);
}

function coSegmentCost(A, i, flag, ctrl) {
  if (!mMaskCal || !mMaskEdgeR) return null;
  const tolM = 0.005; // допуск 5 мм
  let sum = 0, sse = 0, count = 0, bad = 0, max = 0;
  for (let q = 1; q <= CO_SAMPLES; q++) {
    const p = coCurvePoint(A, i, flag, q / (CO_SAMPLES + 1), ctrl);
    const px = mZRtoPx(p.z, Math.abs(p.r));
    const edgeR = mEdgeRAt(px.x); // середина штриха
    if (edgeR === null) continue;
    const err = Math.abs(p.r - edgeR);
    sum += err; sse += err * err; count++;
    if (err > max) max = err;
    if (err > tolM) bad++;
  }
  if (!count) return null;
  return {
    sum: sum, sse: sse, mean: sum / count,
    rms: Math.sqrt(sse / count), max: max, bad: bad, count: count,
    total: sum + (flag ? coPenalty() : 0)
  };
}

function coEvaluate(pts, flags, ctrlMap) {
  if (!mMaskU8 || !mMaskCal || pts.length < 2) return null;
  const A = coSorted(pts);
  let sum = 0, sse = 0, count = 0, bad = 0, max = 0, cubic = 0;
  for (let i = 0; i < A.length - 1; i++) {
    const key = coKey(A, i);
    const flag = flags[key] !== false;
    if (flag) cubic++;
    const s = coSegmentCost(A, i, flag, coGetCtrl(A, i, flags, ctrlMap));
    if (!s) continue;
    sum += s.sum; sse += s.sse; count += s.count; bad += s.bad;
    if (s.max > max) max = s.max;
  }
  if (!count) return null;
  return {
    sum: sum, sse: sse, count: count,
    mean: sum / count, rms: Math.sqrt(sse / count), max: max, bad: bad,
    cubic: cubic,
    total: sum + cubic * coPenalty()
  };
}

// rev.ctrl хранит НОРМАЛИЗОВАННЫЕ смещения относительно концов U-сегмента.
function coIndexByKey(A, key) {
  for (let i = 0; i < A.length - 1; i++) if (coKey(A, i) === key) return i;
  return -1;
}

function coCopyCtrl(A, src) {
  const out = {};
  Object.keys(src || {}).forEach(k => {
    const v = src[k], i = coIndexByKey(A, k);
    if (i < 0) return;
    if (v && v.c1off && v.c2off) {
      out[k] = {
        c1: { z: A[i].z + v.c1off.dz, r: A[i].r + v.c1off.dr },
        c2: { z: A[i+1].z + v.c2off.dz, r: A[i+1].r + v.c2off.dr }
      };
    } else if (v && v.c1 && v.c2) {
      out[k] = { c1: { z: v.c1.z, r: v.c1.r }, c2: { z: v.c2.z, r: v.c2.r } };
    }
  });
  return out;
}

function coCtrlToStored(A, absMap) {
  const out = {};
  Object.keys(absMap || {}).forEach(k => {
    const v = absMap[k], i = coIndexByKey(A, k);
    if (i < 0 || !v) return;
    out[k] = {
      c1off: { dz: v.c1.z - A[i].z, dr: v.c1.r - A[i].r },
      c2off: { dz: v.c2.z - A[i+1].z, dr: v.c2.r - A[i+1].r }
    };
  });
  return out;
}

// Стоимость двух сегментов, сходящихся в точке i.
function coPairCost(A, F, C, i) {
  let total = 0, ok = false;
  for (const j of [i - 1, i]) {
    if (j < 0 || j >= A.length - 1) continue;
    const s = coSegmentCost(A, j, F[coKey(A, j)] !== false,
                            coGetCtrl(A, j, F, C));
    if (!s) continue;
    total += s.total; ok = true;
  }
  return ok ? { total: total } : null;
}

// Отпускаем внутренние точки: каждая скользит вдоль кромки (1 степень свободы)
// и остаётся общей для двух соседних сегментов. Число точек не меняется.
function coMoveEndpoints(A, F, C) {
  const N = A.length;
  if (N < 3 || !mMaskCal || !mEdgeRAt) return { moved: 0 };
  const cal = mMaskCal, k = cal.k;
  const px = A.map(p => mZRtoPx(p.z, p.r));
  const window = Math.max(10, Math.round(20 * m4Scale()));
  let moved = 0;

  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let i = 1; i < N - 1; i++) {
      const orig = { z: A[i].z, r: A[i].r };
      const zLo = A[i - 1].z + 1e-6, zHi = A[i + 1].z - 1e-6;
      const kL = coKey(A, i - 1), kR = coKey(A, i);
      const base = coPairCost(A, F, C, i);
      if (!base) continue;
      let best = null;

      for (const stepPx of [4, 1]) {
        for (let dx = -window; dx <= window; dx += stepPx) {
          if (dx === 0) continue;
          const x = px[i].x + dx;
          const edgeR = mEdgeRAt(Math.round(x));
          if (edgeR === null) continue;
          const q = { x: x, y: cal.iy1 - edgeR / k };
          const zr = mPxToZR(q, cal);
          if (!(zr.z > zLo && zr.z < zHi)) continue;

          // Направляющие едут вместе со своим концом: смещения сохраняются.
          const dz = zr.z - orig.z, dr = zr.r - orig.r;
          const shift = (key, which) => {
            const v = C[key];
            if (!v || !v[which]) return null;
            const old = { z: v[which].z, r: v[which].r };
            v[which].z += dz; v[which].r += dr;
            return old;
          };
          const oldL = shift(kL, 'c2'), oldR = shift(kR, 'c1');
          A[i] = { z: zr.z, r: zr.r, id: A[i].id };
          const cost = coPairCost(A, F, C, i);
          if (cost && cost.total < base.total - 1e-9 &&
              (!best || cost.total < best.cost.total)) {
            best = { cost: cost, pos: { z: zr.z, r: zr.r, id: A[i].id } };
          }
          A[i] = { z: orig.z, r: orig.r, id: A[i].id };
          if (oldL) C[kL].c2 = oldL;
          if (oldR) C[kR].c1 = oldR;
        }
      }

      if (best) {
        const dz = best.pos.z - orig.z, dr = best.pos.r - orig.r;
        if (C[kL] && C[kL].c2) { C[kL].c2.z += dz; C[kL].c2.r += dr; }
        if (C[kR] && C[kR].c1) { C[kR].c1.z += dz; C[kR].c1.r += dr; }
        A[i] = best.pos;
        px[i] = mZRtoPx(best.pos.z, best.pos.r);
        moved++; changed = true;
      }
    }
    if (!changed) break;
  }
  return { moved: moved };
}

// Степени свободы: отпущенные точки (по 1 на точку) + направляющие (по 4 на кривую).
function coDof(A, F, C, released) {
  let cubic = 0;
  for (let i = 0; i < A.length - 1; i++) {
    const key = coKey(A, i);
    if (F[key] !== false) cubic++;
  }
  return { points: released, ctrl: cubic * 4, total: released + cubic * 4,
           cubic: cubic };
}

function coOptimize(pts, flags, ctrlMap, moveEnds) {
  const A0 = coSorted(pts).map(p => ({ z: p.z, r: p.r, id: p.id }));
  const F = Object.assign({}, flags);
  const C = coCopyCtrl(A0, ctrlMap);
  const before = coEvaluate(A0, F, C);
  if (!before) return null;
  const dofBefore = coDof(A0, F, C, 0);

  let moved = 0;
  if (moveEnds !== false) {
    const mv = coMoveEndpoints(A0, F, C);
    moved = mv.moved;
  }

  const k = mMaskCal.k || 1;
  for (let i = 0; i < A0.length - 1; i++) {
    const key = coKey(A0, i);
    const derived = coDerivedCtrl(A0, i);
    let flag = F[key] !== false;
    let ctrl = coGetCtrl(A0, i, F, C) || derived;
    let best = coSegmentCost(A0, i, flag, ctrl);
    const lineCost = coSegmentCost(A0, i, false, null);
    if (lineCost && (!best || lineCost.total < best.total)) {
      flag = false; ctrl = null; best = lineCost;
    }
    for (const stepPx of [6, 2]) {
      const shifts = [-2, -1, 0, 1, 2];
      for (const dz1 of shifts) for (const dr1 of shifts)
      for (const dz2 of shifts) for (const dr2 of shifts) {
        const cand = {
          c1: { z: derived.c1.z + dz1 * stepPx * k,
                r: derived.c1.r + dr1 * stepPx * k },
          c2: { z: derived.c2.z + dz2 * stepPx * k,
                r: derived.c2.r + dr2 * stepPx * k }
        };
        if (typeof hasBezierLoop === 'function' &&
            hasBezierLoop(A0[i], A0[i + 1], cand.c1, cand.c2)) continue;
        const s = coSegmentCost(A0, i, true, cand);
        if (s && (!best || s.total < best.total - 1e-9)) {
          flag = true; ctrl = cand; best = s;
        }
      }
    }
    F[key] = flag;
    if (flag) C[key] = ctrl; else delete C[key];
  }

  const after = coEvaluate(A0, F, C) || before;
  const released = moveEnds === false ? 0 : Math.max(0, A0.length - 2);
  const dofAfter = coDof(A0, F, C, released);
  // σ шума в метрах: считаем по пиксельной цепочке концов сегментов.
  let sigmaM = 0;
  if (window.CubicFit && A0.length > 2) {
    const pix = A0.map(p => mZRtoPx(p.z, p.r));
    sigmaM = CubicFit.computeSigma(pix) * k;
  }
  if (!(sigmaM > 0)) sigmaM = 0.001;

  return {
    pts: A0, flags: F, ctrl: coCtrlToStored(A0, C),
    before: before, after: after,
    dofBefore: dofBefore, dofAfter: dofAfter,
    moved: moved, sigmaM: sigmaM, moveEnds: moveEnds !== false
  };
}

function coFmt(s) {
  if (!s) return 'нет данных';
  return 'СКО ' + (s.rms * 1000).toFixed(2) + ' мм' +
    ', средняя ' + (s.mean * 1000).toFixed(2) + ' мм' +
    ', макс ' + (s.max * 1000).toFixed(1) + ' мм' +
    ', сэмплов ' + s.count + ', кубических сегментов ' + s.cubic;
}

function contourOptimizeRun() {
  const modal = document.getElementById('optContourModal');
  const details = document.getElementById('optContourDetails');
  if (!modal || !details) return null;
  if (!rev.pts.length) {
    calStatus.textContent = 'Контур пуст — сначала авто-поиск.';
    return null;
  }
  if (!mMaskU8 || !mMaskCal) {
    calStatus.textContent = 'Маска недоступна (после перезагрузки страницы) — оптимизация по кромке невозможна.';
    return null;
  }
  // Явные ручные флажки перекрывают авто-выбор подгонщика.
  const flags = Object.assign({}, rev.flagsAuto || {}, rev.flags || {});
  const r = coOptimize(rev.pts, flags, rev.ctrl);
  if (!r) {
    calStatus.textContent = 'Не удалось измерить невязку по маске.';
    return null;
  }
  r.explicitFlags = Object.assign({}, rev.flags);
  lastContourOpt = r;

  const beforeN = r.before.rms / r.sigmaM * Math.sqrt(r.dofBefore.total / Math.max(1, r.dofAfter.total));
  const afterN = r.after.rms / r.sigmaM;
  const verdict = afterN < beforeN ? 'СКО УЛУЧШИЛОСЬ' :
                  (afterN > beforeN ? 'СКО УХУДШИЛОСЬ' : 'СКО БЕЗ ИЗМЕНЕНИЙ');
  const warn = afterN < 1 ? '\n⚠ СКО ниже σ шума — возможное переобучение.' : '';

  details.textContent =
    'ПОДГОНКА КОНЦОВ СЕГМЕНТОВ (число точек не меняется)\n\n' +
    'БЫЛО:\n  ' + coFmt(r.before) +
    '\n  степени свободы: ' + r.dofBefore.total +
    ' (отпущенных точек 0, направляющих ' + r.dofBefore.ctrl + ')\n' +
    'СТАЛО:\n  ' + coFmt(r.after) +
    '\n  степени свободы: ' + r.dofAfter.total +
    ' (отпущенных точек ' + r.dofAfter.points +
    ', направляющих ' + r.dofAfter.ctrl + ')\n\n' +
    'Сдвинуто точек контура: ' + r.moved + '\n' +
    'СКО в сигмах: ' + beforeN.toFixed(3) + ' → ' + afterN.toFixed(3) +
    ' (' + verdict + ')' + warn + '\n\n' +
    'Принимаем результат?';

  modal.style.display = 'flex';
  return r;
}

function contourOptimizeApply() {
  if (!lastContourOpt) return;
  rev.pts = lastContourOpt.pts.map(p => ({ z: p.z, r: p.r, id: p.id }));
  // Explicitные (ручные) флажки остаются ручными; остальное — авто-слой.
  rev.flags = lastContourOpt.explicitFlags || {};
  rev.flagsAuto = lastContourOpt.flags;
  rev.ctrl = lastContourOpt.ctrl;
  const modal = document.getElementById('optContourModal');
  if (modal) modal.style.display = 'none';
  calStatus.textContent = 'Контур оптимизирован: точек ' + rev.pts.length +
    ', сдвинуто ' + lastContourOpt.moved +
    ', кубических сегментов ' + lastContourOpt.after.cubic +
    ', СКО ' + (lastContourOpt.after.rms * 1000).toFixed(2) + ' мм.';
  renderPts(); rebuild3D(); renderSVG();
  saveDump('3.html', getDumpHTML('optimized'));
  sessionSave();
  lastContourOpt = null;
}

function contourOptimizeCancel() {
  const modal = document.getElementById('optContourModal');
  if (modal) modal.style.display = 'none';
  lastContourOpt = null;
}

function initContourOpt() {
  const b = document.getElementById('btnOptimize');
  if (b) b.onclick = contourOptimizeRun;
  const yes = document.getElementById('optContourAccept');
  if (yes) yes.onclick = contourOptimizeApply;
  const no = document.getElementById('optContourCancel');
  if (no) no.onclick = contourOptimizeCancel;
  document.addEventListener('keydown', e => {
    const m = document.getElementById('optContourModal');
    if (!m || m.style.display !== 'flex') return;
    if (e.key === 'Escape') { e.preventDefault(); contourOptimizeCancel(); }
    if (e.key === 'Enter') { e.preventDefault(); contourOptimizeApply(); }
  });
}
document.addEventListener('DOMContentLoaded', initContourOpt);
