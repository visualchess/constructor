// ui.js — ВВОД, ПАНЕЛЬ, ИМПОРТ/ВСТАВКА, СПИСОК ТОЧЕК, ТОЧКА ЗАПУСКА

function renderPts() {
  const box = document.getElementById('ptsBox');
  box.innerHTML = '';
  rev.pts.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'pt-row' + (i === selIdx ? ' sel' : '');
    row.onclick = e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
      selIdx = i; renderSVG(); renderPts();
    };
    const num = document.createElement('span');
    num.className = 'num'; num.textContent = i + 1;
    const zIn = document.createElement('input'); zIn.type = 'number'; zIn.step = '0.001';
    zIn.value = (rev.origin === 'center' ? p.z - rev.L/2 : p.z).toFixed(3);
    zIn.oninput = () => {
      const v = parseFloat(zIn.value); if (isNaN(v)) return;
      p.z = clamp(rev.origin === 'center' ? v + rev.L/2 : v, 0, zLimit());
      renderSVG(); rebuild3D();
    };
    const rIn = document.createElement('input'); rIn.type = 'number'; rIn.step = '0.001';
    rIn.value = p.r.toFixed(3);
    rIn.oninput = () => {
      const v = parseFloat(rIn.value); if (isNaN(v)) return;
      p.r = clamp(v, 0, rev.R);
      renderSVG(); rebuild3D();
    };
    const del = document.createElement('button'); del.textContent = '×';
    del.onclick = () => { rev.pts.splice(i, 1); selIdx = -1;
                          renderSVG(); renderPts(); rebuild3D(); };
    row.append(num, zIn, rIn, del);
    box.appendChild(row);
  });

  const cnt = document.getElementById('ptsCount');
  if (cnt) cnt.textContent = '(' + rev.pts.length + ')';
  const summary = document.getElementById('ptsSummary');
  if (summary) summary.textContent = 'Точек: ' + rev.pts.length;
  updatePtsPreview();
}

// ===== ОКНО ТОЧЕК КОНТУРА И ЭКСПОРТ =====
function ptsExportText(format) {
  const pts = rev.pts;
  if (format === 'csv') {
    let s = 'z,r\n';
    pts.forEach(p => { s += p.z.toFixed(6) + ',' + p.r.toFixed(6) + '\n'; });
    return s;
  }
  if (format === 'svg') {
    const loop = buildLoop();
    if (!loop.length) return '<!-- Контур пуст -->\n';
    let d = 'M ' + loop[0].z.toFixed(6) + ' ' + (-loop[0].r).toFixed(6);
    for (let i = 0; i < loop.length; i++) {
      const seg = segInfo(loop, loop.length, i);
      const b = loop[(i + 1) % loop.length];
      if (seg.flag) {
        d += ' C ' + seg.c1.z.toFixed(6) + ' ' + (-seg.c1.r).toFixed(6) +
             ' ' + seg.c2.z.toFixed(6) + ' ' + (-seg.c2.r).toFixed(6) +
             ' ' + b.z.toFixed(6) + ' ' + (-b.r).toFixed(6);
      } else {
        d += ' L ' + b.z.toFixed(6) + ' ' + (-b.r).toFixed(6);
      }
    }
    d += ' Z';
    return '<!-- Профиль тела вращения; z и r в метрах; ось Y инвертирована для SVG -->\n' +
      '<path d="' + d + '" fill="none" stroke="black" stroke-width="0.005" />\n';
  }
  let s = '# Точки контура (z, r), метры\n';
  pts.forEach((p, i) => {
    s += (i + 1) + '\t' + p.z.toFixed(6) + '\t' + p.r.toFixed(6) + '\n';
  });
  return s;
}

function ptsFileName(format) {
  const base = 'profile-' + new Date().toISOString().slice(0, 10);
  return base + (format === 'csv' ? '.csv' : format === 'svg' ? '.svg' : '.txt');
}

function ptsMime(format) {
  if (format === 'csv') return 'text/csv;charset=utf-8';
  if (format === 'svg') return 'image/svg+xml;charset=utf-8';
  return 'text/plain;charset=utf-8';
}

function updatePtsPreview() {
  const modal = document.getElementById('ptsModal');
  if (!modal || modal.style.display !== 'flex') return;
  const format = document.getElementById('ptsFormat').value;
  const ta = document.getElementById('ptsPreview');
  if (ta) ta.value = ptsExportText(format);
}

function openPtsModal() {
  const modal = document.getElementById('ptsModal');
  if (!modal) return;
  modal.style.display = 'flex';
  renderPts();
  updatePtsPreview();
  const ta = document.getElementById('ptsPreview');
  if (ta) { ta.focus(); ta.select(); }
}

function closePtsModal() {
  const modal = document.getElementById('ptsModal');
  if (modal) modal.style.display = 'none';
}

function initPtsModal() {
  const modal = document.getElementById('ptsModal');
  if (!modal) return;
  document.getElementById('ptsClose').onclick = closePtsModal;
  document.getElementById('ptsFormat').onchange = updatePtsPreview;
  document.getElementById('ptsCopy').onclick = () => {
    const format = document.getElementById('ptsFormat').value;
    const text = ptsExportText(format);
    const done = () => { calStatus.textContent = 'Профиль скопирован в буфер обмена.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(done);
    } else {
      const ta = document.getElementById('ptsPreview');
      ta.select(); document.execCommand('copy'); done();
    }
  };
  document.getElementById('ptsSave').onclick = () => {
    const format = document.getElementById('ptsFormat').value;
    const blob = new Blob([ptsExportText(format)], { type: ptsMime(format) });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ptsFileName(format);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const drag = document.getElementById('ptsDrag');
  drag.ondragstart = e => {
    const format = document.getElementById('ptsFormat').value;
    const text = ptsExportText(format);
    const file = new File([text], ptsFileName(format), { type: ptsMime(format) });
    try {
      e.dataTransfer.clearData();
      e.dataTransfer.items.add(file);
    } catch (err) { /* ниже добавим text/plain */ }
    try { e.dataTransfer.setData('text/plain', text); } catch (err) {}
    e.dataTransfer.effectAllowed = 'copy';
  };
  document.getElementById('ptsClear').onclick = () => {
    if (!confirm('Очистить все точки контура?')) return;
    rev.pts = []; rev.flags = {}; rev.flagsAuto = {}; rev.ctrl = {}; selIdx = -1;
    renderSVG(); renderPts(); rebuild3D();
    updatePtsPreview();
  };
  modal.addEventListener('mousedown', e => {
    if (e.target === modal) closePtsModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.style.display === 'flex') {
      e.preventDefault(); closePtsModal();
    }
  });
}

