// marking.js — удаление разметки с чертежа
//
// Модуль вынесен из lib/mask.js (шаг 4). Цель: убрать все линии и надписи,
// не относящиеся к телу детали, ДО квадрант-фильтра.
//
// API:
//   detectLines(imageData, options) → { horizontal, vertical, width, height }
//     Находит длинные горизонтальные и вертикальные прямые.
//   removeMarking(imageData, options) → { clean, removed, stats }
//     Удаляет штрихпунктирную ось (не трогая контур) и текстовые блобы.

window.Marking = (function () {
  'use strict';

  // ===== утилиты =====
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

  // ===== шаг 2.1: детекция длинных прямых =====
  //
  // Для каждой строки ищем непрерывные прогоны тёмных пикселей.
  // Если длина прогона >= minRunRatio * width — это горизонтальная прямая.
  // Аналогично для столбцов и вертикалей.
  //
  // options:
  //   minRunRatio — минимальная доля длины прямой от размера изображения
  //                 (по умолчанию 0.25, т.е. 25% ширины/высоты)
  //   maxGap      — допуск разрыва в прогоне, px (по умолчанию 2)
  //
  // Возвращает:
  //   horizontal: [{ y, xStart, xEnd, length }]
  //   vertical:   [{ x, yStart, yEnd, length }]
  function detectLines(imageData, options) {
    options = options || {};
    const minRunRatio = options.minRunRatio !== undefined ? options.minRunRatio : 0.25;
    const maxGap = options.maxGap !== undefined ? options.maxGap : 2;

    const { gray, w, h } = toGray(imageData);
    const minRunH = Math.max(20, Math.round(minRunRatio * w));
    const minRunV = Math.max(20, Math.round(minRunRatio * h));

    const horizontal = [];
    // Горизонтали: идём по строкам, в каждой ищем прогоны
    for (let y = 0; y < h; y++) {
      let runStart = -1, gapCount = 0;
      for (let x = 0; x <= w; x++) {
        const dark = x < w && gray[y * w + x];
        if (dark) {
          if (runStart < 0) runStart = x;
          gapCount = 0;
        } else if (runStart >= 0) {
          // белый пиксель: если разрыв <= maxGap, продолжаем прогон
          gapCount++;
          if (gapCount > maxGap) {
            const runLen = x - gapCount - runStart + 1;
            if (runLen >= minRunH) {
              horizontal.push({ y, xStart: runStart, xEnd: x - gapCount, length: runLen });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    const vertical = [];
    // Вертикали: идём по столбцам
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
            if (runLen >= minRunV) {
              vertical.push({ x, yStart: runStart, yEnd: y - gapCount, length: runLen });
            }
            runStart = -1; gapCount = 0;
          }
        }
      }
    }

    // Схлопываем соседние строки/столбцы с одинаковыми координатами
    // (толстая линия даёт несколько параллельных прогонов)
    const mergedH = mergeParallel(horizontal, 'y', 'xStart', 'xEnd', 3);
    const mergedV = mergeParallel(vertical, 'x', 'yStart', 'yEnd', 3);

    return { horizontal: mergedH, vertical: mergedV, width: w, height: h };
  }

  // Слияние параллельных прямых, лежащих в пределах tol пикселей
  function mergeParallel(lines, coordKey, startKey, endKey, tol) {
    if (!lines.length) return lines;
    const sorted = lines.slice().sort((a, b) => a[coordKey] - b[coordKey]);
    const out = [];
    let cur = { ...sorted[0] };
    for (let i = 1; i < sorted.length; i++) {
      const ln = sorted[i];
      // Если координата близка и прогон пересекается по диапазону — сливаем
      const overlap = Math.min(cur[endKey], ln[endKey]) - Math.max(cur[startKey], ln[startKey]);
      if (Math.abs(ln[coordKey] - cur[coordKey]) <= tol && overlap > 0) {
        cur[coordKey] = Math.round((cur[coordKey] + ln[coordKey]) / 2);
        cur[startKey] = Math.min(cur[startKey], ln[startKey]);
        cur[endKey] = Math.max(cur[endKey], ln[endKey]);
        cur.length = cur[endKey] - cur[startKey] + 1;
      } else {
        out.push(cur);
        cur = { ...ln };
      }
    }
    out.push(cur);
    return out;
  }

  // ===== удаление разметки (шаг 4 из mask.js, исправленный) =====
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

    // Удаление штрихпунктирной оси — только там, где нет толстой линии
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

    // Удаление текстовых блобов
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
