// cubicfit.js — чистое ядро аппроксимации ломаной кубическими Безье.
//
// Перенесено из C:\USR\Besier\fitCubicBezier.js (папка C:\USR\Besier не трогается):
// робастная сигма, чистка выбросов, посев по углам, подгонка сегмента
// (Шнайдер + Ньютон + МНК), жадное разбиение, авто-стоп, хордизация.
//
// ВСЯ работа с DOM, панелями, тултипами, историей и экспортом осталась
// в демонстрационной странице — сюда не попала. Наружу отдаём только API:
//
//   CubicFit.fitCubicPolyline(points, options) → {
//     pts, segs, sigma, tol, best, steps, stats
//   }
//
// options:
//   tol           — допуск; по умолчанию σ (с ограничением снизу tolFloor)
//   tolFloor      — нижняя граница допуска, px (по умолчанию 0.5)
//   clean         — чистить выбросы computeSigma/cleanOutliers (по умолчанию false)
//   joinTangents  — стыковать касательные на разрывах (по умолчанию true)
//   t1, t2        — касательные на концах {x,y} (по умолчанию — по точкам)
//   maxSteps      — предел жадных разбиений (по умолчанию 200)
//   chordThreshold— порог замены кривой на хорду (0 = не заменять)
//   absLimitFactor— абсолютный предел для хорды в допусках (по умолчанию 2)
//   guard         — функция (a,b,c1,c2) → true, если кривая петляет
//   onStep        — callback(info) после каждого разбиения