// ===== ЗАГРУЗКА КАРТИНКИ =====
function requestConfirm(dataUrl, name, extra) {
  pendingImg = Object.assign({ url:dataUrl, name:name }, extra || {});
  document.getElementById('confirmImg').src = dataUrl;
  document.getElementById('confirmModal').style.display = 'flex';
  document.getElementById('btnConfirm').focus();
}

function updateImgInfo() {
  const el = document.getElementById('imgInfo');
  if (!el) return;
  if (!img.obj || !img.obj.naturalWidth) { el.textContent = 'Файл: —'; return; }
  const sw = img.srcW || img.obj.naturalWidth;
  const sh = img.srcH || img.obj.naturalHeight;
  el.textContent = 'Файл: ' + (img.name || '—') +
    ' | ' + sw + '×' + sh + ' → ' + img.obj.naturalWidth + '×' + img.obj.naturalHeight +
    ' | ×' + (img.scale || 1).toFixed(3);
}

// Приводим изображение к эталонной ширине M4_REF_W. Калибровка масштабируется
// отдельно через m4ScaleCalibration().
function makeWorkImage(im, done) {
  const refW = (typeof M4_REF_W !== 'undefined') ? M4_REF_W : 3380;
  const srcW = im.naturalWidth, srcH = im.naturalHeight;
  if (srcW >= refW || !srcW) { done(im, im.src, 1, srcW, srcH); return; }
  const s = refW / srcW;
  const cv = document.createElement('canvas');
  cv.width = refW;
  cv.height = Math.round(srcH * s);
  cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
  const url = cv.toDataURL('image/png');
  const work = new Image();
  work.onload = () => done(work, url, s, srcW, srcH);
  work.src = url;
}

function m4ScaleCalibration(cal, s) {
  if (!cal || !cal.ok || s === 1) return cal;
  return {
    ix1: cal.ix1 * s, iy1: cal.iy1 * s,
    ix2: cal.ix2 * s, iy2: cal.iy2 * s,
    z1: cal.z1, r1: cal.r1, len: cal.len, ok: cal.ok
  };
}

function applyPending() {
  if (!pendingImg) return;
  const p = pendingImg; pendingImg = null;
  const im = new Image();
  im.onload = () => {
    makeWorkImage(im, (workIm, workUrl, scale, srcW, srcH) => {
      img.obj = workIm; img.url = workUrl; img.name = p.name;
      img.scale = scale; img.srcW = srcW; img.srcH = srcH;
      img.cal = (p.cal && p.cal.ok) ? m4ScaleCalibration(p.cal, scale) : null;
      img.draft = null; img.off = { z:0, r:0 };
      img.calibMode = false; svg.classList.remove('calib-mode');
      btnCal.textContent = 'Калибровка: 2 клика по чертежу';
      btnCalApply.style.display = 'none';
      btnAutoPt.style.display = 'none';
      if (p.calLen) {
        const cl = document.getElementById('calLen');
        if (cl) cl.value = p.calLen;
      }
      if (p.rev) {
        if (p.rev.L) rev.L = p.rev.L;
        if (p.rev.R) rev.R = p.rev.R;
        if (typeof p.rev.sym === 'boolean') rev.sym = p.rev.sym;
        if (p.rev.origin) rev.origin = p.rev.origin;
        const sym = document.getElementById('inSym');
        if (sym) sym.checked = rev.sym;
        document.querySelectorAll('input[name=origin]').forEach(r => {
          if (r.value === rev.origin) r.checked = true;
        });
      }
      if (trace) { trace = null; traceSvg.style.display = 'none';
        loupe.classList.remove('trace'); loupe.style.display = 'none';
        if (btnTrace) btnTrace.textContent = 'Авто-обводка контура'; }
      traceBans = [];
      calStatus.textContent = (scale !== 1
        ? 'Upscale ×' + scale.toFixed(3) + ': ' + srcW + '×' + srcH + ' → ' +
          workIm.naturalWidth + '×' + workIm.naturalHeight + '. '
        : 'Загружено: ' + srcW + '×' + srcH + ' px. ') +
        (img.cal
          ? 'Калибровка: отрезок ' + img.cal.len + ' м, точки (' +
            Math.round(img.cal.ix1) + ',' + Math.round(img.cal.iy1) + ') — (' +
            Math.round(img.cal.ix2) + ',' + Math.round(img.cal.iy2) + ').'
          : 'Затем калибровка.');
      document.getElementById('imgCtl').style.display = 'block';
      updateImgInfo();
      addToHistory(p.url, p.name);
      sessionSave();
      document.getElementById('confirmModal').style.display = 'none';
      syncImgViewCtl();
      resetWorldView();
      renderSVG();
    });
  };
  im.src = p.url;
}

function loadFile(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = e => requestConfirm(e.target.result, file.name);
  reader.readAsDataURL(file);
}

