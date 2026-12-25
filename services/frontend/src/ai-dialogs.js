import { escapeHtml as esc } from './modules/utils.js';
import { rollingRange, daysInRange } from './modules/periods.js';

const timeZone = 'Europe/Moscow';
const stamp = new Intl.DateTimeFormat('ru-RU', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
const observations = new Map([
  ['incoming_unread', 'Последнее входящее после ответа: метка видна'],
  ['incoming_read', 'Последнее входящее после ответа: метка не видна'],
  ['incoming_unknown', 'Последнее входящее после ответа: проверить не удалось'],
]);
const incoming = [...observations.keys()];
const labels = new Map([
  ['confirmed', 'Бот вернул метку · проверено после обновления'],
  ['already', 'Уже непрочитано'],
  ['unconfirmed', 'Не подтверждено'],
  ['failed', 'Не удалось вернуть метку'],
  ['changed', 'Пропущено: диалог изменился или его не удалось сопоставить'],
]);

function result(label, at) {
  return `<strong>${label}</strong><div class="hint">Проверка: ${at ? stamp.format(new Date(at)) : '—'}</div>`;
}

function reply(item) {
  const observation = observations.get(item.incoming_status);
  const action = labels.get(item.status);
  const login = item.username ? '@' + item.username.replace(/^@/, '') : '';
  const name = item.full_name || (login ? '' : 'Без имени');
  return `<article class="aid-reply">
    <div><strong>${esc(name)}</strong> ${esc(login)}<div class="hint">Отправлено: ${stamp.format(new Date(item.sent_at))}</div></div>
    <div class="aid-body">${esc(item.body || (item.msg_type === 'image' ? 'Фото' : 'Без текста'))}</div>
    <div>${action || !observation ? result(action || 'Нет данных', item.checked_at) : ''}
      ${observation ? result(observation, item.incoming_checked_at) : ''}</div>
  </article>`;
}

function download({from, to, days, users, messages}) {
  const totals = incoming.map(key => days.reduce((sum, day) => sum + day[key], 0));
  const rows = [
    ['Дата ответа (МСК)', 'Уникальных получателей', 'Сообщений', ...incoming.map(key => `Instagram Web · ${observations.get(key)}`)],
    ...days.map(d => [d.day, d.users, d.messages, ...incoming.map(key => d[key])]),
    [`Итого за период ${from} — ${to}`, users, messages, ...totals],
  ].map(row => row.join(';'));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', rows.join('\r\n')], {type:'text/csv;charset=utf-8'}));
  link.download = `instagram-direct-${from}-${to}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function render(box, data, load) {
  const {users, messages, days, items, page, pageSize} = data;
  const pages = Math.ceil(messages / pageSize);
  box.innerHTML = `<section class="card">
    <div class="aid-line aid-totals">
      <div>Уникальных получателей <strong>${users}</strong></div>
      <div>Сообщений <strong>${messages}</strong></div>
      <button class="btn-secondary" type="button" data-csv>Скачать CSV</button>
    </div>
    <p class="hint">За весь период каждый получатель учтён один раз, даже если получал ответы в разные дни.</p>
    <details ${days.length <= 7 ? 'open' : ''}><summary>Сводка по дням</summary>
      <table><thead><tr><th>Дата</th><th>Получателей</th><th>Сообщений</th></tr></thead>
      <tbody>${days.map(d => `<tr><td>${d.day.split('-').reverse().join('.')}</td><td>${d.users}</td><td>${d.messages}</td></tr>`).join('')}</tbody></table>
    </details>
  </section>
  <section class="card">
    <h3 class="card-title">Ответы ассистента</h3>
    <p class="hint">Метка «Непрочитано» на момент проверки в Instagram Web — это не текущий статус прочтения. Время указано по МСК.</p>
    ${items.map(reply).join('') || '<p>Нет ответов за выбранный период</p>'}
    ${pages > 1 ? `<div class="aid-line"><button class="btn-secondary" data-prev ${page===1?'disabled':''}>Назад</button>
      ${page} из ${pages} <button class="btn-secondary" data-next ${page===pages?'disabled':''}>Далее</button></div>` : ''}
  </section>`;
  box.querySelector('[data-csv]').onclick = () => download(data);
  if (pages > 1) {
    box.querySelector('[data-prev]').onclick = () => load(page - 1);
    box.querySelector('[data-next]').onclick = () => load(page + 1);
  }
}

// Числа и даты попадают и в HTML, и в CSV. Не экспортируем ошибочный ответ как отчёт.
const isoDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const count = n => Number.isSafeInteger(n) && n >= 0;
function valid(data, from, to, page) {
  return data?.from === from && data.to === to && data.page === page && data.pageSize === 50
    && count(data.users) && count(data.messages) && Array.isArray(data.items)
    && Array.isArray(data.days) && data.days.every(d => isoDay(d.day) && count(d.users) && count(d.messages)
      && incoming.every(key => count(d[key])));
}

export function showAiDialogs(root, api) {
  root.innerHTML = `<div class="card"><h3 class="card-title">Instagram Direct</h3>
    <div class="aid-line">
      <button class="btn-secondary" data-period="today">Сегодня</button>
      <button class="btn-secondary" data-period="yesterday">Вчера</button>
      <button class="btn-secondary" data-period="week">7 дней</button>
    </div>
    <form class="aid-line" novalidate>
      <label>С даты<input name="from" type="date" required></label>
      <label>По дату<input name="to" type="date" required></label>
      <button class="btn-primary" type="submit">Показать</button>
    </form>
    <div class="hint">Обе даты включительно · до 366 дней · МСК</div>
  </div><div data-results aria-live="polite"></div>`;
  const box = root.querySelector('[data-results]');
  const form = root.querySelector('form');
  const {from, to} = form.elements;
  // Запоздалый ответ не должен пережить смену дат, вкладки или сессии.
  let generation = 0;
  async function load(page = 1) {
    const request = ++generation;
    const start = from.value, end = to.value;
    if (!isoDay(start) || !isoDay(end) || start > end) {
      box.innerHTML = '<p role="alert">Укажите обе даты. Начало не может быть позже окончания.</p>';
      return;
    }
    if (daysInRange(start, end) > 366) {
      box.innerHTML = '<p role="alert">Выберите не более 366 дней.</p>';
      return;
    }
    box.textContent = 'Загрузка…';
    try {
      const {ok, data} = await api('GET', `/api/salons/ai/control/dialogs?from=${start}&to=${end}&page=${page}`);
      if (request !== generation || !box.isConnected) return;
      if (ok && valid(data, start, end, page)) {
        render(box, data, load);
        return;
      }
    } catch { /* Сетевую ошибку можно повторить с теми же датами. */ }
    if (request !== generation || !box.isConnected) return;
    box.innerHTML = '<p role="alert">Не удалось загрузить отчёт.</p><button class="btn-secondary">Повторить</button>';
    box.querySelector('button').onclick = () => load(page);
  }
  function preset(period) {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone });
    const range = rollingRange(period, today);
    from.value = range.from;
    to.value = range.to;
    void load();
  }
  form.oninput = () => {
    generation++;
    box.textContent = 'Нажмите «Показать», чтобы обновить отчёт.';
  };
  form.onsubmit = e => { e.preventDefault(); void load(); };
  root.querySelectorAll('[data-period]').forEach(b => b.onclick = () => preset(b.dataset.period));
  preset('today');
  return () => {
    generation++;
    root.replaceChildren();
  };
}
