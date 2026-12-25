// marking.js — анализ линий чертежа
// v0.5.2 (25.12.2026 11:00)
//
// API:
//   VERSION
//   detectLines(imageData, options) → { lines, width, height }
//   analyzeLineAt(imageData, x, y, direction, options) → { profile, changes }
//   removeMarking(imageData, options) → { clean, removed, stats }

window.Marking = (function () {
  'use strict';

  const VERSION = '0.5.2 (25.12.2026 11:00)';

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

  // ===== Детекция линий =====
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

  // ===== Анализ линии в точке =====
  function analyzeLineAt(imageData, x, y, direction, options) {
    options = options || {};
    const thicknessThreshold = options.thicknessThreshold || 0.3;

    const { gray, w, h } = toGray(imageData);

    const profile = [];
    const changes = [];

    const dx = direction === 'horizontal' ? 1 : 0;
    const dy = direction === 'vertical' ? 1 : 0;
    const perpDx = direction === 'horizontal' ? 0 : 1;
    const perpDy = direction === 'horizontal' ? 1 : 0;

    let prevThickness = 0;
    let prevCenter = 0;
    let prevPos = -1;
    let inBreak = false;

    let px = x, py = y;
    let step = 0;
    const maxSteps = direction === 'horizontal' ? (w - x) : (h - y);

    while (step < maxSteps) {
      if (px < 0 || px >= w || py < 0 || py >= h) break;

      const isDark = gray[py * w + px] === 1;

      if (!isDark) {
        if (!inBreak && prevPos >= 0) {
          changes.push({
            pos: step,
            type: 'break',
            thicknessBefore: prevThickness,
            thicknessAfter: 0
          });
        }
        inBreak = true;
        px += dx; py += dy; step++;
        continue;
      }

      if (inBreak) {
        changes.push({
          pos: step,
          type: 'resume',
          thicknessBefore: 0,
          thicknessAfter: null
        });
        inBreak = false;
      }

      let leftHalf = 0;
      for (let offset = 1; offset <= 20; offset++) {
        const nx = px - perpDx * offset;
        const ny = py - perpDy * offset;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) break;
        if (gray[ny * w + nx]) leftHalf++;
        else break;
      }

      let rightHalf = 0;
      for (let offset = 1; offset <= 20; offset++) {
        const nx = px + perpDx * offset;
        const ny = py + perpDy * offset;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) break;
        if (gray[ny * w + nx]) rightHalf++;
        else break;
      }

      const thickness = leftHalf + rightHalf + 1;
      const center = rightHalf - leftHalf;

      profile.push({
        pos: step,
        thicknessLeft: leftHalf,
        thicknessRight: rightHalf,
        thickness: thickness,
        center: center
      });

      if (prevPos >= 0 && !inBreak) {
        const dThickness = Math.abs(thickness - prevThickness);
        const dCenter = Math.abs(center - prevCenter);

        if (dThickness > thicknessThreshold || dCenter > thicknessThreshold) {
          let changeType = 'thickness_change';

          const dLeft = Math.abs(leftHalf - (profile[profile.length - 2]?.thicknessLeft || 0));
          const dRight = Math.abs(rightHalf - (profile[profile.length - 2]?.thicknessRight || 0));
          if (dLeft > 1 && dRight > 1) {
            changeType = 'intersection';
          } else if (dThickness <= 2 && step - prevPos > 5) {
            changeType = 'arrow';
          } else if (dLeft > 1 || dRight > 1) {
            changeType = 'leg';
          }

          changes.push({
            pos: step,
            type: changeType,
            thicknessBefore: prevThickness,
            thicknessAfter: thickness,
            leftBefore: profile[profile.length - 2]?.thicknessLeft || 0,
            rightBefore: profile[profile.length - 2]?.thicknessRight || 0,
            leftAfter: leftHalf,
            rightAfter: rightHalf
          });
        }
      }

      prevThickness = thickness;
      prevCenter = center;
      prevPos = step;

      px += dx; py += dy; step++;
    }

    return { profile, changes };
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

  return { VERSION, detectLines, analyzeLineAt, removeMarking };
})();