// ===== КАЛИБРОВКА: JSON (ФАЙЛ + ДВЕ ТОЧКИ) =====
function calibrationJsonText() {
  const cl = document.getElementById('calLen');
  const obj = {
    format: 'constructor-calibration-v1',
    name: img.name || '',
    image: img.url || '',
    cal: img.cal ? JSON.parse(JSON.stringify(img.cal)) : null,
    calLen: cl ? cl.value : '2.18',
    rev: { L: rev.L, R: rev.R, sym: rev.sym, origin: rev.origin }
  };
  return JSON.stringify(obj, null, 2);
}

function calFileName() {
  return 'calibration-' + new Date().toISOString().slice(0, 10) + '.json';
}

function openCalModal() {
  const modal = document.getElementById('calModal');
  if (!modal) return;
  document.getElementById('calPreview').value = calibrationJsonText();
  modal.style.display = 'flex';
}

function closeCalModal() {
  const modal = document.getElementById('calModal');
  if (modal) modal.style.display = 'none';
}

function importCalibrationFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    let obj;
    try { obj = JSON.parse(e.target.result); }
    catch (err) {
      calStatus.textContent = 'Не удалось прочитать JSON калибровки: ' + err.message;
      return;
    }
    if (!obj || !obj.image || !obj.cal || !obj.cal.ok) {
      calStatus.textContent = 'В JSON нет изображения или готовой калибровки.';
      return;
    }
    requestConfirm(obj.image, obj.name || 'Калибровка', {
      cal: obj.cal,
      calLen: obj.calLen,
      rev: obj.rev
    });
  };
  reader.readAsText(file);
}

function ioCopyText(text, message) {
  const done = () => { if (calStatus && message) calStatus.textContent = message; };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(done);
  } else {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove(); done();
  }
}

function ioSaveText(text, filename, mime, message) {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (calStatus && message) calStatus.textContent = message;
}

function ioDragSetup(el, getText, filename, mime) {
  if (!el) return;
  el.ondragstart = e => {
    const text = getText();
    const file = new File([text], filename, { type: mime });
    try {
      e.dataTransfer.clearData();
      e.dataTransfer.items.add(file);
    } catch (err) {}
    try { e.dataTransfer.setData('text/plain', text); } catch (err) {}
    e.dataTransfer.effectAllowed = 'copy';
  };
}

function initCalModal() {
  const modal = document.getElementById('calModal');
  if (!modal) return;
  const be = document.getElementById('btnCalExport');
  const bi = document.getElementById('btnCalImport');
  const input = document.getElementById('calInput');
  if (be) be.onclick = openCalModal;
  if (bi && input) bi.onclick = () => input.click();
  if (input) input.onchange = e => {
    if (e.target.files.length) importCalibrationFile(e.target.files[0]);
    e.target.value = '';
  };
  const close = document.getElementById('calClose');
  if (close) close.onclick = closeCalModal;
  const copy = document.getElementById('calCopy');
  if (copy) copy.onclick = () => ioCopyText(calibrationJsonText(),
    'Калибровка скопирована в буфер обмена.');
  const save = document.getElementById('calSave');
  if (save) save.onclick = () => ioSaveText(calibrationJsonText(), calFileName(),
    'application/json;charset=utf-8', 'Калибровка сохранена в файл.');
  ioDragSetup(document.getElementById('calDrag'), calibrationJsonText, calFileName(),
    'application/json');
  modal.addEventListener('mousedown', e => {
    if (e.target === modal) closeCalModal();
  });
}

// ===== КОНФИГУРАЦИЯ ВКЛАДКИ «ВИД» (config.json) =====
function collectConfig() {
  const originEl = document.querySelector('input[name=origin]:checked');
  const get = id => document.getElementById(id);
  return {
    format: 'constructor-config-v1',
    view: {
      imgShow: get('imgShow') ? get('imgShow').checked : img.show,
      imgOpacity: get('imgOpacity') ? +get('imgOpacity').value / 100 : img.opacity,
      origin: originEl ? originEl.value : rev.origin,
      showCoordArrows: showCoordArrows,
      dbgRemovedColor: dbgRemovedColor,
      dbgAddedColor: dbgAddedColor,
      dbgPointWidth: dbgPointWidth,
      showStepPolyline: showStepPolyline,
      bg3d: cfg3dBg,
      grid3d: cfg3dGrid,
      surface3d: cfg3dSurface,
      projColor3d: cfg3dProjColor,
      gap3d: cfg3dGap,
      gridWidth3d: cfg3dGridWidth,
      projWidth3d: cfg3dProjWidth,
      projXY: cfgProjXY,
      projXZ: cfgProjXZ,
      projYZ: cfgProjYZ
    },
    calibration: configCalibration
  };
}

