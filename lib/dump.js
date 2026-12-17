// dump.js — АВТОСОХРАНЕНИЕ ДАМПОВ 1.html / 2.html / 3.html
//
// Папка выбирается ТОЛЬКО по кнопке «Выбрать папку для дампов» (иначе браузер
// запрещает showDirectoryPicker из асинхронного пайплайна). Выбранный handle
// запоминается в IndexedDB, поэтому при следующей загрузке страницы вопросы
// больше не задаются. Если папка не выбрана — дамп скачивается обычным download.

let dumpDirHandle = null;
let dumpPermitted = false;

const DUMP_DB = 'bc_dump_db';
const DUMP_STORE = 'handles';

function dumpDb() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DUMP_DB, 1);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(DUMP_STORE))
        db.createObjectStore(DUMP_STORE);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

async function dumpHandleGet() {
  try {
    const db = await dumpDb();
    return await new Promise(res => {
      const rq = db.transaction(DUMP_STORE).objectStore(DUMP_STORE).get('dir');
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => res(null);
    });
  } catch (e) { return null; }
}

async function dumpHandlePut(handle) {
  try {
    const db = await dumpDb();
    await new Promise(res => {
      const t = db.transaction(DUMP_STORE, 'readwrite');
      t.objectStore(DUMP_STORE).put(handle, 'dir');
      t.oncomplete = res; t.onerror = res;
    });
  } catch (e) {}
}

function queryDumpPermission(handle) {
  if (!handle || !handle.queryPermission) return Promise.resolve('prompt');
  return handle.queryPermission({ mode: 'readwrite' });
}

function requestDumpPermission(handle) {
  if (!handle || !handle.requestPermission) return Promise.resolve('denied');
  return handle.requestPermission({ mode: 'readwrite' });
}

function markDumpButton(text, disabled) {
  const btn = document.getElementById('btnSelectDumpDir');
  if (!btn) return;
  btn.textContent = text;
  btn.disabled = !!disabled;
}

async function selectDumpDir() {
  // Есть сохранённый handle — просим разрешения по клику (жест есть),
  // но больше не открываем showDirectoryPicker.
  const stored = await dumpHandleGet();
  if (stored && ('showDirectoryPicker' in window)) {
    const perm = await requestDumpPermission(stored);
    if (perm === 'granted') {
      dumpDirHandle = stored;
      dumpPermitted = true;
      markDumpButton('Папка выбрана ✓', true);
      console.log('[DUMP] Разрешение на сохранённую папку получено:', dumpDirHandle.name);
      return true;
    }
    console.log('[DUMP] Разрешение не получено — без сервера дампы будут пропущены.');
    return false;
  }
  if (!('showDirectoryPicker' in window)) {
    console.log('[DUMP] File System Access API недоступен — без сервера дампы будут пропущены.');
    markDumpButton('Download', false);
    return false;
  }
  try {
    const root = await window.showDirectoryPicker({ mode: 'readwrite' });
    dumpDirHandle = await root.getDirectoryHandle('dump', { create: true });
    dumpPermitted = true;
    await dumpHandlePut(dumpDirHandle);
    markDumpButton('Папка выбрана ✓', true);
    console.log('[DUMP] Папка выбрана:', dumpDirHandle.name);
    return true;
  } catch (e) {
    console.log('[DUMP] Выбор отменён:', e.message);
    return false;
  }
}

function ensureDumpDir() { return dumpPermitted ? dumpDirHandle : null; }

async function saveDump(filename, html) {
  // Самый тихий путь: локальный dump_server.py пишет файл рядом с editor.html.
  // Никаких диалогов браузера и запросов разрешений.
  try {
    const res = await fetch('http://localhost:8010/__dump?name=' +
      encodeURIComponent(filename), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: html
    });
    if (res.ok) {
      console.log('[DUMP] Записано сервером:', filename);
      return;
    }
  } catch (e) { /* сервер не запущен — пробуем остальные пути */ }

  const handle = ensureDumpDir();
  if (handle) {
    // Всегда пишем поверх: свежий дамп важнее времени.
    try {
      const fileHandle = await handle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(html);
      await writable.close();
      console.log('[DUMP] Сохранён в папку:', filename);
      return;
    } catch (e) {
      console.log('[DUMP] Запись в папку не удалась, fallback download:', e.message);
    }
  }

  // Никаких a.click(): это открывало бы системный диалог на каждом дампе.
  console.log('[DUMP] Сервер не отвечает и папка не разрешена — дамп пропущен: ' +
    filename + ' (запустите dump_server.py)');
}

function getDumpHTML(pointId) {
  const now = new Date().toISOString();
  const calInfo = img.cal
    ? 'ix1=' + img.cal.ix1.toFixed(6) + ', iy1=' + img.cal.iy1.toFixed(6) +
      ', ix2=' + img.cal.ix2.toFixed(6) + ', iy2=' + img.cal.iy2.toFixed(6) +
      ', len=' + img.cal.len
    : 'нет калибровки';
  const revInfo = 'L=' + rev.L + ', R=' + rev.R + ', sym=' + rev.sym +
    ', origin=' + rev.origin + ', pts=' + rev.pts.length;
  const fileName = pointId === 'step7' ? '1.html'
    : pointId === 'commit' ? '2.html' : '3.html';
  const title = '<div id="__dump_title__" style="position:fixed;top:0;left:0;' +
    'background:#ff0;color:#000;padding:10px;z-index:99999;font-family:monospace;' +
    'font-size:12px;border:2px solid #000;">' +
    '<b>ТОЧКА ДАМПА: ' + pointId + '</b> (' + fileName + ')<br>' +
    'Время: ' + now + '<br>' +
    'Калибровка: ' + calInfo + '<br>' +
    'Деталь: ' + revInfo + '<br>' +
    'UA: ' + navigator.userAgent + '<br>' +
    'Экран: ' + screen.width + 'x' + screen.height +
    ', окно: ' + window.innerWidth + 'x' + window.innerHeight + '<br>' +
    '</div>';
  const full = document.documentElement.outerHTML;
  return full.replace('<body', title + '<body');
}

async function initDumpDir() {
  const btn = document.getElementById('btnSelectDumpDir');
  if (btn) btn.onclick = selectDumpDir;

  // Только читаем сохранённый handle. requestDumpPermission вызывать здесь
  // нельзя: вне жеста пользователя браузер всё равно ответит prompt/denied.
  const stored = await dumpHandleGet();
  if (!stored) {
    markDumpButton('Выбрать папку для дампов', false);
    return;
  }
  dumpDirHandle = stored;
  const perm = await queryDumpPermission(stored);
  if (perm === 'granted') {
    dumpPermitted = true;
    markDumpButton('Папка выбрана ✓', true);
    console.log('[DUMP] Папка доступна без запроса:', dumpDirHandle.name);
  } else {
    dumpPermitted = false;
    markDumpButton('Выбрать папку для дампов', false);
    console.log('[DUMP] Сохранённая папка ждёт одного клика для разрешения.');
  }
}
document.addEventListener('DOMContentLoaded', initDumpDir);
