// state.js — СОСТОЯНИЕ ПРИЛОЖЕНИЯ
// Глобальные переменные общие для всех модулей (без import/export).

let type = 'rev';          // 'rev' | 'loft'
let selIdx = -1;           // выбранная точка контура
let dragIdx = -1;          // точка, которую тащат мышью
let uid = 0;               // счётчик id точек

// Деталь: тело вращения
const rev = {
  name: 'Новая деталь',
  L: 1.6,                  // длина, м
  R: 0.6,                  // макс. радиус, м
  sym: true,               // зеркальная по длине
  origin: 'edge',          // отсчёт Z: 'edge' | 'center'
  pts: [],                 // [{ z, r, id }]
  flags: {},               // явные (ручные) флажки сегментов
  flagsAuto: {},           // авто-выбранные оптимизатором флажки
  ctrl: {}                 // направляющие точки Безье по ключу сегмента
};

// Чертёж на холсте
const img = {
  obj: null,               // HTMLImageElement (рабочая, возможно upscale)
  url: null,               // dataURL рабочего изображения
  scale: 1,                // масштаб исходник → рабочее изображение
  srcW: 0, srcH: 0,        // размер исходного файла до upscale
  name: '',                // имя файла
  cal: null,               // применённая калибровка
                           // { ix1,iy1,ix2,iy2, z1,r1, len, ok }
  draft: null,             // черновик калибровки
                           // { pts:[{ix,iy}], phase, refineIdx }
                           // phase: 'set1' | 'set2' | 'done' | 'refine'
  calibMode: false,
  opacity: 0.5,
  show: true,
  off: { z: 0, r: 0 },     // ручной сдвиг (зарезервировано, всегда 0)
  cur: null,               // мишень в пикселях картинки { ix, iy }
  freeze: null             // заморозка лупы { ax,ay,srcW,srcH, mx,my, lx,ly }
};

let pendingImg = null;     // картинка, ожидающая подтверждения в модалке
let pendingAxis = null;    // калибровочные точки, ожидающие решения об оси
let showCoordArrows = true; // пунктирные стрелки у подписи координат (вид)
let lastMouseZ = null, lastMouseR = null; // последняя позиция мыши в координатах детали (м)
let dbgRemovedColor = '#ff9aa2'; // удаляемые точки (низ слоя)
let dbgAddedColor = '#00e676';   // добавляемые точки (верх слоя)
let dbgPointWidth = 3;           // толщина точек на шагах, px
let showStepPolyline = false;    // соединять опорные точки шага 7 линией
let cfg3dBg = '#111111';         // фон 3D-окна
let cfg3dGrid = '#444444';       // цвет решётки 3D
let cfg3dSurface = '#9a9a9a';    // цвет поверхности модели
let cfg3dProjColor = '#00e676';  // цвет всех проекций
let cfg3dGap = 0.05;             // зазор между плоскостями коробки, м
let cfg3dGridWidth = 1;          // жирность линий сетки, px
let cfg3dProjWidth = 2;          // жирность линий проекций, px
let cfgProjXY = false, cfgProjXZ = false, cfgProjYZ = false; // проекции модели
let configCalibration = null;    // результаты авто-проверки калибровки в config.json
