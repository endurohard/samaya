const ROOT = '/api/inventory/low-stock';
const amountFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 12 });
const alertDateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isConfig = data => Array.isArray(data?.employee_options)
  && (data.assignment_id === null ? data.user_id === null : typeof data.assignment_id === 'string' && uuid.test(data.assignment_id));

function quantity(value, unit) {
  const amount = value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : amountFormat.format(Number(value));
  return unit ? `${amount} ${unit}` : amount;
}

export function createInventoryLowStock({ apiCall, identity, isInventoryOpen, openProfile }) {
  const byId = id => document.getElementById(id);
  const config = byId('inventoryLowStockConfig');
  const form = byId('inventoryLowStockForm');
  const select = byId('inventoryLowStockUser');
  const save = byId('inventoryLowStockSave');
  const retry = byId('inventoryLowStockRetry');
  const staffPanel = byId('mcWarehouse');
  const staffStatus = byId('mcWarehouseStatus');
  const staffAction = byId('mcWarehouseAction');
  const staffCancel = byId('mcWarehouseCancel');
  let staffCard = null;
  const configTelegram = byId('inventoryLowStockTelegram');
  const message = byId('inventoryLowStockMessage');
  const today = byId('lowStockToday');
  const todayCount = byId('lowStockTodayCount');
  const bell = byId('topbarBell');
  const cabinet = byId('lowStockCabinet');
  const items = byId('lowStockItems');
  const empty = byId('lowStockEmpty');
  const telegram = byId('lowStockTelegramStatus');
  const telegramIdentity = byId('lowStockTelegramIdentity');
  const telegramId = byId('lowStockTelegramId');
  const link = byId('lowStockLink');
  const refresh = byId('lowStockRefresh');
  const details = byId('lowStockLinkDetails');
  const command = byId('lowStockCommand');
  const bot = byId('lowStockBot');
  const linkError = byId('lowStockLinkError');
  let scope = null;

  // Одного события storage мало: другой вход может уже заменить токен,
  // пока уведомление ещё в очереди. Перед действием и после await сверяем localStorage.
  const current = s => !!s && s === scope && s.key === identity()?.key;
  const canEdit = s => current(s) && identity().canManage;
  const telegramText = connected => connected ? 'Telegram подключён' : 'Telegram не подключён';

  function clearLink() {
    command.value = '';
    bot.removeAttribute('href');
    details.hidden = bot.hidden = linkError.hidden = true;
    linkError.textContent = '';
  }

  function clearMine() {
    today.hidden = bell.hidden = cabinet.hidden = true;
    telegramIdentity.hidden = true;
    telegramId.value = '';
    telegramId.disabled = false;
    todayCount.textContent = telegram.textContent = '';
    bell.setAttribute('aria-label', 'Уведомления');
    bell.title = 'Уведомления';
    items.replaceChildren();
    clearLink();
  }

  function clearConfig() {
    config.hidden = retry.hidden = true;
    select.disabled = save.disabled = true;
    select.replaceChildren();
    configTelegram.textContent = message.textContent = '';
  }

  function renderMine(s) {
    if (!s.mine) { clearMine(); return; }
    const { items: alerts, telegram_connected: connected } = s.mine;
    const count = alerts.length;
    cabinet.hidden = false;
    today.hidden = bell.hidden = count === 0;
    todayCount.textContent = `Уведомлений: ${count}`;
    bell.title = `Критические остатки: ${count}`;
    bell.setAttribute('aria-label', bell.title);
    empty.hidden = count !== 0;
    items.hidden = count === 0;
    items.replaceChildren(...alerts.map(alert => {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = alert.product_name;
      const stock = document.createElement('span');
      stock.className = 'low-stock-note';
      stock.textContent = `Остаток: ${quantity(alert.stock_qty, alert.unit)} · Минимум: ${quantity(alert.min_stock, alert.unit)}`;
      row.append(name, stock);
      const created = new Date(alert.created_at);
      if (alert.created_at && Number.isFinite(created.getTime())) {
        const time = document.createElement('time');
        time.className = 'low-stock-note';
        time.dateTime = created.toISOString();
        time.textContent = `На момент уведомления: ${alertDateFormat.format(created)}`;
        row.append(time);
      }
      return row;
    }));
    telegram.textContent = telegramText(connected);
    telegramIdentity.hidden = connected === true;
    telegramId.disabled = !!s.linking;
    link.hidden = connected === true;
    link.disabled = !!s.linking;
    if (connected) { telegramId.value = ''; clearLink(); }
  }

  async function loadMine(s = scope) {
    if (!current(s) || s.loadingMine) return;
    s.loadingMine = true;
    refresh.disabled = true;
    const result = await apiCall('GET', `${ROOT}/mine`, null, s.session);
    if (!current(s)) return;
    s.loadingMine = false;
    refresh.disabled = false;
    // Не показываем даже непустой список, если сервер не подтвердил назначение.
    s.mine = result.ok && result.data?.assigned === true && Array.isArray(result.data.items) ? result.data : null;
    if (!s.mine || s.mine.telegram_connected) s.linking = null;
    renderMine(s);
  }

  function syncSave(s) {
    save.disabled = !s?.config || s.configBusy || select.value === (s.config.user_id ?? '');
  }

  function renderConfig(s, data) {
    s.config = data;
    select.replaceChildren(new Option('Не назначен', ''), ...data.employee_options.map(employee => new Option(employee.name, employee.id)));
    if (data.user_id && !data.employee_options.some(employee => employee.id === data.user_id)) {
      const unavailable = new Option('Назначенный сотрудник недоступен', data.user_id);
      unavailable.disabled = true;
      select.add(unavailable);
    }
    select.value = data.user_id ?? '';
    select.disabled = false;
    configTelegram.textContent = data.user_id ? telegramText(data.telegram_connected) : 'Ответственный не назначен';
    syncSave(s);
  }

  async function loadConfig(s = scope, notice = '') {
    if (!canEdit(s) || s.configBusy || !isInventoryOpen()) return;
    s.configBusy = true;
    s.config = null;
    clearConfig();
    config.hidden = false;
    message.textContent = 'Загрузка настройки…';
    const result = await apiCall('GET', `${ROOT}/config`, null, s.session);
    if (!current(s)) return;
    s.configBusy = false;
    if (!canEdit(s) || result.status === 401 || result.status === 403) { clearConfig(); return; }
    if (!result.ok || !isConfig(result.data)) {
      message.textContent = `${notice ? `${notice} ` : ''}Не удалось загрузить настройку уведомлений.`;
      retry.hidden = false;
      return;
    }
    message.textContent = notice;
    renderConfig(s, result.data);
  }

  function renderStaff(card, notice = '') {
    staffAction.hidden = staffCancel.hidden = true;
    staffAction.disabled = !!card?.busy;
    staffPanel.hidden = !card;
    staffStatus.textContent = '';
    if (!card) return;
    const data = card.data;
    const mine = !!data && data.user_id === card.userId;
    const say = text => { staffStatus.textContent = [notice, text].filter(Boolean).join(' '); };
    if (!card.active) { say('Назначить можно только действующего сотрудника.'); return; }
    if (!card.userId) { say('Сначала привяжите учётную запись во вкладке «Доступ».'); return; }
    if (!data) { say(card.busy ? 'Загрузка настройки…' : ''); return; }
    if (!data.employee_options.some(employee => employee.id === card.userId)) {
      say('Связанная учётная запись недоступна для назначения.'); return;
    }
    const previous = data.employee_options.find(employee => employee.id === data.user_id)?.name;
    const assigned = data.user_id ? `Сейчас ответственный: ${previous || 'другой сотрудник'}.` : 'Ответственный не назначен.';
    staffAction.hidden = false;
    staffCancel.hidden = !card.confirm || card.busy;
    staffAction.textContent = mine ? 'Снять назначение' : card.confirm ? 'Подтвердить замену' : 'Назначить ответственным';
    say(card.busy ? 'Сохранение…' : mine
      ? `Этот сотрудник отвечает за склад. ${telegramText(data.telegram_connected)}.`
      : card.confirm ? `${assigned} После замены новый ответственный подключит свой Telegram.` : assigned);
  }

  const staffCurrent = card => card && card === staffCard && canEdit(card.scope);

  async function loadStaffConfig(card, notice = '') {
    if (!staffCurrent(card)) return;
    card.busy = true;
    card.data = null;
    card.confirm = false;
    renderStaff(card);
    const result = await apiCall('GET', `${ROOT}/config`, null, card.scope.session);
    if (!staffCurrent(card)) return;
    card.busy = false;
    if (result.status === 401 || result.status === 403) { setStaffCard(null); return; }
    card.data = result.ok && isConfig(result.data) ? result.data : null;
    renderStaff(card, card.data ? notice : 'Не удалось загрузить настройку. Откройте карточку повторно.');
  }

  function setStaffCard(staff) {
    if (!staff || !canEdit(scope)) {
      staffCard = null;
      renderStaff(null);
      return;
    }
    if (staffCard?.generation === staff.generation && staffCard.userId === staff.userId && staffCard.active === staff.active) return;
    staffCard = { ...staff, scope };
    renderStaff(staffCard);
    if (staff.userId && staff.active) void loadStaffConfig(staffCard);
  }

  staffAction.addEventListener('click', async () => {
    const card = staffCard;
    if (!staffCurrent(card) || card.busy || !card.active || !card.data?.employee_options.some(item => item.id === card.userId)) return;
    const { user_id: assigned, assignment_id: expected_assignment_id } = card.data;
    if (assigned && assigned !== card.userId && !card.confirm) {
      card.confirm = true;
      renderStaff(card);
      return;
    }
    const user_id = assigned === card.userId ? null : card.userId;
    card.busy = true;
    renderStaff(card);
    const result = await apiCall('PUT', `${ROOT}/config`, { user_id, expected_assignment_id }, card.scope.session);
    if (!staffCurrent(card)) return;
    card.busy = false;
    if (result.status === 401 || result.status === 403) { setStaffCard(null); return; }
    // После конфликта не повторяем запись: перечитываем назначение и спрашиваем заново.
    await loadStaffConfig(card, result.status === 409
      ? 'Ответственный изменился. Проверьте текущее назначение.'
      : result.ok && isConfig(result.data) && result.data.user_id === user_id
        ? '' : 'Не удалось подтвердить сохранение. Проверьте текущее назначение.');
    if (staffCurrent(card)) void loadMine(card.scope);
  });
  staffCancel.addEventListener('click', () => {
    if (!staffCurrent(staffCard) || staffCard.busy) return;
    staffCard.confirm = false;
    renderStaff(staffCard);
  });

  function sync() {
    const id = identity();
    if (!id || id.key !== scope?.key || id.canManage !== scope?.canManage) {
      clearMine();
      clearConfig();
      setStaffCard(null);
      scope = id ? { ...id } : null;
      if (scope) {
        void loadMine(scope);
        void loadConfig(scope);
      }
    }
  }

  form.addEventListener('change', () => syncSave(scope));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const s = scope;
    if (!canEdit(s) || !isInventoryOpen() || !s.config || s.configBusy) { sync(); return; }
    const user_id = select.value || null;
    if (user_id === s.config.user_id || (user_id && !s.config.employee_options.some(employee => employee.id === user_id))) return;
    const expected_assignment_id = s.config.assignment_id;
    s.configBusy = true;
    save.disabled = select.disabled = true;
    message.textContent = 'Сохранение…';
    const result = await apiCall('PUT', `${ROOT}/config`, { user_id, expected_assignment_id }, s.session);
    if (!current(s)) return;
    s.configBusy = false;
    if (!canEdit(s) || result.status === 401 || result.status === 403) {
      s.config = null;
      clearConfig();
      return;
    }
    if (!result.ok || !isConfig(result.data) || result.data.user_id !== user_id
        || result.data.assignment_id === null || result.data.assignment_id === expected_assignment_id) {
      // Не заменяем версию под старым выбором: новое сохранение — только после GET и явного выбора.
      s.config = null;
      await loadConfig(s, result.status === 409
        ? 'Назначение изменилось. Проверьте нового ответственного перед сохранением.'
        : 'Не удалось подтвердить сохранение. Проверьте текущее назначение.');
      if (current(s)) void loadMine(s);
      return;
    }
    retry.hidden = true;
    renderConfig(s, result.data);
    message.textContent = 'Настройка сохранена.';
    void loadMine(s);
  });
  retry.addEventListener('click', () => { void loadConfig(); });

  const openCabinet = () => {
    if (!current(scope) || !scope.mine) { sync(); return; }
    openProfile();
    byId('lowStockCabinetTitle').focus();
    void loadMine();
  };
  bell.addEventListener('click', openCabinet);
  byId('lowStockOpen').addEventListener('click', openCabinet);
  refresh.addEventListener('click', () => { sync(); void loadMine(); });
  command.addEventListener('focus', () => command.select());
  telegramId.addEventListener('input', clearLink);
  link.addEventListener('click', async () => {
    const s = scope;
    if (!current(s) || !s.mine || s.mine.telegram_connected || s.linking) { sync(); return; }
    const id = telegramId.value.trim();
    clearLink();
    if (!/^[1-9][0-9]{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) {
      linkError.textContent = 'Укажите числовой ID личного аккаунта Telegram.';
      linkError.hidden = false;
      telegramId.focus();
      return;
    }
    const attempt = {};
    s.linking = attempt;
    link.disabled = telegramId.disabled = true;
    const result = await apiCall('POST', `${ROOT}/link`, { telegram_user_id: id }, s.session);
    if (!current(s) || s.linking !== attempt) return;
    s.linking = null;
    link.disabled = telegramId.disabled = false;
    if (!result.ok || typeof result.data?.command !== 'string' || !result.data.command.trim()) {
      linkError.textContent = result.data?.code === 'TELEGRAM_UNAVAILABLE'
        ? 'Бот для склада недоступен. Обратитесь к администратору.'
        : 'Не удалось получить команду для Telegram. Повторите попытку.';
      linkError.hidden = false;
      if (result.status === 403) void loadMine(s);
      return;
    }
    command.value = result.data.command;
    const username = typeof result.data.bot_username === 'string' ? result.data.bot_username.replace(/^@/, '') : '';
    if (username && /^[a-zA-Z0-9_]{5,32}$/.test(username)) {
      bot.href = `https://t.me/${username}`;
      bot.hidden = false;
    }
    details.hidden = false;
  });

  window.addEventListener('inventory-auth-change', sync);
  window.addEventListener('storage', event => {
    if (event.key === null || ['auth_session', 'access_token', 'user'].includes(event.key)) sync();
  });
  const refreshVisible = () => {
    if (document.visibilityState !== 'visible') return;
    sync();
    void loadMine();
  };
  document.addEventListener('visibilitychange', refreshVisible);
  window.setInterval(refreshVisible, 45000);
  return { sync, setStaffCard, openInventory: () => { sync(); void loadConfig(); } };
}