window.CubicFit = (function () {
  'use strict';

  // ===== векторная арифметика =====
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const addv = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const len = a => Math.hypot(a.x, a.y);
  function norm(a) {
    const l = len(a);
    return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 };
  }
  function bezEval(p0, c1, c2, p1, t) {
    const s = 1 - t;
    return addv(addv(mul(p0, s * s * s), mul(c1, 3 * s * s * t)),
                addv(mul(c2, 3 * s * t * t), mul(p1, t * t * t)));
  }
  function endTangent(pts, i0, i1, forward) {
    if (forward) {
      for (let k = i0 + 1; k <= i1; k++) {
        const d = sub(pts[k], pts[i0]);
        if (len(d) > 1e-12) return norm(d);
      }
    } else {
      for (let k = i1 - 1; k >= i0; k--) {
        const d = sub(pts[k], pts[i1]);
        if (len(d) > 1e-12) return norm(d);
      }
    }
    return { x: 1, y: 0 };
  }
  function centralTangent(pts, k) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const t = norm(sub(b, a));
    return (t.x === 0 && t.y === 0) ? { x: 1, y: 0 } : t;
  }
  function chordLengthParam(pts, i0, i1) {
    const us = [0];
    for (let k = i0 + 1; k <= i1; k++)
      us.push(us[us.length - 1] + len(sub(pts[k], pts[k - 1])));
    const total = us[us.length - 1];
    return us.map(v => total > 1e-12 ? v / total : 0);
  }
  function distToLine(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return len(sub(p, a));
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  function median(arr) {
    const s = arr.slice().sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ===== сигма и чистка =====
  function computeSigma(pts) {
    const d = [];
    for (let k = 1; k < pts.length - 1; k++)
      d.push(distToLine(pts[k], pts[k - 1], pts[k + 1]));
    if (!d.length) return 1;
    const med = median(d);
    const mad = median(d.map(v => Math.abs(v - med)));
    return 1.4826 * mad || 1;
  }
  function cleanOutliers(pts, sigma) {
    const out = pts.map(p => ({ x: p.x, y: p.y }));
    const thr = 3 * sigma;
    const flat = k => {
      if (k < 2 || k > pts.length - 3) return false;
      const a = out[k - 2], b = out[k + 2];
      return distToLine(out[k - 1], a, b) < thr &&
             distToLine(out[k + 1], a, b) < thr;
    };
    let removed = 0;
    for (let k = 1; k < pts.length - 1; k++) {
      const dev = distToLine(out[k], out[k - 1], out[k + 1]);
      if (dev > thr && flat(k)) {
        out[k] = { x: (out[k - 1].x + out[k + 1].x) / 2,
                   y: (out[k - 1].y + out[k + 1].y) / 2 };
        removed++;
      }
    }
    return { pts: out, removed };
  }

  // Посев точек разрыва: скачки шага и углы > 35°.
  function detectCorners(pts) {
    const n = pts.length, bounds = new Set([0, n - 1]), lens = [];
    for (let k = 1; k < n; k++) lens.push(len(sub(pts[k], pts[k - 1])));
    const sorted = lens.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] || 1;
    const jump = Math.max(20, 10 * med);
    for (let k = 1; k < n; k++) if (lens[k - 1] > jump) { bounds.add(k - 1); bounds.add(k); }
    const h = 6, minLeg = Math.max(8, 5 * med);
    for (let k = h; k < n - h; k++) {
      const a = sub(pts[k], pts[k - h]), b = sub(pts[k + h], pts[k]);
      const legA = len(a), legB = len(b);
      if (legA < minLeg || legB < minLeg) continue;
      if (legA < 1.5 * med || legB < 1.5 * med) continue;
      const c = Math.max(-1, Math.min(1, dot(norm(a), norm(b))));
      if (Math.acos(c) > 35 * Math.PI / 180) bounds.add(k);
    }
    const arr = [...bounds].sort((x, y) => x - y), out = [arr[0]];
    for (let i = 1; i < arr.length; i++) if (arr[i] !== out[out.length - 1]) out.push(arr[i]);
    if (out[out.length - 1] !== n - 1) out.push(n - 1);
    return out;
  }

  // ===== подгонка одного сегмента =====
  function generateBezier(pts, i0, i1, us, t1, t2) {
    const n = i1 - i0, p0 = pts[i0], p3 = pts[i1];
    const C = [[0, 0], [0, 0]], X = [0, 0];
    for (let k = 0; k <= n; k++) {
      const u = us[k], s = 1 - u, s2 = s * s, u2 = u * u;
      const g1 = 3 * s2 * u, g2 = 3 * s * u2;
      const a1x = t1.x * g1, a1y = t1.y * g1, a2x = t2.x * g2, a2y = t2.y * g2;
      C[0][0] += a1x * a1x + a1y * a1y;
      C[0][1] += a1x * a2x + a1y * a2y;
      C[1][1] += a2x * a2x + a2y * a2y;
      const bx = p0.x * (s2 * s + g1) + p3.x * (g2 + u2 * u);
      const by = p0.y * (s2 * s + g1) + p3.y * (g2 + u2 * u);
      const tx = pts[i0 + k].x - bx, ty = pts[i0 + k].y - by;
      X[0] += a1x * tx + a1y * ty;
      X[1] += a2x * tx + a2y * ty;
    }
    C[1][0] = C[0][1];
    const det = C[0][0] * C[1][1] - C[0][1] * C[1][0];
    let aL = 0, aR = 0;
    if (Math.abs(det) > 1e-12) {
      aL = (X[0] * C[1][1] - X[1] * C[0][1]) / det;
      aR = (X[1] * C[0][0] - X[0] * C[1][0]) / det;
    }
    const segLen = len(sub(p3, p0)), eps = 1e-6 * segLen;
    if (aL < eps || aR < eps) { aL = aR = segLen / 3; }
    const minL = 0.05 * segLen / 3, maxL = 1.5 * segLen / 3;
    aL = Math.max(minL, Math.min(maxL, aL));
    aR = Math.max(minL, Math.min(maxL, aR));
    return { p0: p0, c1: addv(p0, mul(t1, aL)), c2: addv(p3, mul(t2, aR)), p1: p3 };
  }
  function computeError(pts, i0, i1, bez, us) {
    let maxD = 0, minD = Infinity, splitIdx = Math.floor((i0 + i1) / 2), sse = 0;
    const x0 = bez.p0.x, y0 = bez.p0.y, x1 = bez.c1.x, y1 = bez.c1.y;
    const x2 = bez.c2.x, y2 = bez.c2.y, x3 = bez.p1.x, y3 = bez.p1.y;
    for (let k = i0; k <= i1; k++) {
      const u = us[k - i0], s = 1 - u, s2 = s * s, u2 = u * u;
      const b0 = s2 * s, b1 = 3 * s2 * u, b2 = 3 * s * u2, b3 = u2 * u;
      const dx = (x0 * b0 + x1 * b1 + x2 * b2 + x3 * b3) - pts[k].x;
      const dy = (y0 * b0 + y1 * b1 + y2 * b2 + y3 * b3) - pts[k].y;
      const d = dx * dx + dy * dy;
      sse += d;
      if (d > maxD) { maxD = d; splitIdx = k; }
      if (d < minD) minD = d;
    }
    const N = i1 - i0 + 1;
    return { rms: Math.sqrt(sse / N), minErr: Math.sqrt(minD), idx: splitIdx, sse: sse };
  }
  function newtonRoot(bez, p, u, win) {
    const s = 1 - u;
    const d = sub(bezEval(bez.p0, bez.c1, bez.c2, bez.p1, u), p);
    const d1a = sub(bez.c1, bez.p0), d1b = sub(bez.c2, bez.c1), d1c = sub(bez.p1, bez.c2);
    const qp = addv(addv(mul(d1a, 3 * s * s), mul(d1b, 6 * s * u)), mul(d1c, 3 * u * u));
    const q2a = addv(sub(bez.c2, mul(bez.c1, 2)), bez.p0);
    const q2b = addv(sub(bez.p1, mul(bez.c2, 2)), bez.c1);
    const qpp = addv(mul(q2a, 6 * s), mul(q2b, 6 * u));
    const den = dot(qp, qp) + dot(d, qpp);
    if (Math.abs(den) < 1e-12) return u;
    const uNew = u - dot(d, qp) / den;
    if (win !== undefined && (uNew < u - win || uNew > u + win)) return u;
    return (uNew > 0 && uNew < 1) ? uNew : u;
  }
  function reparameterize(pts, i0, i1, us, bez, win) {
    for (let k = i0; k <= i1; k++) us[k - i0] = newtonRoot(bez, pts[k], us[k - i0], win);
  }
  function fitOne(pts, i0, i1, t1, t2, maxIter) {
    maxIter = (maxIter === undefined) ? 20 : maxIter;
    if (i1 < i0) return null;
    if (i1 === i0) {
      const p = { x: pts[i0].x, y: pts[i0].y };
      return { p0: { ...p }, c1: { ...p }, c2: { ...p }, p1: { ...p }, i0, i1,
               t1, t2, us: [0], rms: 0, minErr: 0, worstIdx: i0, sse: 0, iters: 0 };
    }
    if (i1 - i0 === 1) {
      const d = len(sub(pts[i1], pts[i0])) / 3;
      const bez = { p0: { ...pts[i0] }, c1: addv(pts[i0], mul(t1, d)),
                    c2: addv(pts[i1], mul(t2, d)), p1: { ...pts[i1] } };
      const r = computeError(pts, i0, i1, bez, [0, 1]);
      return { p0: bez.p0, c1: bez.c1, c2: bez.c2, p1: bez.p1, i0, i1,
               t1, t2, us: [0, 1], rms: r.rms, minErr: r.minErr,
               worstIdx: r.idx, sse: r.sse, iters: 0 };
    }
    let us = chordLengthParam(pts, i0, i1);
    let bez = generateBezier(pts, i0, i1, us, t1, t2);
    let res = computeError(pts, i0, i1, bez, us);
    let bestBez = bez, bestUs = us.slice(), bestRes = res, iters = 0;
    const win = 0.2;
    for (let it = 0; it < maxIter; it++) {
      const us2 = us.slice();
      reparameterize(pts, i0, i1, us2, bez, win);
      const bez2 = generateBezier(pts, i0, i1, us2, t1, t2);
      const res2 = computeError(pts, i0, i1, bez2, us2);
      if (res2.sse < bestRes.sse - 1e-12) {
        bestBez = bez2; bestUs = us2.slice(); bestRes = res2; iters = it + 1;
        us = us2; bez = bez2; res = res2;
      } else break;
    }
    return { p0: { ...bestBez.p0 }, c1: { ...bestBez.c1 }, c2: { ...bestBez.c2 },
             p1: { ...bestBez.p1 }, i0, i1, t1, t2, us: bestUs,
             rms: bestRes.rms, minErr: bestRes.minErr, worstIdx: bestRes.idx,
             sse: bestRes.sse, iters: iters };
  }

  // ===== метрики =====
  const MIN_N = 5;
  const SEARCH_ITERS = 6, FINAL_ITERS = 6;
  function totalSSE(segs) { let s = 0; for (const g of segs) s += g.sse; return s; }
  function dofTotal(segs) {
    let d = 0;
    for (const s of segs) { const N = s.i1 - s.i0 + 1; if (N >= MIN_N) d += N - 4; }
    return d;
  }
  function globalMSE(pts, segs) {
    if (!pts.length || !segs.length) return 0;
    let sum = 0, count = 0;
    for (const seg of segs) {
      const isChord = seg.chordMode === true;
      const us = seg.us || chordLengthParam(pts, seg.i0, seg.i1);
      for (let k = seg.i0; k <= seg.i1; k++) {
        const u = us[k - seg.i0];
        let q;
        if (isChord) q = { x: seg.p0.x + (seg.p1.x - seg.p0.x) * u,
                          y: seg.p0.y + (seg.p1.y - seg.p0.y) * u };
        else q = bezEval(seg.p0, seg.c1, seg.c2, seg.p1, u);
        const dx = q.x - pts[k].x, dy = q.y - pts[k].y;
        sum += dx * dx + dy * dy; count++;
      }
    }
    return Math.sqrt(sum / Math.max(1, count));
  }
  function sigmaRms(pts, segs, sigmaNoise) {
    const d = dofTotal(segs);
    if (d <= 0) return 0;
    let e = 0;
    for (const s of segs) { const N = s.i1 - s.i0 + 1; if (N >= MIN_N) e += s.sse; }
    return Math.sqrt(e / d) / (sigmaNoise || 1);
  }
  function worstSplittable(segs) {
    let bi = -1, bv = -Infinity;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.i1 - s.i0 < 2 * MIN_N - 2) continue;
      if (s.rms > bv) { bv = s.rms; bi = i; }
    }
    return bi;
  }
  function lineMaxErr(pts, s) {
    const dx = s.p1.x - s.p0.x, dy = s.p1.y - s.p0.y;
    const us = s.us || chordLengthParam(pts, s.i0, s.i1);
    let m = 0;
    for (let k = s.i0; k <= s.i1; k++) {
      const u = us[k - s.i0];
      const ex = (s.p0.x + dx * u) - pts[k].x, ey = (s.p0.y + dy * u) - pts[k].y;
      const d = ex * ex + ey * ey;
      if (d > m) m = d;
    }
    return Math.sqrt(m);
  }
  function lineRMS(pts, s) {
    const us = s.us || chordLengthParam(pts, s.i0, s.i1);
    const dx = s.p1.x - s.p0.x, dy = s.p1.y - s.p0.y;
    let sum = 0;
    for (let k = s.i0; k <= s.i1; k++) {
      const u = us[k - s.i0];
      const ex = (s.p0.x + dx * u) - pts[k].x, ey = (s.p0.y + dy * u) - pts[k].y;
      sum += ex * ex + ey * ey;
    }
    return Math.sqrt(sum / Math.max(1, s.i1 - s.i0 + 1));
  }

  // ===== служебные =====
  function fitPair(pts, s, w, join, iters, guard) {
    const ct = centralTangent(pts, w);
    let L, R;
    if (join) {
      L = fitOne(pts, s.i0, w, s.t1, mul(ct, -1), iters);
      R = fitOne(pts, w, s.i1, ct, s.t2, iters);
    } else {
      L = fitOne(pts, s.i0, w, s.t1, endTangent(pts, s.i0, w, false), iters);
      R = fitOne(pts, w, s.i1, endTangent(pts, w, s.i1, true), s.t2, iters);
    }
    if (guard) {
      if (guard(L.p0, L.p1, L.c1, L.c2) || guard(R.p0, R.p1, R.c1, R.c2)) return null;
    }
    return { L, R, ct };
  }

  function replaceWithChords(pts, segs, tol, threshold, absLimitFactor) {
    if (!(threshold > 0)) return segs;
    const absLimit = absLimitFactor * tol;
    const out = [];
    for (const s of segs) {
      const base = s.chordMode === true ? s : { ...s, bezRms: s.rms, bezSse: s.sse };
      const lineRms = lineRMS(pts, s);
      const bezRms = Math.sqrt((base.bezSse !== undefined ? base.bezSse : s.sse) /
                               Math.max(1, s.i1 - s.i0 + 1));
      const ratio = lineRms / (bezRms + 1e-12);
      const wantChord = ratio < threshold && lineRms <= absLimit;
      if (wantChord) {
        const ch = { ...base, chordMode: true, rms: lineMaxErr(pts, base) };
        if (ch.i1 - ch.i0 > 50) {
          const us = chordLengthParam(pts, ch.i0, ch.i1);
          const dx = ch.p1.x - ch.p0.x, dy = ch.p1.y - ch.p0.y;
          let maxDev = 0, maxIdx = ch.i0;
          for (let k = ch.i0; k <= ch.i1; k++) {
            const u = us[k - ch.i0];
            const d = Math.hypot((ch.p0.x + dx * u) - pts[k].x,
                                 (ch.p0.y + dy * u) - pts[k].y);
            if (d > maxDev) { maxDev = d; maxIdx = k; }
          }
          if (maxDev > 2 * tol && maxIdx > ch.i0 + 10 && maxIdx < ch.i1 - 10) {
            const mid1 = Math.max(ch.i0 + 5, maxIdx - 10);
            const mid2 = Math.min(ch.i1 - 5, maxIdx + 10);
            const s1 = fitOne(pts, ch.i0, mid1,
              endTangent(pts, ch.i0, mid1, true), endTangent(pts, ch.i0, mid1, false), 6);
            const s2 = fitOne(pts, mid1, mid2,
              endTangent(pts, mid1, mid2, true), endTangent(pts, mid1, mid2, false), 6);
            const s3 = fitOne(pts, mid2, ch.i1,
              endTangent(pts, mid2, ch.i1, true), endTangent(pts, mid2, ch.i1, false), 6);
            out.push(s1, s2, s3);
            continue;
          }
        }
        out.push(ch);
      } else out.push(base);
    }
    return out;
  }

  // ===== главный вызов =====
  function fitCubicPolyline(points, opt) {
    opt = opt || {};
    let pts = points.map(p => ({ x: p.x, y: p.y }));
    if (pts.length < 2) return null;

    const rawSigma = computeSigma(pts);
    let removed = 0;
    if (opt.clean) {
      const cl = cleanOutliers(pts, rawSigma);
      pts = cl.pts; removed = cl.removed;
    }
    const sigma = computeSigma(pts);
    const tolFloor = (opt.tolFloor === undefined) ? 0.5 : opt.tolFloor;
    const tol = (opt.tol === undefined || opt.tol === null || !isFinite(+opt.tol))
      ? Math.max(tolFloor, sigma) : Math.max(tolFloor, +opt.tol);
    const join = opt.joinTangents !== false;
    const maxSteps = opt.maxSteps || 200;
    // guard: false явно отключает проверку петель (как в демо).
    const guard = (typeof opt.guard === 'function') ? opt.guard
      : (opt.guard === false ? null
        : (typeof hasBezierLoop === 'function' ? hasBezierLoop : null));
    const onStep = (typeof opt.onStep === 'function') ? opt.onStep : null;

    const n = pts.length - 1;
    const f1 = endTangent(pts, 0, n, true);
    // В оригинале endTangentsFor(): t2 = -( -backward ) = backward.
    // Касательная в конце направлена НАЗАД (к предыдущей точке), иначе
    // контрольная точка C2 уходит за конец и первая кривая получается другой.
    const backward = endTangent(pts, 0, n, false);
    const t1 = opt.t1 || f1, t2 = opt.t2 || backward;

    let segs = [], steps = [];
    const bounds = detectCorners(pts);
    if (bounds.length <= 2) {
      segs = [fitOne(pts, 0, n, t1, t2, FINAL_ITERS)];
    } else {
      for (let i = 0; i < bounds.length - 1; i++) {
        const i0 = bounds[i], i1 = bounds[i + 1];
        const lt = (i === 0) ? t1 : endTangent(pts, i0, i1, true);
        const rt = (i === bounds.length - 2) ? t2 : endTangent(pts, i0, i1, false);
        segs.push(fitOne(pts, i0, i1, lt, rt, FINAL_ITERS));
      }
    }
    let best = { mse: globalMSE(pts, segs), segs: segs.map(s => ({ ...s })), step: 0 };
    steps.push({
      stepNo: 0, nSegs: segs.length, mse: best.mse,
      sigmaRms: sigmaRms(pts, segs, sigma), seed: bounds.length,
      t1: { x: +t1.x.toFixed(6), y: +t1.y.toFixed(6) },
      t2: { x: +t2.x.toFixed(6), y: +t2.y.toFixed(6) },
      seedSegs: segs.map(s => ({ i0: s.i0, i1: s.i1, rms: +s.rms.toFixed(4) })),
      c1: { x: +segs[0].c1.x.toFixed(3), y: +segs[0].c1.y.toFixed(3) },
      c2: { x: +segs[0].c2.x.toFixed(3), y: +segs[0].c2.y.toFixed(3) }
    });

    let stepNo = 0;
    while (stepNo < maxSteps) {
      const mx = segs.length ? Math.max(...segs.map(s => s.rms)) : 0;
      if (mx <= tol) break;
      const si = worstSplittable(segs);
      if (si < 0) break;
      const s = segs[si];
      const refine = [], seen = new Set();
      const add = w => {
        if (w <= s.i0 + MIN_N - 1 || w >= s.i1 - MIN_N + 1 || seen.has(w)) return;
        seen.add(w); refine.push(w);
      };
      const stride = Math.max(1, Math.floor((s.i1 - s.i0) / 40));
      for (let w = s.i0 + MIN_N - 1; w <= s.i1 - MIN_N + 1; w += stride) add(w);
      add(Math.floor((s.i0 + s.i1) / 2));

      let cand = null;
      for (const w of refine) {
        const pair = fitPair(pts, s, w, join, SEARCH_ITERS, guard);
        if (!pair) continue;
        const cost = pair.L.sse + pair.R.sse, gain = s.sse - cost;
        if (gain > 0 && (!cand || gain > cand.gain + 1e-12))
          cand = { w: w, gain: gain, L: pair.L, R: pair.R };
      }
      if (!cand) break;

      const before = globalMSE(pts, segs);
      const sseBefore = totalSSE(segs);
      const next = segs.slice();
      next.splice(si, 1, cand.L, cand.R);
      const after = globalMSE(pts, next);
      segs = next; stepNo++;
      if (after < best.mse - 1e-12)
        best = { mse: after, segs: segs.map(q => ({ ...q })), step: stepNo };
      const info = {
        stepNo: stepNo, nSegs: segs.length,
        worstIdx: si, worstI0: s.i0, worstI1: s.i1, worstRms: +s.rms.toFixed(4),
        nCandidates: refine.length, splitAt: cand.w, gain: +cand.gain.toFixed(4),
        before: before, after: after,
        sseBefore: sseBefore, sseAfter: totalSSE(segs),
        rmsAfterMax: Math.max(...segs.map(q => q.rms)),
        sigmaRms: sigmaRms(pts, segs, sigma)
      };
      steps.push(info);
      if (onStep) onStep(info);
    }

    segs = replaceWithChords(pts, segs, tol, opt.chordThreshold || 0,
                             opt.absLimitFactor || 2);
    const stats = {
      points: pts.length, removed: removed, sigma: sigma, tol: tol,
      nSegs: segs.length, nChords: segs.filter(s => s.chordMode === true).length,
      mse: globalMSE(pts, segs), sigmaRms: sigmaRms(pts, segs, sigma),
      dof: dofTotal(segs), steps: stepNo,
      clean: opt.clean !== false, joinTangents: join,
      guardUsed: !!guard, tolFloor: tolFloor,
      seedBounds: bounds.length, chordThreshold: opt.chordThreshold || 0
    };
    return { pts: pts, segs: segs, sigma: sigma, tol: tol, best: best,
             steps: steps, stats: stats };
  }

  // Отдельно — подгонка ОДНОЙ пары точек с фиксированными концами.
  // Используется оптимизатором концов сегментов: концы уже даны, ищутся c1/c2.
  function fitSegment(points, i0, i1, t1, t2, maxIter) {
    return fitOne(points, i0, i1, t1, t2, maxIter === undefined ? 12 : maxIter);
  }

  return {
    fitCubicPolyline: fitCubicPolyline,
    fitSegment: fitSegment,
    computeSigma: computeSigma,
    cleanOutliers: cleanOutliers,
    chordLengthParam: chordLengthParam,
    endTangent: endTangent,
    centralTangent: centralTangent,
    bezEval: bezEval,
    computeError: computeError,
    lineRMS: lineRMS,
    lineMaxErr: lineMaxErr
  };
})();
