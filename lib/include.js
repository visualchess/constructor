// include.js — вставка HTML-фрагментов в контейнеры по селектору.
// includeHTML(url, selector) возвращает Promise: когда он исполняется, вставка уже сделана.
function includeHTML(url, selector) {
  return fetch(url)
    .then(r => {
      if (!r.ok) throw new Error('Не найден файл ' + url + ' (HTTP ' + r.status + ')');
      return r.text();
    })
    .then(html => {
      const host = document.querySelector(selector);
      if (!host) throw new Error('Не найден контейнер ' + selector);
      host.insertAdjacentHTML('beforeend', html);
    });
}
