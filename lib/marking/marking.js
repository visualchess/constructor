// marking.js — анализ линий чертежа
// v0.7.1 (25.12.2026 22:00)
//
// API:
//   VERSION
//   detectLines(imageData, options) → { lines, width, height }
//   analyzeLineAt(imageData, x, y, direction, options) → { profile, segments, arrows, legs, body }
//   removeMarking(imageData, options) → { clean, removed, stats }

window.Marking = (function () {
  'use strict';

  const VERSION = '0.7.1 (25.12.2026 22:00)';

  function toGray(imageData) {
    let src, w, h;
    if (imageData instanceof ImageData) {
      src = imageData.data; w = imageData.width; h = imageData.height;
    } else if (imageData.data) {
      src = imageData.data; w = imageData.width; h = imageData.height;
    } else {
      throw new Error('marking: нужен ImageData или объект {data, width, height}');
    }
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2];
      gray[i] = (r * 0.299 + g * 0.587 + b * 0.114) < 160 ? 1 : 0;
    }
    return { gray, w, h };
  }

  function detectLines(imageData, options) {
    options = options || {};
    const minRunRatio = options.minRunRatio !== undefined ? options.minRunRatio : 0.04;
    const maxGap = options.maxGap !== undefined ? options.maxGap : 2;

    const { gray, w, h } = toGray(imageData);
    const minRunHV = Math.max(10, Math.round(minRunRatio * Math.min(w, h)));

    const lines = [];

    for (let y = 0; y < h; y++) {
      let runStart = -1, gapCount = 0;
      for (let x = 0; x <= w; x++) {
        const dark = x < w && gray[y * w + x];
        if (dark) {
          if (runStart < 0) runStart = x;
          gapCount = 0;
        } else if (runStart >= 0) {
          gapCount++;
          if (gapCount > maxGap) {
            const runLen = x - gapCount - runStart + 1;
            if (runLen >= minRunHV) {
              lines.push({
                type: 'horizontal',
                x1: runStart, y1: y, x2: x - gapCount, y2: y,
                length: runLen
              });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    for (let x = 0; x < w; x++) {
      let runStart = -1, gapCount = 0;
      for (let y = 0; y <= h; y++) {
        const dark = y < h && gray[y * w + x];
        if (dark) {
          if (runStart < 0) runStart = y;
          gapCount = 0;
        } else if (runStart >= 0) {
          gapCount++;
          if (gapCount > maxGap) {
            const runLen = y - gapCount - runStart + 1;
            if (runLen >= minRunHV) {
              lines.push({
                type: 'vertical',
                x1: x, y1: runStart, x2: x, y2: y - gapCount,
                length: runLen
              });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    return { lines, width: w, height: h };
  }

  function analyzeLineAt(imageData, x, y, direction, options) {
    options = options || {};
    const thicknessThreshold = options.thicknessThreshold || 0.3;

    const { gray, w, h } = toGray(imageData);

    const dx = direction === 'horizontal' ? 1 : 0;
    const dy = direction === 'vertical' ? 1 : 0;
    const perpDx = direction === 'horizontal' ? 0 : 1;
    const perpDy = direction === 'horizontal' ? 1 : 0;

    function measureThickness(px, py) {
      let leftHalf = 0, rightHalf = 0;
      for (let offset = 1; offset <= 20; offset++) {
        const nx = px - perpDx * offset, ny = py - perpDy * offset;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) break;
        if (gray[ny * w + nx]) leftHalf++; else break;
      }
      for (let offset = 1; offset <= 20; offset++) {
        const nx = px + perpDx * offset, ny = py + perpDy * offset;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) break;
        if (gray[ny * w + nx]) rightHalf++; else break;
      }
      return {
        thicknessLeft: leftHalf,
        thicknessRight: rightHalf,
        thickness: leftHalf + rightHalf + 1,
        center: rightHalf - leftHalf
      };
    }

    const profile = [];
    let px = x, py = y;
    let step = 0;
    while (px >= 0 && py >= 0 && px < w && py < h) {
      const isDark = gray[py * w + px] === 1;
      if (isDark) {
        const m = measureThickness(px, py);
        profile.push({ pos: -step, ...m });
      } else {
        profile.push({ pos: -step, type: 'break', thickness: 0 });
      }
      px -= dx; py -= dy; step++;
      if (step > 5000) break;
    }
    profile.reverse();

    px = x; py = y; step = 0;
    while (px >= 0 && py >= 0 && px < w && py < h) {
      const isDark = gray[py * w + px] === 1;
      if (isDark) {
        const m = measureThickness(px, py);
        profile.push({ pos: step, ...m });
      } else {
        profile.push({ pos: step, type: 'break', thickness: 0 });
      }
      px += dx; py += dy; step++;
      if (step > 5000) break;
    }

    const thicknessCounts = {};
    profile.forEach(p => {
      if (p.thickness > 0 && p.thickness < 50) {
        thicknessCounts[p.thickness] = (thicknessCounts[p.thickness] || 0) + 1;
      }
    });
    let typicalThickness = 0, maxCount = 0;
    for (const t in thicknessCounts) {
      if (thicknessCounts[t] > maxCount) {
        maxCount = thicknessCounts[t];
        typicalThickness = parseInt(t);
      }
    }

    // Группируем в сегменты
    const segments = [];
    let i = 0;
    while (i < profile.length) {
      const p = profile[i];
      if (p.type === 'break') {
        segments.push({ start: p.pos, end: p.pos, type: 'break', thickness: 0 });
        i++;
        continue;
      }

      let j = i;
      while (j < profile.length && profile[j].type !== 'break') {
        const dThickness = Math.abs(profile[j].thickness - p.thickness);
        if (dThickness > thicknessThreshold * 2) break;
        j++;
      }

      const segStart = profile[i].pos;
      const segEnd = profile[j - 1].pos;
      const avgThickness = profile.slice(i, j).reduce((sum, p) => sum + p.thickness, 0) / (j - i);

      let segType = 'normal';
      if (avgThickness > typicalThickness * 1.5) {
        segType = 'arrow';
      } else if (avgThickness < typicalThickness * 0.7) {
        segType = 'thin';
      }

      segments.push({
        start: segStart,
        end: segEnd,
        type: segType,
        thickness: Math.round(avgThickness),
        typicalThickness: typicalThickness
      });

      i = j;
    }

    // Объединяем соседние arrow-сегменты в одну стрелку
    const arrows = [];
    const legs = [];
    const body = [];

    let i2 = 0;
    while (i2 < segments.length) {
      const seg = segments[i2];
      const prevSeg = i2 > 0 ? segments[i2 - 1] : null;
      const nextSeg = i2 + 1 < segments.length ? segments[i2 + 1] : null;

      if (seg.type === 'arrow') {
        // Собираем все соседние arrow-сегменты в одну стрелку
        let arrowStart = seg.start;
        let arrowEnd = seg.end;
        let maxThickness = seg.thickness;
        let j2 = i2 + 1;
        while (j2 < segments.length && segments[j2].type === 'arrow') {
          arrowEnd = segments[j2].end;
          if (segments[j2].thickness > maxThickness) maxThickness = segments[j2].thickness;
          j2++;
        }

        // Проверяем, есть ли пересечение рядом (сегмент толще типичного на 30%+)
        const hasIntersection = (prevSeg && prevSeg.thickness > typicalThickness * 1.3) ||
                                (j2 < segments.length && segments[j2].thickness > typicalThickness * 1.3);
        
        if (hasIntersection) {
          // Определяем направление: острие у пересечения
          const tipPos = (prevSeg && prevSeg.thickness > typicalThickness * 2) ? arrowStart : arrowEnd;
          arrows.push({
            start: arrowStart,
            end: arrowEnd,
            tipPos: tipPos,
            maxThickness: maxThickness,
            typicalThickness: typicalThickness
          });
        } else {
          // Не стрелка — ножка
          legs.push({
            start: arrowStart,
            end: arrowEnd,
            thickness: maxThickness,
            typicalThickness: typicalThickness
          });
        }
        i2 = j2;
      } else if (seg.type === 'normal' || seg.type === 'thin') {
        body.push({ start: seg.start, end: seg.end, thickness: seg.thickness });
        i2++;
      } else {
        i2++;
      }
    }

    return {
      profile,
      segments,
      arrows,
      legs,
      body,
      typicalThickness,
      startX: direction === 'horizontal' ? x - profile.filter(p => p.pos < 0).length : x,
      startY: direction === 'vertical' ? y - profile.filter(p => p.pos < 0).length : y
    };
  }

  function removeMarking(imageData, options) {
    options = options || {};
    const axisBand = options.axisBand || 3;
    const minTextSize = options.minTextSize || 2;
    const maxTextSize = options.maxTextSize || 600;
    const maxAspectRatio = options.maxAspectRatio || 3;

    let src, w, h;
    if (imageData instanceof ImageData) {
      src = imageData.data; w = imageData.width; h = imageData.height;
    } else if (imageData.data) {
      src = imageData.data; w = imageData.width; h = imageData.height;
    } else {
      throw new Error('marking: нужен ImageData или объект {data, width, height}');
    }

    const gray = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2];
      gray[i] = (r * 0.299 + g * 0.587 + b * 0.114) < 160 ? 255 : 0;
    }

    const yAxis = Math.floor(h / 2);

    const axisRemoved = new Uint8Array(w * h);
    let axisPx = 0, keptVal = 0;
    for (let x = 0; x < w; x++) {
      let hasAbove = false, hasBelow = false;
      const yTopProbe = yAxis - axisBand - 1;
      const yBotProbe = yAxis + axisBand + 1;
      if (yTopProbe >= 0 && gray[yTopProbe * w + x]) hasAbove = true;
      if (yBotProbe < h && gray[yBotProbe * w + x]) hasBelow = true;
      const isThick = hasAbove || hasBelow;

      for (let y = yAxis - axisBand; y <= yAxis + axisBand; y++) {
        if (y < 0 || y >= h) continue;
        const i = y * w + x;
        if (gray[i]) {
          if (isThick) { keptVal++; }
          else { axisRemoved[i] = 255; gray[i] = 0; axisPx++; }
        }
      }
    }

    const labels = new Int32Array(w * h);
    const stats = [];
    let label = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (gray[i] && !labels[i]) {
          label++;
          let minX = x, maxX = x, minY = y, maxY = y, area = 0;
          const stack = [i];
          while (stack.length) {
            const idx = stack.pop();
            if (labels[idx]) continue;
            labels[idx] = label;
            area++;
            const cx = idx % w, cy = Math.floor(idx / w);
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
            if (cx > 0 && gray[idx - 1] && !labels[idx - 1]) stack.push(idx - 1);
            if (cx < w - 1 && gray[idx + 1] && !labels[idx + 1]) stack.push(idx + 1);
            if (cy > 0 && gray[idx - w] && !labels[idx - w]) stack.push(idx - w);
            if (cy < h - 1 && gray[idx + w] && !labels[idx + w]) stack.push(idx + w);
          }
          stats.push({ area, minX, maxX, minY, maxY });
        }
      }
    }

    const textRemoved = new Uint8Array(w * h);
    let textPx = 0, textBlobs = 0;
    for (let i = 0; i < stats.length; i++) {
      const s = stats[i];
      const bw = s.maxX - s.minX + 1;
      const bh = s.maxY - s.minY + 1;
      const aspect = Math.max(bw, bh) / Math.min(bw, bh);
      if (s.area >= minTextSize && s.area <= maxTextSize && aspect < maxAspectRatio) {
        textBlobs++;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (labels[idx] === i + 1) {
              textRemoved[idx] = 255;
              gray[idx] = 0;
              textPx++;
            }
          }
        }
      }
    }

    const clean = new Uint8ClampedArray(src);
    for (let i = 0; i < w * h; i++) {
      if (axisRemoved[i] || textRemoved[i]) {
        clean[i * 4] = 255; clean[i * 4 + 1] = 255;
        clean[i * 4 + 2] = 255; clean[i * 4 + 3] = 255;
      }
    }

    const removed = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      removed[i] = (axisRemoved[i] || textRemoved[i]) ? 255 : 0;
    }

    return {
      clean, removed,
      stats: { axisPx, textPx, textBlobs, width: w, height: h, keptVal }
    };
  }

  return { VERSION, detectLines, analyzeLineAt, removeMarking };
})();
