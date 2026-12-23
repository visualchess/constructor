// marking.js — удаление разметки с чертежа
// v0.3.2 (23.12.2026)
//
// API:
//   detectLines(imageData, options) → { lines, width, height }
//     lines: [{ type, x1, y1, x2, y2, length, ends: {left, right} }]
//     type: 'horizontal' | 'vertical'
//     ends: { free: bool, arrow: bool, leg: bool }
//   removeMarking(imageData, options) → { clean, removed, stats }

window.Marking = (function () {
  'use strict';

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

  // ===== Детекция линий с классификацией концов =====
  function detectLines(imageData, options) {
    options = options || {};
    const minRunRatio = options.minRunRatio !== undefined ? options.minRunRatio : 0.04;
    const maxGap = options.maxGap !== undefined ? options.maxGap : 2;
    const freeEndRatio = options.freeEndRatio !== undefined ? options.freeEndRatio : 0.005;
    const arrowThickness = options.arrowThickness !== undefined ? options.arrowThickness : 3;
    const legLength = options.legLength !== undefined ? options.legLength : 10;

    const { gray, w, h } = toGray(imageData);
    const minRunHV = Math.max(10, Math.round(minRunRatio * Math.min(w, h)));
    const freeEndPx = Math.max(3, Math.round(freeEndRatio * Math.min(w, h)));

    const lines = [];

    // Горизонтали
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
              const xEnd = x - gapCount;
              const leftEnd = classifyEnd(gray, w, h, runStart, y, 'left', freeEndPx, arrowThickness, legLength);
              const rightEnd = classifyEnd(gray, w, h, xEnd, y, 'right', freeEndPx, arrowThickness, legLength);
              lines.push({
                type: 'horizontal',
                x1: runStart, y1: y, x2: xEnd, y2: y,
                length: runLen,
                ends: { left: leftEnd, right: rightEnd }
              });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    // Вертикали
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
              const yEnd = y - gapCount;
              const topEnd = classifyEnd(gray, w, h, x, runStart, 'top', freeEndPx, arrowThickness, legLength);
              const bottomEnd = classifyEnd(gray, w, h, x, yEnd, 'bottom', freeEndPx, arrowThickness, legLength);
              lines.push({
                type: 'vertical',
                x1: x, y1: runStart, x2: x, y2: yEnd,
                length: runLen,
                ends: { top: topEnd, bottom: bottomEnd }
              });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    const merged = mergeParallel(lines);
    return { lines: merged, width: w, height: h };
  }

  // Классификация конца линии
  // Приоритет: свободный конец > ножка > стрелка > обычная
  function classifyEnd(gray, w, h, x, y, direction, freeEndPx, arrowThickness, legLength) {
    const result = { free: false, arrow: false, leg: false };

    if (direction === 'left' || direction === 'right') {
      const inward = direction === 'left' ? 1 : -1;
      const outward = -inward;

      // 1. Свободный конец: в конусе ±60° наружу на расстоянии 5-15px нет пикселей
      let freeCone = true;
      for (let dist = 5; dist <= 15 && freeCone; dist++) {
        const angleSpread = Math.round(dist * 0.6); // ±60°
        for (let dy = -angleSpread; dy <= angleSpread && freeCone; dy++) {
          const nx = x + outward * dist;
          const ny = y + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && gray[ny * w + nx]) {
            freeCone = false;
          }
        }
      }
      if (freeCone) result.free = true;

      // 2. Стрелка: треугольник внутрь линии длиной arrowThickness (10-15px)
      // Проверяем: на расстоянии 5-15px внутри линии есть пиксели ВЫШЕ и НИЖЕ
      let hasArrow = false;
      for (let dist = 5; dist <= Math.min(15, arrowThickness); dist++) {
        const nx = x + inward * dist;
        if (nx < 0 || nx >= w) continue;
        const spread = Math.round(dist * 0.5); // треугольник расширяется
        if (y - spread >= 0 && gray[(y - spread) * w + nx]) hasArrow = true;
        if (y + spread < h && gray[(y + spread) * w + nx]) hasArrow = true;
      }
      if (hasArrow) result.arrow = true;

      // 3. Ножка: короткий перпендикулярный штрих (5-15px), который НЕ продолжается
      let hasLeg = false;
      let legUp = 0, legDown = 0;
      for (let offset = 1; offset <= 15; offset++) {
        if (y - offset >= 0 && gray[(y - offset) * w + x]) legUp++;
        else break;
      }
      for (let offset = 1; offset <= 15; offset++) {
        if (y + offset < h && gray[(y + offset) * w + x]) legDown++;
        else break;
      }
      // Ножка: перпендикуляр 5-15px, но не больше
      if ((legUp >= 5 && legUp <= 15) || (legDown >= 5 && legDown <= 15)) {
        hasLeg = true;
      }
      if (hasLeg) result.leg = true;

    } else {
      const inward = direction === 'top' ? 1 : -1;
      const outward = -inward;

      // 1. Свободный конец
      let freeCone = true;
      for (let dist = 5; dist <= 15 && freeCone; dist++) {
        const angleSpread = Math.round(dist * 0.6);
        for (let dx = -angleSpread; dx <= angleSpread && freeCone; dx++) {
          const nx = x + dx;
          const ny = y + outward * dist;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && gray[ny * w + nx]) {
            freeCone = false;
          }
        }
      }
      if (freeCone) result.free = true;

      // 2. Стрелка
      let hasArrow = false;
      for (let dist = 5; dist <= Math.min(15, arrowThickness); dist++) {
        const ny = y + inward * dist;
        if (ny < 0 || ny >= h) continue;
        const spread = Math.round(dist * 0.5);
        if (x - spread >= 0 && gray[ny * w + (x - spread)]) hasArrow = true;
        if (x + spread < w && gray[ny * w + (x + spread)]) hasArrow = true;
      }
      if (hasArrow) result.arrow = true;

      // 3. Ножка
      let hasLeg = false;
      let legLeft = 0, legRight = 0;
      for (let offset = 1; offset <= 15; offset++) {
        if (x - offset >= 0 && gray[y * w + (x - offset)]) legLeft++;
        else break;
      }
      for (let offset = 1; offset <= 15; offset++) {
        if (x + offset < w && gray[y * w + (x + offset)]) legRight++;
        else break;
      }
      if ((legLeft >= 5 && legLeft <= 15) || (legRight >= 5 && legRight <= 15)) {
        hasLeg = true;
      }
      if (hasLeg) result.leg = true;
    }

    return result;
  }

  function mergeParallel(lines) {
    if (!lines.length) return lines;
    const grouped = {};
    for (const ln of lines) {
      const key = ln.type + '_' + (ln.type === 'horizontal' ? ln.y1 : ln.x1);
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(ln);
    }
    const out = [];
    for (const key in grouped) {
      const group = grouped[key];
      if (group.length === 1) {
        out.push(group[0]);
      } else {
        const sorted = group.sort((a, b) => a.length - b.length);
        const merged = { ...sorted[sorted.length - 1] };
        for (let i = 0; i < sorted.length - 1; i++) {
          const ln = sorted[i];
          if (ln.type === 'horizontal') {
            merged.x1 = Math.min(merged.x1, ln.x1);
            merged.x2 = Math.max(merged.x2, ln.x2);
          } else {
            merged.y1 = Math.min(merged.y1, ln.y1);
            merged.y2 = Math.max(merged.y2, ln.y2);
          }
          merged.length = ln.type === 'horizontal' ? merged.x2 - merged.x1 : merged.y2 - merged.y1;
        }
        out.push(merged);
      }
    }
    return out;
  }

  // ===== Удаление разметки =====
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

  return { detectLines, removeMarking };
})();
