// changelog.js — версия в титуле и журнал исправлений из changelog.json

let changelogData = null;

function applyChangelog(data) {
  changelogData = data;
  if (!data) return;
  // Один источник истины — последняя запись. Верхних полей в JSON нет.
  const last = (data.entries && data.entries[0]) || {};
  const ver = last.v || '?';
  const date = last.date || '';
  document.title = 'Конструктор — редактор деталей. Версия ' + ver +
    ' (' + date + ')';
  const btn = document.getElementById('btnChangelog');
  if (btn) btn.textContent = 'Версия ' + ver + ' (' + date + ')';
  const host = document.getElementById('hostInfo');
  if (host) host.textContent = 'Последняя правка: ' + (last.by || '?');
  const list = document.getElementById('changelogList');
  if (list && Array.isArray(data.entries)) {
    list.innerHTML = '';
    data.entries.forEach(e => {
      const div = document.createElement('div');
      div.className = 'cl-entry';
      const files = Array.isArray(e.files) ? e.files.join(', ') : (e.files || '');
      div.innerHTML =
        '<b>' + (e.v || '?') + '</b> <span class="cl-meta">' +
        (e.date || '') + ' · ' + (e.by || '') + '</span><br>' +
        (e.what || '') + '<br>' +
        '<span class="cl-meta">Файлы: ' + files + '</span><br>' +
        '<span class="cl-meta">Где: ' + (e.where || '') + '</span>';
      list.appendChild(div);
    });
  }
}

function toggleChangelog(force) {
  const box = document.getElementById('changelogBox');
  if (!box) return;
  const show = force !== undefined ? force : box.style.display !== 'block';
  box.style.display = show ? 'block' : 'none';
}

function initChangelog() {
  const btn = document.getElementById('btnChangelog');
  if (btn) btn.onclick = () => toggleChangelog();
  const close = document.getElementById('changelogClose');
  if (close) close.onclick = () => toggleChangelog(false);
  // cache-bust только для JSON: иначе браузер может показать старую версию
  fetch('changelog.json?_=' + Date.now()).then(r => r.ok ? r.json() : null)
    .then(data => { if (data) applyChangelog(data); })
    .catch(() => {});
}
document.addEventListener('DOMContentLoaded', initChangelog);