function applyConfig(obj, source) {
  if (!obj || !obj.view) return;
  //console.log('[CONFIG] applied from ' + (source || 'unknown'), obj.view);
  if (obj.calibration) configCalibration = obj.calibration;
  const v = obj.view;
  const get = id => document.getElementById(id);
  if (typeof v.imgShow === 'boolean') {
    img.show = v.imgShow;
    if (get('imgShow')) get('imgShow').checked = v.imgShow;
  }
  if (typeof v.imgOpacity === 'number') {
    img.opacity = Math.max(0.1, Math.min(1, v.imgOpacity));
    if (get('imgOpacity')) get('imgOpacity').value = Math.round(img.opacity * 100);
  }
  if (v.origin) {
    rev.origin = v.origin;
    document.querySelectorAll('input[name=origin]').forEach(r => {
      if (r.value === rev.origin) r.checked = true;
    });
  }
  if (typeof v.showCoordArrows === 'boolean') {
    showCoordArrows = v.showCoordArrows;
    if (get('showCoordArrows')) get('showCoordArrows').checked = showCoordArrows;
  }
  if (v.dbgRemovedColor) {
    dbgRemovedColor = v.dbgRemovedColor;
    if (get('dbgRemovedColor')) get('dbgRemovedColor').value = dbgRemovedColor;
  }
  if (v.dbgAddedColor) {
    dbgAddedColor = v.dbgAddedColor;
    if (get('dbgAddedColor')) get('dbgAddedColor').value = dbgAddedColor;
  }
  if (v.dbgPointWidth) {
    dbgPointWidth = Math.max(1, Math.min(40, parseInt(v.dbgPointWidth, 10) || 3));
    if (get('dbgPointWidth')) get('dbgPointWidth').value = dbgPointWidth;
  }
  if (typeof v.showStepPolyline === 'boolean') {
    showStepPolyline = v.showStepPolyline;
    if (get('showStepPolyline')) get('showStepPolyline').checked = showStepPolyline;
  }
  if (v.bg3d) {
    cfg3dBg = v.bg3d;
    if (get('bg3d')) get('bg3d').value = cfg3dBg;
  }
  if (v.grid3d) {
    cfg3dGrid = v.grid3d;
    if (get('grid3d')) get('grid3d').value = cfg3dGrid;
  }
  if (v.surface3d) {
    cfg3dSurface = v.surface3d;
    if (get('surface3d')) get('surface3d').value = cfg3dSurface;
  }
  if (v.projColor3d) {
    cfg3dProjColor = v.projColor3d;
    if (get('projColor3d')) get('projColor3d').value = cfg3dProjColor;
  }
  if (typeof v.gap3d === 'number') {
    cfg3dGap = Math.max(0, Math.min(1, v.gap3d));
    if (get('gap3d')) get('gap3d').value = cfg3dGap;
  }
  if (v.gridWidth3d) {
    cfg3dGridWidth = Math.max(1, Math.min(5, parseInt(v.gridWidth3d, 10) || 1));
    if (get('gridWidth3d')) get('gridWidth3d').value = cfg3dGridWidth;
  }
  if (v.projWidth3d) {
    cfg3dProjWidth = Math.max(1, Math.min(8, parseInt(v.projWidth3d, 10) || 2));
    if (get('projWidth3d')) get('projWidth3d').value = cfg3dProjWidth;
  }
  if (typeof v.projXY === 'boolean') {
    cfgProjXY = v.projXY;
    if (get('projXY')) get('projXY').checked = cfgProjXY;
  }
  if (typeof v.projXZ === 'boolean') {
    cfgProjXZ = v.projXZ;
    if (get('projXZ')) get('projXZ').checked = cfgProjXZ;
  }
  if (typeof v.projYZ === 'boolean') {
    cfgProjYZ = v.projYZ;
    if (get('projYZ')) get('projYZ').checked = cfgProjYZ;
  }
  syncImgViewCtl();
  renderSVG();
  if (typeof apply3DConfig === 'function') apply3DConfig();
  // Пересобираем 3D сразу, чтобы проекции и решётка приняли новые настройки.
  if (typeof rebuild3D === 'function') rebuild3D();
  if (typeof refreshMaskDraw === 'function') refreshMaskDraw();
  if (typeof renderPts === 'function') renderPts();
}

function configFileName() { return 'config.json'; }

function setConfigCalibration(rec) {
  configCalibration = rec;
  saveConfigLocal();
  saveConfigFile();
}

function saveConfigLocal() {
  try { localStorage.setItem('constructor-config', JSON.stringify(collectConfig())); }
  catch (e) {}
}

function loadConfigLocal() {
  try {
    const s = localStorage.getItem('constructor-config');
    if (s) applyConfig(JSON.parse(s), 'localStorage');
  } catch (e) {}
}

function saveConfigFile() {
  ioSaveText(JSON.stringify(collectConfig(), null, 2), configFileName(),
    'application/json;charset=utf-8', 'Конфигурация сохранена в config.json.');
}

function importConfigFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const obj = JSON.parse(e.target.result);
      applyConfig(obj, 'file:' + file.name);
      saveConfigLocal();
      calStatus.textContent = 'Конфигурация загружена из ' + file.name + '.';
    } catch (err) {
      calStatus.textContent = 'Не удалось прочитать config.json: ' + err.message;
    }
  };
  reader.readAsText(file);
}

function initConfig() {
  const save = document.getElementById('btnConfigSave');
  const load = document.getElementById('btnConfigLoad');
  const input = document.getElementById('configInput');
  if (save) save.onclick = saveConfigFile;
  if (load && input) load.onclick = () => input.click();
  if (input) input.onchange = e => {
    if (e.target.files.length) importConfigFile(e.target.files[0]);
    e.target.value = '';
  };
  const viewPage = document.querySelector('.left-page[data-page="view"]');
  if (viewPage) {
    viewPage.addEventListener('change', saveConfigLocal);
    viewPage.addEventListener('input', saveConfigLocal);
  }
  ['bg3d', 'grid3d', 'surface3d', 'projColor3d', 'gap3d',
    'gridWidth3d', 'projWidth3d', 'projXY', 'projXZ', 'projYZ'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const apply = () => {
      const val = id => { const e = document.getElementById(id); return e ? e.value : null; };
      cfg3dBg = val('bg3d') || cfg3dBg;
      cfg3dGrid = val('grid3d') || cfg3dGrid;
      cfg3dSurface = val('surface3d') || cfg3dSurface;
      cfg3dProjColor = val('projColor3d') || cfg3dProjColor;
      cfg3dGap = Math.max(0, Math.min(1, parseFloat(val('gap3d')) || 0));
      cfg3dGridWidth = Math.max(1, Math.min(5, parseInt(val('gridWidth3d'), 10) || 1));
      cfg3dProjWidth = Math.max(1, Math.min(8, parseInt(val('projWidth3d'), 10) || 2));
      const p = id => { const e = document.getElementById(id); return e ? e.checked : false; };
      cfgProjXY = p('projXY'); cfgProjXZ = p('projXZ'); cfgProjYZ = p('projYZ');
      if (typeof apply3DConfig === 'function') apply3DConfig();
      if (typeof rebuild3D === 'function') rebuild3D();
      saveConfigLocal();
    };
    el.addEventListener('input', apply);
    el.addEventListener('change', apply);
  });
  const apply3d = document.getElementById('btn3dApply');
  if (apply3d) apply3d.onclick = () => {
    const val = id => { const e = document.getElementById(id); return e ? e.value : null; };
    const chk = id => { const e = document.getElementById(id); return e ? e.checked : false; };
    cfg3dBg = val('bg3d') || cfg3dBg;
    cfg3dGrid = val('grid3d') || cfg3dGrid;
    cfg3dSurface = val('surface3d') || cfg3dSurface;
    cfg3dProjColor = val('projColor3d') || cfg3dProjColor;
    cfg3dGap = Math.max(0, Math.min(1, parseFloat(val('gap3d')) || 0));
    cfg3dGridWidth = Math.max(1, Math.min(5, parseInt(val('gridWidth3d'), 10) || 1));
    cfg3dProjWidth = Math.max(1, Math.min(8, parseInt(val('projWidth3d'), 10) || 2));
    cfgProjXY = chk('projXY'); cfgProjXZ = chk('projXZ'); cfgProjYZ = chk('projYZ');
    if (typeof apply3DConfig === 'function') apply3DConfig();
    if (typeof rebuild3D === 'function') rebuild3D();
    saveConfigLocal();
  };
  loadConfigLocal();
  fetch('config.json').then(r => {
    if (r.ok) return r.json();
    return null;
  }).then(obj => {
    if (obj && obj.view) { applyConfig(obj, 'config.json'); saveConfigLocal(); }
  }).catch(() => {});
}

