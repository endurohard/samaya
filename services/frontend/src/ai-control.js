import { escapeHtml as esc } from './modules/utils.js';

const path = '/api/salons/ai/control';

function mode(t) {
  if (!t) return 'Режим неизвестен';
  const kind = { survey: 'Опросник', part: 'Часть ответа', manual: 'Вручную', direct: 'Прямой ответ' }[t.kind];
  if (!t.enabled) return `${kind} · Выключен`;
  if (t.kind === 'manual') return kind;
  if (t.kind !== 'direct') return `${kind} · ${t.autosend ? 'Авто разрешено' : 'Без авто'}`;
  return t.autosend ? 'Автоответ' : 'Черновик';
}

export async function loadAiControl(root, api, isOwner) {
  const box = document.createElement('div');
  root.replaceChildren(box);
  box.textContent = 'Загружаю…';
  const reload = () => loadAiControl(root, api, isOwner);
  const {ok, data} = await api('GET', path);
  if (!ok || !data?.welcome || !Array.isArray(data.services) || !Array.isArray(data.templates)) {
    box.innerHTML = 'Не удалось получить настройки. <button class="btn-ghost">Повторить</button>';
    box.querySelector('button').onclick = reload;
    return;
  }
  const {services, templates, welcome} = data;
  const manage = data.can_manage === true && isOwner();
  const days = welcome.idle_days ?? 7;
  const policy = typeof data.test_mode !== 'boolean' ? 'Статус обкатки неизвестен' : data.test_mode
    ? `Обкатка включена · аккаунтов в списке: ${esc(data.test_count)}` : 'Обкатка выключена';
  const fields = {body:'Текст', matcher:'Условие', title:'Название'};
  const byTopic = new Map(templates.map(t => [t.topic, t]));
  const byKey = new Map(services.map(s => [s.zone_key, s]));
  const archived = services.reduce((sum, s) => sum + s.archived_count, 0);
  const inactive = s => s.retired || !s.enabled;
  const rows = [...services].sort((a,b) => Number(inactive(b)) - Number(inactive(a)));
  box.innerHTML = `
    <div class="card">
      <div class="aic-line"><strong>${policy}</strong><button class="btn-ghost" type="button">Обновить</button></div>
      <div class="hint">Показаны настройки CRM. Внешние автоответы Meta: не проверено.</div>
    </div>
    <div class="card">
      <h2 class="card-title">Приветствие · Instagram</h2>
      <div class="aic-line"><strong>${!welcome.available ? 'Недоступно' : welcome.enabled ? 'Исключение включено' : 'Исключение выключено'}</strong>
        <span>${welcome.approved ? 'Текст утверждён' : 'Текст не утверждён'}</span></div>
      <p class="hint">При новом входящем сообщении в начале диалога или после паузы (по умолчанию 7 дней). Исключение из обкатки действует только на текст приветствия. Если остальной ответ разрешён, он объединяется с приветствием.</p>
      ${manage && (welcome.available || welcome.enabled) ? `<form class="aic-editor" data-welcome>
        <label>Текст приветствия<textarea readonly name="body" rows="3">${esc(welcome.body)}</textarea></label>
        <div class="hint">Текст меняется в шаблоне «Приветствие». После правки подтвердите его здесь заново.</div>
        <label>Пауза, дней <input name="days" type="number" min="1" max="365" required value="${esc(days)}"></label>
        <label><input type="checkbox" name="enabled" ${welcome.enabled ? 'checked' : ''}> Разрешить всем получать это приветствие даже при обкатке</label>
        <div class="hint">Перед сохранением проверьте текст приветствия.</div>
        <div><button class="btn-primary btn-sm">Сохранить приветствие</button></div>
        <div role="alert"></div>
      </form>` : `<span class="hint">Пауза: ${esc(days)} д. · Только просмотр</span>`}
    </div>
    <div class="card">
      <h2 class="card-title">Услуги и связанные шаблоны</h2>
      <p class="hint">Отключено или снято: ${rows.filter(inactive).length} · Черновики по услугам · В архиве: ${archived}</p>
      ${rows.map((s, i) => `<div class="aic-row">
        <div class="aic-line"><strong>${esc(s.title)}</strong><span class="scenario-list-badge ${inactive(s) ? 'is-disabled' : 'is-enabled'}">${s.retired ? 'Снята с продажи' : s.enabled ? 'В продаже' : 'Отключена'}</span></div>
        ${s.replacement_key ? `Замена: ${esc(byKey.get(s.replacement_key)?.title || 'не найдена')}` : ''}
        <div class="hint">Черновики: ${esc(s.draft_count)} · В архиве: ${esc(s.archived_count)}</div>
        ${s.links.map(l => `<div>${esc(l.title)} · ${esc(fields[l.field] || l.field)} · ${mode(byTopic.get(l.topic))}</div>`).join('') || '<span class="hint">Нет связанных шаблонов</span>'}
        ${manage && !s.retired ? `<div><button type="button" class="btn-secondary btn-sm" data-retire="${i}">Снять с продажи</button></div>` : ''}
      </div>`).join('') || 'Нет услуг'}
    </div>
    <div class="card">
      <h2 class="card-title">Шаблоны и аудитория</h2>
      <p class="hint">Опросник зависит от шага диалога, часть ответа — от основного сценария. Разрешение автоотправки не означает самостоятельный ответ.</p>
      ${templates.map(t => `<div class="aic-row aic-line"><strong>${esc(t.title)} ${t.shortcut ? '· Код ' + esc(t.shortcut) : ''}</strong>
        <span class="scenario-list-badge">${mode(t)}</span><span class="hint">${esc(t.audience || 'Аудитория неизвестна')}</span></div>`).join('') || 'Нет шаблонов'}
    </div>`;
  box.querySelector('button').onclick = reload;

  async function save(form, method, action, payload) {
    if (!manage || !isOwner() || !box.isConnected || box.inert) return;
    box.inert = true;
    const result = await api(method, `${path}/${action}`, payload);
    box.inert = false;
    if (result.ok && result.data?.ok === true) {
      if (box.isConnected) await reload();
      return;
    }
    const error = String(result.data?.error || '');
    const alert = form.querySelector('[role=alert]');
    if (/alias|псевдоним/i.test(error)) alert.textContent = 'Конфликт названий. Проверьте другие названия услуги.';
    else if (/replacement|замен/i.test(error)) alert.textContent = 'Конфликт замены. Выберите другую действующую услугу.';
    else if (result.status === 409 || /conflict|конфликт/i.test(error)) {
      alert.textContent = 'Конфликт настроек. Проверьте связанные шаблоны и обновите данные.';
    } else alert.textContent = 'Не удалось подтвердить сохранение. Обновите данные и проверьте настройки.';
  }

  for (const button of box.querySelectorAll('[data-retire]')) {
    button.onclick = () => {
      const service = rows[button.dataset.retire];
      const choices = services.filter(s => !inactive(s) && s.zone_key !== service.zone_key);
      const form = document.createElement('form');
      form.className = 'aic-editor';
      form.innerHTML = `
        <strong>Снять «${esc(service.title)}» с продажи?</strong>
        <div class="hint">Проверьте связанные шаблоны и названия перед подтверждением. Черновиков для архива: ${esc(service.draft_count)}.</div>
        <label>Другие названия (по одному в строке)
          <textarea name="aliases" rows="2">${esc(service.aliases.join('\n'))}</textarea></label>
        <label>Замена<select name="replacement"><option value="">Без замены</option>
          ${choices.map(s => `<option value="${esc(s.zone_key)}">${esc(s.title)}</option>`).join('')}</select></label>
        <div role="alert"></div>
        <div class="aic-line"><button class="btn-danger btn-sm">Подтвердить снятие</button>
          <button type="button" class="btn-secondary btn-sm">Отмена</button></div>`;
      button.replaceWith(form);
      form.querySelector('[type=button]').onclick = () => form.replaceWith(button);
      form.onsubmit = e => {
        e.preventDefault();
        const aliases = form.elements.aliases.value.split('\n').map(s => s.trim()).filter(Boolean);
        void save(form, 'POST', 'retire', {zone_key:service.zone_key, aliases,
          replacement_key:form.elements.replacement.value || null, confirm:true});
      };
    };
  }

  const greeting = box.querySelector('[data-welcome]');
  if (greeting) greeting.onsubmit = e => {
    e.preventDefault();
    const {enabled, days, body} = greeting.elements;
    if (enabled.checked && !body.value.trim()) {
      greeting.querySelector('[role=alert]').textContent = 'Введите текст приветствия.';
      return;
    }
    void save(greeting, 'PUT', 'welcome', {enabled:enabled.checked, idle_days:days.valueAsNumber, body:welcome.body});
  };
}
