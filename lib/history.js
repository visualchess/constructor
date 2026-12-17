// history.js — ИСТОРИЯ ИЗОБРАЖЕНИЙ И АВТО-СЕССИЯ (IndexedDB)
// Дедупликация по содержимому: хэш dataURL, а не полное сравнение строк.
// При загрузке база самоочищается от накопленных дублей.

const dbOpen = new Promise((res, rej) => {
  const rq = indexedDB.open('bc_editor_db', 2);
  rq.onupgradeneeded = () => {
    const db = rq.result;
    if (!db.objectStoreNames.contains('imgs'))
      db.createObjectStore('imgs', { keyPath:'id' });
    if (!db.objectStoreNames.contains('session'))
      db.createObjectStore('session', { keyPath:'k' });
  };
  rq.onsuccess = () => res(rq.result);
  rq.onerror = () => rej(rq.error);
});

// Хэш содержимого: FNV-1a 32 бита + длина. Одинаковым байтам — одинаковый хэш.
function contentHash(url) {
  let h = 0x811c9dc5;
  const step = url.length > 200000 ? 2 : 1;   // для очень больших — через один символ
  for (let i = 0; i < url.length; i += step) {
    h ^= url.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(36) + '_' + url.length.toString(36);
}

async function dbPut(rec) {
  const c = await dbOpen;
  return new Promise((res, rej) => {
    const t = c.transaction('imgs', 'readwrite');
    t.objectStore('imgs').put(rec);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}

async function dbDel(id) {
  const c = await dbOpen;
  return new Promise((res, rej) => {
    const t = c.transaction('imgs', 'readwrite');
    t.objectStore('imgs').delete(id);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}

async function dbAll() {
  const c = await dbOpen;
  return new Promise((res, rej) => {
    const rq = c.transaction('imgs').objectStore('imgs').getAll();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => rej(rq.error);
  });
}

let history = [];
const HISTORY_MAX = 20;

async function loadHistoryFromDb() {
  try {
    const recs = await dbAll();
    recs.sort((a, b) => b.id - a.id);
    // Прореживание: на каждый хэш оставляем только самую свежую запись
    const seen = new Set();
    const uniq = [];
    for (const r of recs) {
      const h = r.hash || contentHash(r.url);
      if (!r.hash) dbPut({ id:r.id, name:r.name, url:r.url, hash:h }).catch(()=>{});
      if (seen.has(h)) { if (r.hash) dbDel(r.id).catch(()=>{}); continue; }
      seen.add(h);
      uniq.push(r);
    }
    history = uniq.slice(0, HISTORY_MAX);
  } catch(e) { history = []; }
  renderHistory();
}

async function addToHistory(url, name) {
  const h = contentHash(url);
  // Убираем из памяти и базы все записи с тем же содержимым
  const dupes = history.filter(x => (x.hash || contentHash(x.url)) === h);
  if (dupes.length) {
    history = history.filter(x => (x.hash || contentHash(x.url)) !== h);
    dupes.forEach(x => dbDel(x.id).catch(()=>{}));
  }
  const rec = { id: Date.now(), name: name, url: url, hash: h };
  history.unshift(rec);
  if (history.length > HISTORY_MAX) {
    const gone = history.splice(HISTORY_MAX);
    gone.forEach(x => dbDel(x.id).catch(()=>{}));
  }
  renderHistory();
  try { await dbPut(rec); } catch(e) {}
}

function renderHistory() {
  const box = document.getElementById('imgHistory');
  if (!box) return;
  box.innerHTML = '';
  if (!history.length) {
    box.textContent = 'Пока пусто';
    box.style.color = '#999';
    return;
  }
  history.forEach((h, i) => {
    const div = document.createElement('div');
    div.className = 'img-hist-item';
    const thumb = document.createElement('img');
    thumb.className = 'img-hist-thumb';
    thumb.src = h.url; thumb.title = 'Клик — вставить';
    const name = document.createElement('span');
    name.textContent = h.name || 'Без имени';
    const btnUse = document.createElement('button');
    btnUse.textContent = 'Вставить';
    const btnDel = document.createElement('button');
    btnDel.textContent = '×';
    btnDel.title = 'Убрать из истории';
    btnUse.onclick = () => requestConfirm(h.url, h.name || 'Без имени');
    btnDel.onclick = () => {
      if (!confirm('Убрать «' + (h.name || 'Без имени') + '» из истории?')) return;
      const rec = history[i];
      history.splice(i, 1);
      renderHistory();
      dbDel(rec.id).catch(() => {});
    };
    div.append(thumb, name, btnUse, btnDel);
    box.appendChild(div);
  });
}

// ===== СЕССИЯ: авто-восстановление последнего чертежа и калибровки =====

async function dbSessionPut(rec) {
  const c = await dbOpen;
  return new Promise((res, rej) => {
    const t = c.transaction('session', 'readwrite');
    t.objectStore('session').put(rec);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}

async function dbSessionGet(k) {
  const c = await dbOpen;
  return new Promise((res, rej) => {
    const rq = c.transaction('session').objectStore('session').get(k);
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => rej(rq.error);
  });
}

function sessionRecord() {
  const cl = document.getElementById('calLen');
  return {
    k: 'last',
    url: img.url,
    name: img.name,
    srcW: img.srcW || 0, srcH: img.srcH || 0, scale: img.scale || 1,
    cal: (img.cal && img.cal.ok) ? JSON.parse(JSON.stringify(img.cal)) : null,
    calLen: cl ? cl.value : '2.18',
    revL: rev.L, revR: rev.R, sym: rev.sym, origin: rev.origin,
    // id обязателен: rev.ctrl и rev.flagsAuto адресуются ключами 'u'+id.
    // Без него после перезагрузки ключи не совпадали, и контур рисовался
    // заново по Catmull-Rom — «совсем другой контур».
    pts: rev.pts.map(p => ({ z: p.z, r: p.r, id: p.id })),
    flags: rev.flags || {},
    flagsAuto: rev.flagsAuto || {},
    ctrl: rev.ctrl || {},
    // Пиксельная цепочка границы нужна для экспорта в CSV и не восстанавливается
    // из маски после перезагрузки — сохраняем её вместе с сессией.
    boundary: (typeof mDbgInput !== 'undefined' && mDbgInput && mDbgInput.boundary)
      ? mDbgInput.boundary : null,
    // И та цепочка, которую получил подгонщик: после перезагрузки mSteps пуст,
    // без неё экспорт «Цепочка для подгонщика» отдавал бы пустоту.
    fitChain: (typeof mDbgInput !== 'undefined' && mDbgInput && mDbgInput.fitChain)
      ? mDbgInput.fitChain : null
  };
}

function sessionSave() {
  if (!img.obj || !img.url) return;
  dbSessionPut(sessionRecord()).catch(() => {});
}

function initSessionHooks() {
  if (typeof doFinalizeCal === 'function') {
    const orig = doFinalizeCal;
    doFinalizeCal = function(p1, p2, hdist) {
      const r = orig(p1, p2, hdist);
      sessionSave();
      return r;
    };
  }
}

function restoreSession() {
  return dbSessionGet('last').then(rec => {
    initSessionHooks();
    if (!rec || !rec.url) return;
    const im = new Image();
    im.onload = () => {
      const apply = (workIm, workUrl, scale, srcW, srcH) => {
        img.obj = workIm; img.url = workUrl; img.name = rec.name || 'Чертёж';
        img.scale = rec.scale || scale;
        img.srcW = rec.srcW || srcW;
        img.srcH = rec.srcH || srcH;
        img.cal = (rec.cal && rec.cal.ok && typeof m4ScaleCalibration === 'function')
          ? m4ScaleCalibration(rec.cal, scale) : (rec.cal || null);
        img.calibMode = false; img.draft = null; img.cur = null; img.freeze = null;
        img.off = { z: 0, r: 0 };
        if (rec.revL) rev.L = rec.revL;
        if (rec.revR) rev.R = rec.revR;
        if (typeof rec.sym === 'boolean') rev.sym = rec.sym;
        if (rec.origin) rev.origin = rec.origin;
        if (Array.isArray(rec.pts) && rec.pts.length) {
          rev.pts = rec.pts.map(p => ({ z: p.z, r: p.r, id: p.id || ++uid }));
          // Не выдаём в будущем id, которые уже заняты восстановленными точками.
          for (const p of rev.pts) if (p.id > uid) uid = p.id;
        }
        if (rec.ctrl) rev.ctrl = rec.ctrl;
        if (rec.flags) rev.flags = rec.flags;
        if (rec.flagsAuto) rev.flagsAuto = rec.flagsAuto;
        if ((Array.isArray(rec.boundary) && rec.boundary.length ||
             Array.isArray(rec.fitChain) && rec.fitChain.length) &&
            typeof mDbgInput !== 'undefined')
          mDbgInput = {
            boundary: Array.isArray(rec.boundary) ? rec.boundary : [],
            fitChain: Array.isArray(rec.fitChain) ? rec.fitChain : [],
            cal: img.cal, geom: null
          };

        const cl  = document.getElementById('calLen');
        const sym = document.getElementById('inSym');
        if (cl && rec.calLen) cl.value = rec.calLen;
        if (sym) sym.checked = rev.sym;
        document.querySelectorAll('input[name=origin]').forEach(r => {
          if (r.value === rev.origin) r.checked = true;
        });

        document.getElementById('imgCtl').style.display = 'block';
        if (typeof updateImgInfo === 'function') updateImgInfo();
        if (typeof syncImgViewCtl === 'function') syncImgViewCtl();
        calStatus.textContent = 'ВОССТАНОВЛЕНО: «' + img.name + '»' +
          (scale !== 1 ? ', upscale ×' + scale.toFixed(3) : '') +
          (img.cal ? ', калибровка: отрезок ' + img.cal.len + ' м' : ', калибровки нет') +
          (rev.pts.length ? ', точек контура: ' + rev.pts.length : '') + '.';
        renderSVG(); renderPts(); rebuild3D();
      };
      if (typeof makeWorkImage === 'function') makeWorkImage(im, apply);
      else apply(im, rec.url, 1, im.naturalWidth, im.naturalHeight);
    };
    im.onerror = () => {};
    im.src = rec.url;
  }).catch(() => {});
}