// ===== ВЫВОД ТЕКУЩЕГО HTML =====
function htmlSnapshotText() {
  const sel = document.getElementById('htmlTarget');
  const target = sel ? sel.value : 'canvasWrap';
  let text;
  if (target === 'document') {
    text = document.documentElement.outerHTML;
  } else {
    const el = document.getElementById(target);
    if (!el) return '(слой не найден: ' + target + ')';
    text = (target === 'canvasWrap') ? el.innerHTML : el.outerHTML;
  }
  return text.replace(/></g, '>\n<');
}

function refreshHtmlPreview() {
  const ta = document.getElementById('htmlPreview');
  if (ta) ta.value = htmlSnapshotText();
}

function openHtmlModal() {
  const modal = document.getElementById('htmlModal');
  if (!modal) return;
  refreshHtmlPreview();
  modal.style.display = 'flex';
}

function closeHtmlModal() {
  const modal = document.getElementById('htmlModal');
  if (modal) modal.style.display = 'none';
}

function htmlFileName() {
  return 'debug-html-' + new Date().toISOString().slice(0, 10) + '.html';
}

function initHtmlModal() {
  const modal = document.getElementById('htmlModal');
  if (!modal) return;
  const btn = document.getElementById('btnHtmlDump');
  if (btn) btn.onclick = openHtmlModal;
  const refresh = document.getElementById('htmlRefresh');
  if (refresh) refresh.onclick = refreshHtmlPreview;
  const sel = document.getElementById('htmlTarget');
  if (sel) sel.onchange = refreshHtmlPreview;
  const close = document.getElementById('htmlClose');
  if (close) close.onclick = closeHtmlModal;
  const copy = document.getElementById('htmlCopy');
  if (copy) copy.onclick = () => ioCopyText(htmlSnapshotText(), 'HTML скопирован в буфер обмена.');
  const save = document.getElementById('htmlSave');
  if (save) save.onclick = () => ioSaveText(htmlSnapshotText(), htmlFileName(),
    'text/html;charset=utf-8', 'HTML сохранён в файл.');
  ioDragSetup(document.getElementById('htmlDrag'), htmlSnapshotText, htmlFileName(),
    'text/html');
  modal.addEventListener('mousedown', e => {
    if (e.target === modal) closeHtmlModal();
  });
}

// Вставка только по кнопке Paste — без Ctrl+V/Shift+Insert.
async function pasteFromClipboard() {
  if (!navigator.clipboard || !navigator.clipboard.read) {
    calStatus.textContent = 'Браузер не даёт прочитать буфер обмена. Используйте «Импорт…» или Drop.';
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      const ext = type.split('/')[1] || 'png';
      const file = new File([blob], 'clipboard.' + ext, { type });
      loadFile(file);
      return;
    }
    calStatus.textContent = 'В буфере обмена нет изображения.';
  } catch (err) {
    const msg = (err && err.message ? err.message : String(err)).replace(/\.$/, '');
    calStatus.textContent = 'Не удалось прочитать буфер обмена: ' + msg +
      '. Разрешите доступ или используйте «Импорт…»/Drop.';
  }
}

function syncImgViewCtl() {
  // Элементы управления всегда активны: настройки применяются и к уже
  // загруженному чертежу, и к тому, который будет вставлен позже.
  const sh = document.getElementById('imgShow');
  const op = document.getElementById('imgOpacity');
  if (sh) { sh.disabled = false; sh.checked = img.show; }
  if (op) {
    op.disabled = false;
    op.value = Math.round(img.opacity * 100);
  }
}

// ===== ПУНКТИРНЫЕ ПОДСКАЗКИ У ПОДПИСИ КООРДИНАТ =====
// Отдельный слой поверх всех остальных: его нельзя «закрыть» картинкой,
// маской или контуром, потому что он добавляется в canvasWrap последним.
function ensureCoordOverlay() {
  let ov = document.getElementById('coord-overlay');
  if (!ov) {
    ov = document.createElementNS(NS, 'svg');
    ov.id = 'coord-overlay';
    ov.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; ' +
      'pointer-events:none; z-index:25; display:block;';
    const g = document.createElementNS(NS, 'g');
    g.id = 'coordGuide';
    ov.appendChild(g);
    document.getElementById('canvasWrap').appendChild(ov);
  }
  if (M) {
    ov.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
    ov.setAttribute('preserveAspectRatio', 'none');
    const g = ov.querySelector('#coordGuide');
    if (g) g.setAttribute('transform', worldTransform());
  }
  return ov.querySelector('#coordGuide');
}

