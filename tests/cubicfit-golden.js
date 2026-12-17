// Золотой тест ядра аппроксимации: фиксирует, что CubicFit на одном и том же
// контуре даёт ровно тот же результат, что демо C:\USR\Besier\fitCubicBezier.html
// при его настройках (допуск = σ, чистка выбросов, без стыковки касательных,
// без защиты от петель, хордизация 1.5, абс. предел 2 допуска).
//
// Запуск:  node tests/cubicfit-golden.js
//
// Тест намеренно не зависит от браузера и DOM — проверяется только ядро.

'use strict';

const path = require('path');
const fs = require('fs');

global.window = {};
require(path.join(__dirname, '..', 'lib', 'cubicfit.js'));

const data = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'contour-input.json'), 'utf8'));
const pts = data.boundary.map(([x, y]) => ({ x: x, y: y }));

const fit = global.window.CubicFit.fitCubicPolyline(pts, {
  tolFloor: 0.5,
  joinTangents: false,
  clean: true,
  chordThreshold: 1.5,
  absLimitFactor: 2,
  guard: false
});

// Эталон снят с демо на этом же файле: 23 сегмента, 6 хорд, MSE 0.524652,
// СКО 0.528691σ, 22 шага.
const expected = {
  points: 2510,
  nSegs: 23,
  nChords: 6,
  mse: 0.5246523353711166,
  sigmaRms: 0.5286913804124166,
  steps: 22,
  removed: 0
};

const got = {
  points: fit.stats.points,
  nSegs: fit.stats.nSegs,
  nChords: fit.stats.nChords,
  mse: fit.stats.mse,
  sigmaRms: fit.stats.sigmaRms,
  steps: fit.stats.steps,
  removed: fit.stats.removed
};

const close = (a, b) => Math.abs(a - b) <= 1e-9;
const checks = [
  ['точек', got.points, expected.points],
  ['сегментов', got.nSegs, expected.nSegs],
  ['хорд', got.nChords, expected.nChords],
  ['шагов', got.steps, expected.steps],
  ['выбросов', got.removed, expected.removed],
  ['MSE', got.mse, expected.mse],
  ['СКО, σ', got.sigmaRms, expected.sigmaRms]
];

let bad = 0;
for (const [name, a, b] of checks) {
  const ok = (typeof a === 'number' && typeof b === 'number' && !Number.isInteger(b))
    ? close(a, b) : a === b;
  if (!ok) bad++;
  console.log((ok ? 'OK   ' : 'FAIL ') + name + ': ' + a + (ok ? '' : ' (ожидалось ' + b + ')'));
}

if (bad) {
  console.error('\nЯдро разошлось с демо — перенос алгоритма сломан.');
  process.exitCode = 1;
} else {
  console.log('\nЯдро совпадает с демо на эталонном контуре.');
}
