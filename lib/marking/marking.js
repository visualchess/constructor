// marking.js — удаление разметки с чертежа
//
// Модуль вынесен из lib/mask.js (шаг 4). Цель: убрать все линии и надписи,
// не относящиеся к телу детали, ДО квадрант-фильтра.
//
// API:
//   removeMarking(imageData, options) → { clean, removed, stats }
//
// imageData: Uint8ClampedArray (RGBA) или canvas/ImageData
// options:
//   axisBand — полоса вокруг оси для поиска штрихпунктира, px (по умолчанию 3)
//   minTextSize — минимальный размер текстового блоба, px² (по умолчанию 2)
//   maxTextSize — максимальный размер текстового блоба, px² (по умолчанию 600)
//   maxAspectRatio — максимальное соотношение сторон текстового блоба (по умолчанию 3)
//
// Возвращает:
//   clean — Uint8ClampedArray (RGBA) без разметки
//   removed — Uint8Array (1 канал), где 255 = удалённый пиксель
//   stats — { axisPx, textPx, textBlobs }

window.Marking = (function () {
  'use strict';

  function removeMarking(imageData, options) {
    options = options || {};
    const axisBand = options.axisBand || 3;
    const minTextSize = options.minTextSize || 2;
    const maxTextSize = options.maxTextSize || 600;
    const maxAspectRatio = options.maxAspectRatio || 3;

    // Нормализуем вход: если это canvas или ImageData, берём data
    let src, w, h;
    if (imageData instanceof ImageData) {
      src = imageData.data;
      w = imageData.width;
      h = imageData.height;
    } else if (imageData.data) {
      src = imageData.data;
      w = imageData.width;
      h = imageData.height;
    } else {
      src = imageData;
      // Если передан плоский массив, нужно знать размеры — ошибка
      throw new Error('marking: нужен ImageData или объект {data, width, height}');
    }

    // Бинаризация: тёмные пиксели = 255, светлые = 0
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2];
      gray[i] = (r * 0.299 + g * 0.587 + b * 0.114) < 160 ? 255 : 0;
    }

    // Поиск оси вращения (горизонтальная линия в середине изображения)
    // Упрощённо: считаем, что ось проходит через центр по y
    const yAxis = Math.floor(h / 2);

    // Удаление штрихпунктирной оси (полоса вокруг yAxis)
    const axisRemoved = new Uint8Array(w * h);
    let axisPx = 0;
    for (let x = 0; x < w; x++) {
      for (let y = yAxis - axisBand; y <= yAxis + axisBand; y++) {
        if (y < 0 || y >= h) continue;
        const i = y * w + x;
        if (gray[i]) {
          axisRemoved[i] = 255;
          gray[i] = 0;
          axisPx++;
        }
      }
    }

    // Удаление текстовых блобов (connected components малого размера)
    // Используем простой flood fill
    const labels = new Int32Array(w * h);
    const stats = []; // { area, x, y, w, h }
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
            // 4-связность
            if (cx > 0 && gray[idx - 1] && !labels[idx - 1]) stack.push(idx - 1);
            if (cx < w - 1 && gray[idx + 1] && !labels[idx + 1]) stack.push(idx + 1);
            if (cy > 0 && gray[idx - w] && !labels[idx - w]) stack.push(idx - w);
            if (cy < h - 1 && gray[idx + w] && !labels[idx + w]) stack.push(idx + w);
          }
          stats.push({ area, minX, maxX, minY, maxY });
        }
      }
    }

    // Фильтрация текстовых блобов
    const textRemoved = new Uint8Array(w * h);
    let textPx = 0, textBlobs = 0;
    for (let i = 0; i < stats.length; i++) {
      const s = stats[i];
      const bw = s.maxX - s.minX + 1;
      const bh = s.maxY - s.minY + 1;
      const aspect = Math.max(bw, bh) / Math.min(bw, bh);
      if (s.area >= minTextSize && s.area <= maxTextSize && aspect < maxAspectRatio) {
        // Это текст — удаляем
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

    // Собираем результат: clean = исходное изображение без разметки
    const clean = new Uint8ClampedArray(src);
    for (let i = 0; i < w * h; i++) {
      if (axisRemoved[i] || textRemoved[i]) {
        clean[i * 4] = 255;
        clean[i * 4 + 1] = 255;
        clean[i * 4 + 2] = 255;
        clean[i * 4 + 3] = 255;
      }
    }

    // removed = маска удалённых пикселей (1 канал)
    const removed = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      removed[i] = axisRemoved[i] || textRemoved[i] ? 255 : 0;
    }

    return {
      clean: clean,
      removed: removed,
      stats: {
        axisPx,
        textPx,
        textBlobs,
        width: w,
        height: h
      }
    };
  }

  return { removeMarking };
})();