function clearCoordGuide() {
  const g = document.getElementById('coordGuide');
  if (g) g.style.display = 'none';
}

function updateCoordGuide(z, r) {
  const g = ensureCoordOverlay();
  if (!g) return;
  if (!showCoordArrows || !M || lastMouseZ == null) {
    g.style.display = 'none'; return;
  }
  g.style.display = '';
  while (g.firstChild) g.removeChild(g.firstChild);

  const sw = px => px / M.k;
  const color = '#0078d7';
  const halo = 'rgba(255,255,255,0.85)';
  const dash = sw(8) + ' ' + sw(5);
  const originZ = rev.origin === 'center' ? rev.L / 2 : 0;

  const defs = el('defs');
  const marker = el('marker', { id:'coordArrow', viewBox:'0 0 10 10',
    refX:8, refY:5, markerWidth:5, markerHeight:5, orient:'auto' });
  marker.appendChild(el('path', { d:'M 0 0 L 10 5 L 0 10 z', fill:color }));
  defs.appendChild(marker);
  g.appendChild(defs);

  function line(x1, y1, x2, y2, width, opacity, withArrow) {
    const a = { x1:x1, y1:y1, x2:x2, y2:y2,
      'stroke-dasharray':dash, 'stroke-linecap':'round' };
    // белая подложка, чтобы стрелки были видны на любом фоне
    g.appendChild(el('line', Object.assign({}, a, {
      stroke:halo, 'stroke-width':sw(width + 2.5), opacity:0.8 })));
    const attrs = Object.assign({}, a, {
      stroke:color, 'stroke-width':sw(width), opacity:opacity });
    if (withArrow) attrs['marker-end'] = 'url(#coordArrow)';
    g.appendChild(el('line', attrs));
  }

  // Средняя (осевая) линия
  line(X(0), Y(0), X(rev.L), Y(0), 1.6, 0.85, false);

  // Вертикальная «доставка» от точки до оси
  line(X(z), Y(r), X(z), Y(0), 2.2, 1, true);

  // Стрелка от выбранного начала отсчёта (край/центр) до точки
  if (Math.abs(z - originZ) > 1e-6)
    line(X(originZ), Y(r), X(z), Y(r), 2.2, 1, true);

  g.appendChild(el('circle', { cx:X(z), cy:Y(r), r:sw(3.5),
    fill:color, stroke:'#fff', 'stroke-width':sw(1.2) }));
}

// Клавиатура калибровки и лупы
function calibKeys(e) {
  const modalOpen = document.getElementById('confirmModal').style.display === 'flex';
  if (modalOpen) {
    if (e.key === 'Enter') { e.preventDefault(); applyPending(); }
    else if (e.key === 'Escape') { e.preventDefault();
      pendingImg = null;
      document.getElementById('confirmModal').style.display = 'none'; }
    return;
  }
  const calOpen = document.getElementById('calModal') &&
    document.getElementById('calModal').style.display === 'flex';
  const htmlOpen = document.getElementById('htmlModal') &&
    document.getElementById('htmlModal').style.display === 'flex';
  if (calOpen || htmlOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (calOpen) closeCalModal(); else closeHtmlModal();
    }
    return;
  }
  const axisOpen = document.getElementById('axisModal').style.display === 'flex';
  if (axisOpen) {
    if (e.key === 'Escape') { e.preventDefault();
      document.getElementById('axisCancel').click(); }
    return;
  }
  if (e.key === 'Escape') {
    if (refineActive()) { closeLoupe(); return; }
    if (img.calibMode) { exitCalib(); return; }
    return;
  }

  if (!refineActive()) return;
  const tag = document.activeElement ? document.activeElement.tagName : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

  const fine = e.shiftKey ? 0.25 : 1;
  if (e.key === 'ArrowLeft')      { e.preventDefault(); nudgeCur(-fine, 0); }
  else if (e.key === 'ArrowRight'){ e.preventDefault(); nudgeCur(+fine, 0); }
  else if (e.key === 'ArrowUp')   { e.preventDefault(); nudgeCur(0, -fine); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); nudgeCur(0, +fine); }
  else if (e.key === 'Enter')     { e.preventDefault(); confirmRefine(); }
  else if (e.key === 'a' || e.key === 'A' || e.key === 'ф' || e.key === 'Ф') {
    e.preventDefault(); autoSnapVertical();
  }
}

function initUI() {
  // Левая панель — вкладки-группы
  document.querySelectorAll('#leftTabs .left-tab').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('#leftTabs .left-tab').forEach(b =>
        b.classList.toggle('active', b === btn));
      const page = btn.dataset.tab;
      document.querySelectorAll('#leftBody .left-page').forEach(p => {
        p.style.display = p.dataset.page === page ? 'block' : 'none';
      });
    };
  });
  initPtsModal();
  initCalModal();
  initHtmlModal();
  initConfig();
  const co = document.getElementById('btnCheckOrientation');
  if (co) co.onclick = () => { if (typeof visionCheckOrientation === 'function') visionCheckOrientation(); };
  const fa = document.getElementById('btnFindAxes');
  if (fa) fa.onclick = () => { if (typeof visionFindAxes === 'function') visionFindAxes(); };
  const acb = document.getElementById('btnAutoCalib');
  if (acb) acb.onclick = () => { if (typeof autoCalibRun === 'function') autoCalibRun(); };
  const acs = document.getElementById('autoCalibSave');
  if (acs) acs.onclick = () => { if (typeof autoCalibSaveToConfig === 'function') autoCalibSaveToConfig(); };
  const acc = document.getElementById('autoCalibClose');
  if (acc) acc.onclick = () => {
    const m = document.getElementById('autoCalibModal');
    if (m) m.style.display = 'none';
  };

  const bp = document.getElementById('btnPtsModal');
  if (bp) bp.onclick = openPtsModal;
  const rv = document.getElementById('btnResetView');
  if (rv) rv.onclick = () => { resetWorldView(); renderSVG(); };

  document.getElementById('btnConfirm').onclick = applyPending;
  document.getElementById('btnCancel').onclick = () => {
    pendingImg = null;
    document.getElementById('confirmModal').style.display = 'none';
  };
  document.addEventListener('keydown', calibKeys);

  // Drop — только в пунктирное поле, без глобального «бросить куда угодно».
  const dz = document.getElementById('dropZone');
  if (dz) {
    dz.addEventListener('dragover', e => {
      e.preventDefault(); e.stopPropagation();
      dz.classList.add('drag-over');
    });
    dz.addEventListener('dragleave', e => {
      e.preventDefault(); e.stopPropagation();
      dz.classList.remove('drag-over');
    });
    dz.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation();
      dz.classList.remove('drag-over');
      const f = Array.prototype.slice.call(e.dataTransfer.files)
        .find(f => f.type && f.type.startsWith('image/'));
      if (f) loadFile(f);
    });
  }

  const bi = document.getElementById('btnImport');
  if (bi) bi.onclick = () => document.getElementById('imgInput').click();
  const bpaste = document.getElementById('btnPaste');
  if (bpaste) bpaste.onclick = pasteFromClipboard;
  document.getElementById('imgInput').addEventListener('change', e => {
    if (e.target.files.length) loadFile(e.target.files[0]);
    e.target.value = '';
  });

  const op = document.getElementById('imgOpacity');
  if (op) op.oninput = e => {
    img.opacity = e.target.value / 100; renderSVG();
  };
  const sh = document.getElementById('imgShow');
  if (sh) sh.onchange = e => {
    img.show = e.target.checked; renderSVG();
  };
  const del = document.getElementById('btnImgDel');
  if (del) del.onclick = () => {
    if (trace) { trace = null; traceSvg.style.display = 'none';
      loupe.classList.remove('trace'); loupe.style.display = 'none';
      if (btnTrace) btnTrace.textContent = 'Авто-обводка контура'; }
    traceBans = [];
    img.obj = null; img.url = null; img.cal = null; img.draft = null;
    img.scale = 1; img.srcW = 0; img.srcH = 0;
    img.calibMode = false; svg.classList.remove('calib-mode');
    btnCalApply.style.display = 'none';
    btnAutoPt.style.display = 'none';
    document.getElementById('imgCtl').style.display = 'none';
    updateImgInfo();
    syncImgViewCtl();
    renderSVG();
  };

  const sym = document.getElementById('inSym');
  if (sym) sym.onchange = e => {
    rev.sym = e.target.checked;
    if (rev.sym) rev.pts.forEach(p => p.z = Math.min(p.z, rev.L/2));
    renderSVG(); renderPts(); rebuild3D();
  };
  document.querySelectorAll('input[name=origin]').forEach(r =>
    r.onchange = e => { rev.origin = e.target.value; renderSVG(); renderPts(); });
  const ca = document.getElementById('showCoordArrows');
  if (ca) {
    ca.checked = showCoordArrows;
    ca.onchange = e => {
      showCoordArrows = e.target.checked;
      if (!showCoordArrows) clearCoordGuide();
      else if (lastMouseZ != null) updateCoordGuide(lastMouseZ, lastMouseR);
    };
  }
  const rc = document.getElementById('dbgRemovedColor');
  if (rc) {
    rc.value = dbgRemovedColor;
    rc.oninput = e => { dbgRemovedColor = e.target.value; refreshMaskDraw(); };
  }
  const ac = document.getElementById('dbgAddedColor');
  if (ac) {
    ac.value = dbgAddedColor;
    ac.oninput = e => { dbgAddedColor = e.target.value; refreshMaskDraw(); };
  }
  const pw = document.getElementById('dbgPointWidth');
  if (pw) {
    pw.value = dbgPointWidth;
    pw.oninput = e => {
      dbgPointWidth = Math.max(1, Math.min(40, parseInt(e.target.value, 10) || 3));
      refreshMaskDraw();
    };
  }
  const sp = document.getElementById('showStepPolyline');
  if (sp) {
    sp.checked = showStepPolyline;
    sp.onchange = e => {
      showStepPolyline = e.target.checked;
      refreshMaskDraw();
    };
  }
  document.getElementById('btnClear').onclick = () => {
    rev.pts = []; rev.flags = {}; rev.flagsAuto = {}; rev.ctrl = {}; selIdx = -1; renderSVG(); renderPts(); rebuild3D();
  };
  document.getElementById('partName').oninput = e => { rev.name = e.target.value; };

  document.getElementById('typeSel').onchange = e => {
    type = e.target.value;
    const pr = document.getElementById('panelRev');
    if (pr) pr.style.display = type === 'rev' ? 'contents' : 'none';
    const pl = document.getElementById('panelLoft');
    if (pl) pl.style.display = type === 'loft' ? '' : 'none';
    renderSVG(); rebuild3D();
  };

  // ===== ХОЛСТ: МЫШЬ =====
  svg.addEventListener('mousemove', evt => {
    const m = svgPt(evt);
    if (img.calibMode && img.obj) {
      if (refineActive()) {
        if (img.freeze) {
          const map = imgMap();
          const F = img.freeze;
          if (F.mx === null) { F.mx = m.x; F.my = m.y; }
          else {
            const dIx = (m.x - F.mx) / map.k / loupeZoom;
            const dIy = (m.y - F.my) / map.k / loupeZoom;
            const hw = F.srcW/2, hh = F.srcH/2;
            img.cur.ix = clamp(img.cur.ix + dIx, F.ax - hw, F.ax + hw);
            img.cur.iy = clamp(img.cur.iy + dIy, F.ay - hh, F.ay + hh);
            F.mx = m.x; F.my = m.y;
          }
        }
      } else {
        const map = imgMap();
        img.cur = svgToImgPx(map, m.x, m.y);
      }
      const map2 = imgMap();
      const cg = svg.querySelector('#crosshair');
      if (cg && img.cur) {
        const p = imgPxToSvg(map2, img.cur.ix, img.cur.iy);
        cg.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
        cg.style.display = '';
      }
      drawLoupe();
    }
    const z = clamp(m.x - M.x0, 0, rev.L);
    const r = clamp(M.axisY - m.y, -rev.R, rev.R);
    const zs = rev.origin === 'center' ? z - rev.L/2 : z;
    readout.textContent = 'z = ' + zs.toFixed(3) + ' м,  r = ' + r.toFixed(3) +
      ' м,  D = ' + (2*Math.abs(r)).toFixed(3) + ' м,  зум ' +
      (worldView.scale * 100).toFixed(0) + '%';
    readout.style.display = 'block';
    lastMouseZ = z; lastMouseR = r;
    updateCoordGuide(z, r);
    const rect = wrap.getBoundingClientRect();
    let px = evt.clientX - rect.left + 14, py = evt.clientY - rect.top + 14;
    if (px + 300 > rect.width)  px = evt.clientX - rect.left - 310;
    if (py + 26  > rect.height) py = evt.clientY - rect.top - 30;
    readout.style.left = px + 'px';
    readout.style.top  = py + 'px';
  });
  svg.addEventListener('mouseleave', () => {
    readout.style.display = 'none';
    lastMouseZ = null; lastMouseR = null;
    clearCoordGuide();
    if (!refineActive()) img.cur = null;
    const cg = svg.querySelector('#crosshair');
    if (cg && !refineActive()) cg.style.display = 'none';
    drawLoupe();
  });

  svg.addEventListener('mousedown', evt => {
    if (evt.button !== 0) return; // только левая кнопка — редактирование точек
    const m = svgPt(evt);

    if (img.calibMode && img.obj) {
      const d = img.draft;
      if (refineActive()) {
        confirmRefine();
      } else if (d && d.phase === 'done') {
        let idx = -1;
        d.pts.forEach((p, i) => {
          const map = imgMap();
          const s = imgPxToSvg(map, p.ix, p.iy);
          if (Math.hypot(s.x - m.x, s.y - m.y) < 14/M.k) idx = i;
        });
        if (idx >= 0) openLoupeOn(idx);
        else calStatus.textContent = 'Кликните по красному кружку №1 или №2, чтобы вызвать лупу.';
      } else {
        const map = imgMap();
        img.cur = svgToImgPx(map, m.x, m.y);
        commitCalPoint();
      }
      evt.preventDefault();
      return;
    }

    const tol = 8 / M.k;
    let idx = -1;
    rev.pts.forEach((p, i) => {
      if (Math.hypot(X(p.z) - m.x, Y(p.r) - m.y) < tol) idx = i;
    });
    if (idx < 0) {
      if (evt.ctrlKey || evt.metaKey) {
        const w = toWorld(m);
        rev.pts.push({ z: w.z, r: w.r, id: ++uid });
        idx = rev.pts.length - 1;
      } else {
        calStatus.textContent = 'Для добавления точки зажмите Ctrl (или Cmd) и кликните. Для панорамы — средняя кнопка мыши.';
        return;
      }
    }
    selIdx = idx; dragIdx = idx;
    renderSVG(); renderPts(); rebuild3D();
    evt.preventDefault();
  });
  window.addEventListener('mousemove', evt => {
    if (dragIdx < 0) return;
    const w = toWorld(svgPt(evt));
    const p = rev.pts[dragIdx];
    p.z = w.z; p.r = w.r;
    renderSVG(); renderPts(); rebuild3D();
  });
  window.addEventListener('mouseup', () => { dragIdx = -1; });

  // ===== ЗУМ / ПАНОРАМА основного холста =====
  let panning = false, panStart = null, panViewStart = null;
  svg.addEventListener('wheel', e => {
    if (!wrap.contains(e.target)) return;
    e.preventDefault();
    const m = svgPt(e);
    zoomWorld(e.deltaY < 0 ? 1.15 : 0.87, m.x, m.y);
  }, { passive: false });
  svg.addEventListener('mousedown', e => {
    if (e.button !== 1) return; // средняя кнопка — панорама
    panning = true;
    panStart = { x: e.clientX, y: e.clientY };
    panViewStart = { panX: worldView.panX, panY: worldView.panY, scale: worldView.scale };
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!panning) return;
    const ctm = svg.getScreenCTM();
    const dx = (e.clientX - panStart.x) / ctm.a;
    const dy = (e.clientY - panStart.y) / ctm.a;
    worldView.panX = panViewStart.panX + dx;
    worldView.panY = panViewStart.panY + dy;
    renderSVG();
  });
  window.addEventListener('mouseup', e => { if (e.button === 1) panning = false; });
  svg.addEventListener('dblclick', () => { resetWorldView(); renderSVG(); });
  syncImgViewCtl();
  updateImgInfo();
}

// ===== ТОЧКА ЗАПУСКА =====
function initAll() {
  initSVG();
  initLoupe();
  initCalib();
  initTrace();
  init3D();
  initVision();
  initUI();
  renderSVG();
  renderPts();
  rebuild3D();
  loadHistoryFromDb();
  restoreSession();
  console.log('Конструктор запущен без ошибок.');
}
