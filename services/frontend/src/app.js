import {
  VIEW_TITLES, CLIENT_SEGMENTS, MOVEMENT_LABEL, WEEKDAYS_SHORT, STATUS_LABEL,
  MONTHS_RU, MONTHS_RU_GENITIVE, MONTHS_RU_SHORT, WEEKDAYS_RU, WEEKDAYS_FULL,
  MONTH_NOM, STATUS_COLOR, SOURCE_LABEL,
} from './modules/constants.js';
import {
  escapeHtml, formatPrice, fmtMoney, todayLocalISO, dateToISO, addDaysISO,
} from './modules/utils.js';
import QRCode from 'qrcode';
import { openScenarioSettings } from './scenario-settings.js';
import { showAiDialogs } from './ai-dialogs.js';
import { loadAiControl } from './ai-control.js';
import { openTemplateEditor } from './template-editor.js';
import { bookingDuration, bookingSlotTimes, sortJournalBookings, bookingServiceRows, canBackdateBooking } from './modules/booking-ui.js';
import { toast } from './modules/toast.js';
import { canAcceptBookingPayment, BOOKING_PAYMENT_PERMISSION_MESSAGE } from './modules/booking-payment.js';
import { boundReceiptProof, savedReceiptProof, receiptPrecisionValid } from './modules/receipt-proof.js';
import { trapFocus } from './modules/focus-trap.js';
import { enhanceDurationInputs } from './modules/duration-picker.js';
import { createInventoryLowStock } from './modules/inventory-low-stock.js';
import {
  stringToColor, decodeJwt, clientInitial, formatRuDate, formatDateShort,
  isWeekend, formatPhonePretty, formatFileSize, plural, capitalizeName,
} from './modules/format.js';
import { parseCsv, detectColumnMap } from './modules/csv.js';
import {
  rollingRange, calendarRange, daysInRange, monthRange,
} from './modules/periods.js';

(() => {
  'use strict';

  enhanceDurationInputs();
  document.addEventListener('reset', event => {
    if (event.target.id === 'addServiceForm') setTimeout(() => enhanceDurationInputs(event.target), 0);
  });

  const els = {
    // sidebar
    navItems: document.querySelectorAll('.nav-item'),
    userMini: document.getElementById('userMini'),
    userMiniAvatar: document.getElementById('userMiniAvatar'),
    userMiniName: document.getElementById('userMiniName'),
    userMiniRole: document.getElementById('userMiniRole'),
    dotBackend: document.getElementById('dotBackend'),
    statusLabel: document.getElementById('statusLabel'),

    // topbar
    viewTitle: document.getElementById('viewTitle'),
    apilogToggle: document.getElementById('apilogToggle'),
    topbarUser: document.getElementById('topbarUser'),
    topbarUserAvatar: document.getElementById('topbarUserAvatar'),
    topbarUserName: document.getElementById('topbarUserName'),
    topbarSalon: document.getElementById('topbarSalon'),

    // journal extras (DIKIDI-style)
    journalDateLabel: document.getElementById('journalDateLabel'),
    journalDateBtn: document.getElementById('journalDateBtn'),
    journalPrevDay: document.getElementById('journalPrevDay'),
    journalNextDay: document.getElementById('journalNextDay'),
    journalPeriodBtns: document.querySelectorAll('.journal-period-btn'),
    journalFiltersPanel: document.getElementById('journalFiltersPanel'),
    journalCharts: document.getElementById('journalCharts'),
    filterMaster: document.getElementById('filterMaster'),
    filterStatus: document.getElementById('filterStatus'),
    filterSource: document.getElementById('filterSource'),
    filterClient: document.getElementById('filterClient'),
    filterAnon: document.getElementById('filterAnon'),
    filterReset: document.getElementById('filterReset'),
    legendMasters: document.getElementById('legendMasters'),
    legendServices: document.getElementById('legendServices'),
    legendSources: document.getElementById('legendSources'),
    miniCal: document.getElementById('miniCal'),
    financeTotal: document.getElementById('financeTotal'),
    financeCash: document.getElementById('financeCash'),
    financeCard: document.getElementById('financeCard'),
    financeDonutCash: document.getElementById('financeDonutCash'),
    financeRefresh: document.getElementById('financeRefresh'),
    addSaleBtn: document.getElementById('addSaleBtn'),

    // schedule extras (DIKIDI-style)
    schPrevMonth: document.getElementById('schPrevMonth'),
    schNextMonth: document.getElementById('schNextMonth'),
    schPrevMonthLabel: document.getElementById('schPrevMonthLabel'),
    schNextMonthLabel: document.getElementById('schNextMonthLabel'),
    schMonthLabel: document.getElementById('schMonthLabel'),
    schMastersCount: document.getElementById('schMastersCount'),
    schAddMaster: document.getElementById('schAddMaster'),

    // views
    views: document.querySelectorAll('.view'),

    // auth
    authGuest: document.getElementById('authGuest'),
    authUser: document.getElementById('authUser'),
    authError: document.getElementById('authError'),
    userError: document.getElementById('userError'),
    loginForm: document.getElementById('loginForm'),
    registerForm: document.getElementById('registerForm'),
    refreshBtn: document.getElementById('refreshBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    userName: document.getElementById('userName'),
    userMeta: document.getElementById('userMeta'),
    userAvatar: document.getElementById('userAvatar'),
    claimSub: document.getElementById('claimSub'),
    claimCompany: document.getElementById('claimCompany'),
    claimRole: document.getElementById('claimRole'),
    claimExp: document.getElementById('claimExp'),
    tabs: document.querySelectorAll('.tab'),
    panes: document.querySelectorAll('.tab-pane'),

    // services / masters
    servicesList: document.getElementById('servicesList'),
    servicesCounter: document.getElementById('servicesCounter'),
    addServiceForm: document.getElementById('addServiceForm'),
    addServiceBlock: document.getElementById('addServiceBlock'),
    addServiceToggle: document.getElementById('addServiceToggle'),
    addServiceCancel: document.getElementById('addServiceCancel'),

    mastersList: document.getElementById('mastersList'),
    mastersCounter: document.getElementById('mastersCounter'),
    addMasterForm: document.getElementById('addMasterForm'),
    addMasterBlock: document.getElementById('addMasterBlock'),
    addMasterToggle: document.getElementById('addMasterToggle'),
    addMasterCancel: document.getElementById('addMasterCancel'),

    // journal
    journalList: document.getElementById('journalList'),
    journalCalendar: document.getElementById('journalCalendar'),
    journalCounter: document.getElementById('journalCounter'),
    journalDate: document.getElementById('journalDate'),
    calToggleBtns: document.querySelectorAll('.cal-toggle-btn'),
    addBookingForm: document.getElementById('addBookingForm'),
    addBookingBlock: document.getElementById('addBookingBlock'),
    addBookingBackdrop: document.getElementById('addBookingBackdrop'),
    addBookingClose: document.getElementById('addBookingClose'),
    addBookingToggle: document.getElementById('addBookingToggle'),
    addBookingCancel: document.getElementById('addBookingCancel'),
    bMaster: document.getElementById('bMaster'),
    bManager: document.getElementById('bManager'),
    bDate: document.getElementById('bDate'),
    bTime: document.getElementById('bTime'),
    bClientSearch: document.getElementById('bClientSearch'),
    bClientSuggest: document.getElementById('bClientSuggest'),
    bClientNew: document.getElementById('bClientNew'),

    // schedule
    schMaster: document.getElementById('schMaster'),
    schFrom: document.getElementById('schFrom'),
    schTo: document.getElementById('schTo'),
    schGrid: document.getElementById('schGrid'),
    schSave: document.getElementById('schSave'),
    schApplyTemplate: document.getElementById('schApplyTemplate'),

    // inventory
    productsList: document.getElementById('productsList'),
    productsCounter: document.getElementById('productsCounter'),
    addProductForm: document.getElementById('addProductForm'),
    addProductBlock: document.getElementById('addProductBlock'),
    addProductToggle: document.getElementById('addProductToggle'),
    addProductCancel: document.getElementById('addProductCancel'),
    addReceiptForm: document.getElementById('addReceiptForm'),
    addReceiptBlock: document.getElementById('addReceiptBlock'),
    addReceiptToggle: document.getElementById('addReceiptToggle'),
    addReceiptCancel: document.getElementById('addReceiptCancel'),
    addReceiptItem: document.getElementById('addReceiptItem'),
    receiptItems: document.getElementById('receiptItems'),
    rSupplier: document.getElementById('rSupplier'),
    rSupplierAddToggle: document.getElementById('rSupplierAddToggle'),
    rSupplierAddInline: document.getElementById('rSupplierAddInline'),
    rSupplierNewName: document.getElementById('rSupplierNewName'),
    rSupplierAddSave: document.getElementById('rSupplierAddSave'),
    rSupplierAddCancel: document.getElementById('rSupplierAddCancel'),
    techCardsList: document.getElementById('techCardsList'),
    techCardsCounter: document.getElementById('techCardsCounter'),
    editTechCardForm: document.getElementById('editTechCardForm'),
    editTechCardBlock: document.getElementById('editTechCardBlock'),
    editTechCardToggle: document.getElementById('editTechCardToggle'),
    editTechCardCancel: document.getElementById('editTechCardCancel'),
    addTechCardItem: document.getElementById('addTechCardItem'),
    techCardItems: document.getElementById('techCardItems'),
    tcService: document.getElementById('tcService'),
    movementsList: document.getElementById('movementsList'),
    movementsCounter: document.getElementById('movementsCounter'),

    // clients
    clientsSubnav: document.getElementById('clientsSubnav'),
    clientsSearch: document.getElementById('clientsSearch'),
    clientsAddBtn: document.getElementById('clientsAddBtn'),
    clientsList: document.getElementById('clientsList'),
    clientsPagination: document.getElementById('clientsPagination'),
    clientsSegments: document.getElementById('clientsSegments'),
    clientsMoreBtn: document.getElementById('clientsMoreBtn'),
    clientsMoreMenu: document.getElementById('clientsMoreMenu'),
    clientsExportCsv: document.getElementById('clientsExportCsv'),
    clientModal: document.getElementById('clientModal'),
    clientModalBackdrop: document.getElementById('clientModalBackdrop'),
    clientModalClose: document.getElementById('clientModalClose'),
    clientModalTitle: document.getElementById('clientModalTitle'),
    clientForm: document.getElementById('clientForm'),
    clientId: document.getElementById('clientId'),
    clFullName: document.getElementById('clFullName'),
    clPhone: document.getElementById('clPhone'),
    clBirthday: document.getElementById('clBirthday'),
    clGender: document.getElementById('clGender'),
    clEmail: document.getElementById('clEmail'),
    clComment: document.getElementById('clComment'),
    clientCancel: document.getElementById('clientCancel'),
    clientDelete: document.getElementById('clientDelete'),
    clientFormError: document.getElementById('clientFormError'),
    clientTabBar: document.getElementById('clientTabBar'),
    clientTabHistory: document.getElementById('clientTabHistory'),
    clientHistoryTab: document.getElementById('clientHistoryTab'),
    clientHistoryList: document.getElementById('clientHistoryList'),
    clientTabAnalyzes: document.getElementById('clientTabAnalyzes'),
    clientAnalyzesTab: document.getElementById('clientAnalyzesTab'),
    clFilesList: document.getElementById('clFilesList'),
    clFileUpload: document.getElementById('clFileUpload'),
    clCopyUploadLink: document.getElementById('clCopyUploadLink'),

    // promotion view
    promoAddBtn: document.getElementById('promoAddBtn'),
    promosList: document.getElementById('promosList'),
    promosCounter: document.getElementById('promosCounter'),
    promoModal: document.getElementById('promoModal'),
    promoModalBackdrop: document.getElementById('promoModalBackdrop'),
    promoModalClose: document.getElementById('promoModalClose'),
    promoModalTitle: document.getElementById('promoModalTitle'),
    promoForm: document.getElementById('promoForm'),
    promoId: document.getElementById('promoId'),
    promoCode: document.getElementById('promoCode'),
    promoName: document.getElementById('promoName'),
    promoDiscount: document.getElementById('promoDiscount'),
    promoFrom: document.getElementById('promoFrom'),
    promoTo: document.getElementById('promoTo'),
    promoMaxUses: document.getElementById('promoMaxUses'),
    promoSubmit: document.getElementById('promoSubmit'),
    promoDelete: document.getElementById('promoDelete'),
    promoCancel: document.getElementById('promoCancel'),
    promoFormError: document.getElementById('promoFormError'),
    salePromoCode: document.getElementById('salePromoCode'),
    salePromoApply: document.getElementById('salePromoApply'),
    salePromoMsg: document.getElementById('salePromoMsg'),
    saleBonusSection: document.getElementById('saleBonusSection'),
    saleBonusBalance: document.getElementById('saleBonusBalance'),
    saleBonusSpend: document.getElementById('saleBonusSpend'),
    saleBonusHint: document.getElementById('saleBonusHint'),
    // client modal bonus section
    clBonusSection: document.getElementById('clBonusSection'),
    clBonusDisplay: document.getElementById('clBonusDisplay'),
    clBonusAdjBtn: document.getElementById('clBonusAdjBtn'),
    clBonusAdjForm: document.getElementById('clBonusAdjForm'),
    clBonusAdjAmount: document.getElementById('clBonusAdjAmount'),
    clBonusAdjNote: document.getElementById('clBonusAdjNote'),
    clBonusAdjSave: document.getElementById('clBonusAdjSave'),
    clBonusAdjCancel: document.getElementById('clBonusAdjCancel'),
    clBalanceSection: document.getElementById('clBalanceSection'),
    clBalanceDisplay: document.getElementById('clBalanceDisplay'),
    clBalanceTopupBtn: document.getElementById('clBalanceTopupBtn'),
    clBalanceTopupForm: document.getElementById('clBalanceTopupForm'),
    clBalanceAmount: document.getElementById('clBalanceAmount'),
    clBalanceAccount: document.getElementById('clBalanceAccount'),
    clBalanceNote: document.getElementById('clBalanceNote'),
    clBalanceSave: document.getElementById('clBalanceSave'),
    clBalanceCancel: document.getElementById('clBalanceCancel'),
    clBalanceOps: document.getElementById('clBalanceOps'),
    // bonus program tab
    clientsTabBonus: document.getElementById('clientsTabBonus'),
    bonusSettingsSave: document.getElementById('bonusSettingsSave'),
    bonusAccrualRate: document.getElementById('bonusAccrualRate'),
    bonusMaxSpend: document.getElementById('bonusMaxSpend'),
    bonusSettingsSaved: document.getElementById('bonusSettingsSaved'),
    bonusTopList: document.getElementById('bonusTopList'),
    bonusTopCounter: document.getElementById('bonusTopCounter'),

    // api log
    apiLog: document.getElementById('apiLog'),
    apilogDrawer: document.getElementById('apilogDrawer'),
    apilogClose: document.getElementById('apilogClose'),

    // booking view modal
    bkModalBackdrop: document.getElementById('bkModalBackdrop'),
    bkModal: document.getElementById('bkModal'),
    bkModalTitle: document.getElementById('bkModalTitle'),
    bkModalDot: document.getElementById('bkModalDot'),
    bkModalBody: document.getElementById('bkModalBody'),
    bkModalFoot: document.getElementById('bkModalFoot'),
    bkModalClose: document.getElementById('bkModalClose'),
    bkModalClose2: document.getElementById('bkModalClose2'),
    bkModalRepeat: document.getElementById('bkModalRepeat'),

    // finance section
    financeSubnav: document.getElementById('financeSubnav'),
    finTabOverview: document.getElementById('finTabOverview'),
    finTabAccounts: document.getElementById('finTabAccounts'),
    finTabOps: document.getElementById('finTabOps'),
    finKpiIncome: document.getElementById('finKpiIncome'),
    finKpiExpense: document.getElementById('finKpiExpense'),
    finKpiProfit: document.getElementById('finKpiProfit'),
    finTransCounter: document.getElementById('finTransCounter'),
    finTransList: document.getElementById('finTransList'),
    finAccountsCounter: document.getElementById('finAccountsCounter'),
    finAccountsList: document.getElementById('finAccountsList'),
    finOpsCounter: document.getElementById('finOpsCounter'),
    finOpsList: document.getElementById('finOpsList'),
    finAddIncomeBtn: document.getElementById('finAddIncomeBtn'),
    finAddExpenseBtn: document.getElementById('finAddExpenseBtn'),
    finTransferBtn: document.getElementById('finTransferBtn'),
    finAddAccountBtn: document.getElementById('finAddAccountBtn'),
    // finance modals
    finIncomeBackdrop: document.getElementById('finIncomeBackdrop'),
    finIncomeModal: document.getElementById('finIncomeModal'),
    finIncomeForm: document.getElementById('finIncomeForm'),
    finIncomeClose: document.getElementById('finIncomeClose'),
    finIncomeCancel: document.getElementById('finIncomeCancel'),
    finIncomeDate: document.getElementById('finIncomeDate'),
    finIncomeAmount: document.getElementById('finIncomeAmount'),
    finIncomeAccount: document.getElementById('finIncomeAccount'),
    finIncomeCategory: document.getElementById('finIncomeCategory'),
    finIncomeNote: document.getElementById('finIncomeNote'),
    finExpenseBackdrop: document.getElementById('finExpenseBackdrop'),
    finExpenseModal: document.getElementById('finExpenseModal'),
    finExpenseForm: document.getElementById('finExpenseForm'),
    finExpenseClose: document.getElementById('finExpenseClose'),
    finExpenseCancel: document.getElementById('finExpenseCancel'),
    finExpenseDate: document.getElementById('finExpenseDate'),
    finExpenseAmount: document.getElementById('finExpenseAmount'),
    finExpenseAccount: document.getElementById('finExpenseAccount'),
    finExpenseCategory: document.getElementById('finExpenseCategory'),
    finExpenseNote: document.getElementById('finExpenseNote'),
    finTransferBackdrop: document.getElementById('finTransferBackdrop'),
    finTransferModal: document.getElementById('finTransferModal'),
    finTransferForm: document.getElementById('finTransferForm'),
    finTransferClose: document.getElementById('finTransferClose'),
    finTransferCancel: document.getElementById('finTransferCancel'),
    finTransferDate: document.getElementById('finTransferDate'),
    finTransferAmount: document.getElementById('finTransferAmount'),
    finTransferFrom: document.getElementById('finTransferFrom'),
    finTransferTo: document.getElementById('finTransferTo'),
    finTransferNote: document.getElementById('finTransferNote'),
    finAccountBackdrop: document.getElementById('finAccountBackdrop'),
    finAccountModal: document.getElementById('finAccountModal'),
    finAccountForm: document.getElementById('finAccountForm'),
    finAccountClose: document.getElementById('finAccountClose'),
    finAccountCancel: document.getElementById('finAccountCancel'),
    finAccountName: document.getElementById('finAccountName'),
    finAccountInitBal: document.getElementById('finAccountInitBal'),
    // income/expense counterparty selects
    finIncomeCparty: document.getElementById('finIncomeCparty'),
    finExpenseCparty: document.getElementById('finExpenseCparty'),
    // categories tab
    finTabCategories: document.getElementById('finTabCategories'),
    finCatIncomeList: document.getElementById('finCatIncomeList'),
    finCatExpenseList: document.getElementById('finCatExpenseList'),
    finCatAddIncomeBtn: document.getElementById('finCatAddIncomeBtn'),
    finCatAddExpenseBtn: document.getElementById('finCatAddExpenseBtn'),
    finCatIncomeForm: document.getElementById('finCatIncomeForm'),
    finCatExpenseForm: document.getElementById('finCatExpenseForm'),
    finCatIncomeName: document.getElementById('finCatIncomeName'),
    finCatExpenseName: document.getElementById('finCatExpenseName'),
    finCatIncomeCancel: document.getElementById('finCatIncomeCancel'),
    finCatExpenseCancel: document.getElementById('finCatExpenseCancel'),
    // counterparties tab
    finTabCounterparties: document.getElementById('finTabCounterparties'),
    finCpartyCounter: document.getElementById('finCpartyCounter'),
    finCpartyList: document.getElementById('finCpartyList'),
    finCpartyAddBtn: document.getElementById('finCpartyAddBtn'),
    finCpartyBackdrop: document.getElementById('finCpartyBackdrop'),
    finCpartyModal: document.getElementById('finCpartyModal'),
    finCpartyForm: document.getElementById('finCpartyForm'),
    finCpartyClose: document.getElementById('finCpartyClose'),
    finCpartyCancel: document.getElementById('finCpartyCancel'),
    finCpartyId: document.getElementById('finCpartyId'),
    finCpartyName: document.getElementById('finCpartyName'),
    finCpartyKind: document.getElementById('finCpartyKind'),
    finCpartyInn: document.getElementById('finCpartyInn'),
    finCpartyPhone: document.getElementById('finCpartyPhone'),
    finCpartyEmail: document.getElementById('finCpartyEmail'),
    finCpartyNotes: document.getElementById('finCpartyNotes'),
  };

  const CAL_START_HOUR = 9;
  const CAL_END_HOUR = 22;
  const CAL_PX_PER_MIN = 1; // 60px = 1 час
  const CAL_TIME_AXIS_W = 56;
  const CAL_HEAD_H = 64;
  const CAL_HOUR_H = 60;

  let miniCalAnchor = null; // YYYY-MM, какой месяц показан в мини-календаре
  let scheduleMonth = null; // YYYY-MM, текущий месяц расписания

  let cachedServices = [];
  let cachedServiceCategories = [];
  let svcEditMasters = [];
  let svcEditMaterialsOrig = '';
  let cachedMasters = [];
  let mastersLoadedAt = 0;
  let cachedBookings = [];
  let cachedTimeBlocks = [];
  let journalClock = null;
  let journalRelativeDay = 0; // 0/1 — сегодня/завтра клиники; null — явно выбранное число
  let cachedProducts = [];
  let cachedSuppliers = [];
  let cachedTechCards = [];
  let journalMode = localStorage.getItem('journalMode') || 'calendar'; // calendar | list
  let journalPeriod = localStorage.getItem('journalPeriod') || 'day';   // day | week | month
  let journalCity = '';
  let scheduleCity = '';
  let journalSort = 'starts_at';
  const journalFilters = { master_id: '', status: '', source: '', client: '', anon: false };
  let jrnSelectedMasters = null; // Set<id> — null означает «все»; управляется jrnRenderMasterFilter
  let scheduleItems = []; // [{ work_date, start_time, end_time, is_day_off, saved, dirty }]
  let currentView = 'profile';
  let financeTab = 'overview';

  // Возвращает {from, to} для текущего периода и якорной даты journalDate.
  // day → один день; week → пн-вс той недели; month → 1-е и последнее число того месяца.
  function getJournalRange() {
    const anchor = els.journalDate.value || journalToday();
    if (journalPeriod === 'day') return { from: anchor, to: anchor };
    if (journalPeriod === 'week') {
      const dow = journalCivilDate(anchor).getUTCDay(); // 0=Sun..6=Sat → к понедельнику
      const offset = dow === 0 ? -6 : 1 - dow;
      const from = addJournalDays(anchor, offset);
      return { from, to: addJournalDays(from, 6) };
    }
    if (journalPeriod === 'month') {
      const { from, to } = monthRange(anchor.slice(0, 7));
      return { from, to };
    }
    return { from: anchor, to: anchor };
  }

  function formatRangeLabel({ from, to }) {
    const [fy, fm, fd] = from.split('-').map(Number);
    const fdt = journalCivilDate(from);
    if (journalPeriod === 'day') {
      return `${WEEKDAYS_RU[fdt.getUTCDay()]}, ${fd} ${MONTHS_RU_GENITIVE[fm - 1]}`;
    }
    if (journalPeriod === 'month') {
      return `${MONTH_NOM[fm - 1]} ${fy}`;
    }
    const [, tm, td] = to.split('-').map(Number);
    if (fm === tm) return `${fd}–${td} ${MONTHS_RU_GENITIVE[fm - 1]}`;
    return `${fd} ${MONTHS_RU_GENITIVE[fm - 1]} – ${td} ${MONTHS_RU_GENITIVE[tm - 1]}`;
  }


  function makeJournalClock(zone) {
    if (typeof zone !== 'string' || !zone) return null;
    const offset = /^([+-])([01]\d|2[0-3]):([0-5]\d)$/.exec(zone);
    const shift = offset ? (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) : 0;
    try {
      const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: offset ? 'UTC' : zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      });
      return { zone, parts: (date) => Object.fromEntries(formatter.formatToParts(
        shift ? new Date(date.getTime() + shift * 60_000) : date,
      ).map(({ type, value }) => [type, value])) };
    } catch { return null; }
  }

  function journalWall(instant, clock = journalClock) {
    const d = new Date(instant);
    if (!Number.isFinite(d.getTime())) return { date: '', time: '', minutes: NaN, offset: NaN };
    const pad = (n) => String(n).padStart(2, '0');
    if (!clock) return { date: dateToISO(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      minutes: d.getHours() * 60 + d.getMinutes(), offset: -d.getTimezoneOffset() * 60_000 };
    const p = clock.parts(d);
    const date = `${p.year}-${p.month}-${p.day}`;
    const time = `${p.hour}:${p.minute}`;
    const offset = Date.parse(`${date}T${time}:${p.second}Z`) - (d.getTime() - d.getUTCMilliseconds());
    return { date, time, minutes: Number(p.hour) * 60 + Number(p.minute), offset };
  }

  const journalToday = () => journalWall(Date.now()).date;
  const formatJournalTimeRange = (starts, ends) => `${journalWall(starts).time}–${journalWall(ends).time}`;
  function journalWallInstant(local) {
    if (!journalClock) return Date.parse(`${local}:00+03:00`); // прежний контракт при старом API
    const nominal = Date.parse(`${local}:00Z`);
    if (!Number.isFinite(nominal)) return NaN;
    const day = 86_400_000;
    const offsets = new Set([nominal - day, nominal, nominal + day].map(ms => journalWall(ms).offset));
    const matches = [...offsets].map(offset => nominal - offset).filter(ms => {
      const { date, time } = journalWall(ms);
      return `${date}T${time}` === local;
    });
    // Без точного слота блок времени использует позднее вхождение, как SQL графика.
    return matches.length ? Math.max(...matches) : NaN;
  }
  // ISO здесь — выбранное календарное число, а не мгновение в зоне браузера.
  const journalCivilDate = (iso) => new Date(`${iso}T00:00:00Z`);
  function addJournalDays(iso, days) {
    const day = journalCivilDate(iso);
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  }

  const store = {
    get session() { return localStorage.getItem('auth_session'); },
    newSession() {
      // Храним поколение в localStorage: выход и повторный вход видны и другим вкладкам.
      localStorage.setItem('auth_session', crypto.getRandomValues(new Uint32Array(4)).join('-'));
    },
    signIn(data) {
      this.newSession();
      this.user = data.user;
      this.refresh = data.refresh_token;
      this.access = data.access_token;
    },
    get access() { return localStorage.getItem('access_token'); },
    set access(v) { v ? localStorage.setItem('access_token', v) : localStorage.removeItem('access_token'); window.dispatchEvent(new Event('inventory-auth-change')); },
    get refresh() { return localStorage.getItem('refresh_token'); },
    set refresh(v) { v ? localStorage.setItem('refresh_token', v) : localStorage.removeItem('refresh_token'); },
    get user() {
      const raw = localStorage.getItem('user');
      try { return raw ? JSON.parse(raw) : null; } catch { return null; }
    },
    set user(v) { v ? localStorage.setItem('user', JSON.stringify(v)) : localStorage.removeItem('user'); },
    clear() { this.newSession(); this.user = null; this.refresh = null; this.access = null; },
  };

  function logCall(method, path, status) {
    const ts = new Date().toLocaleTimeString();
    const line = `[${ts}] ${method.padEnd(4)} ${path} → ${status}`;
    const cur = els.apiLog.textContent;
    els.apiLog.textContent = (cur === 'Ожидание запросов…' ? '' : cur + '\n') + line;
    els.apiLog.scrollTop = els.apiLog.scrollHeight;
  }

  async function call(method, path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      logCall(method, path, 'NETWORK_ERROR');
      return { ok: false, status: 0, data: { error: 'network error' } };
    }
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    logCall(method, path, res.status);
    return { ok: res.ok, status: res.status, data };
  }



  // Блок пользователя внизу сайдбара ведёт в профиль: отдельного пункта в
  // списке разделов больше нет, а обработчик выше слушает только .nav-item.
  document.getElementById('userMini')?.addEventListener('click', (e) => {
    e.preventDefault();
    setView('profile');
    document.body.classList.remove('sidebar-open');
  });

  // ===== View switching =====
  function setView(view, opts = {}) {
    if (view === 'aiassistant') {
      const claims = decodeJwt(store.access) || {};
      if (claims.role !== 'owner' && claims.permissions?.['ai.view'] !== true) view = 'today';
    }
    // Профиль остаётся запасным вариантом только для неавторизованного экрана;
    // вошедший сотрудник по умолчанию попадает на «Сегодня» — рабочую сводку
    // дня, а не в настройки своей учётки.
    if (!VIEW_TITLES[view]) view = store.user ? 'today' : 'profile';
    currentView = view;
    document.querySelectorAll('[data-mobile-view]').forEach((button) => {
      const allowed = [...els.navItems].some((item) => item.dataset.view === button.dataset.mobileView && !item.hidden);
      button.hidden = !allowed;
      button.classList.toggle('active', button.dataset.mobileView === view);
    });
    // Держим адресную строку в соответствии с разделом: иначе после F5
    // пользователь возвращался не туда, где был. Хеш писали только
    // ссылки меню, а setView о нём не знал — адрес и экран разъезжались.
    // replaceState, а не location.hash: присваивание хеша дёргает
    // hashchange и приводит к повторному setView по кругу.
    if (!opts.fromHash) {
      const target = `#${view}`;
      if (location.hash !== target) {
        history.replaceState(null, '', target);
      }
    }
    els.views.forEach((v) => {
      const match = v.dataset.view === view;
      v.classList.toggle('active', match);
      v.hidden = !match;
    });
    els.navItems.forEach((n) => {
      n.classList.toggle('active', n.dataset.view === view);
    });
    els.viewTitle.textContent = VIEW_TITLES[view];
    if (view === 'services') void Promise.all([loadServices(), salLoadCommissions(), ensureSiteBase()]);
    if (view === 'masters') void loadMasters();
    if (view === 'journal') {
      if (!els.journalDate.value) els.journalDate.value = journalToday();
      if (!miniCalAnchor) miniCalAnchor = els.journalDate.value.slice(0, 7);
      // нарисовать шелл сразу — мастеров/записей может не быть, но дата/мини-календарь/финансы должны быть видны
      renderJournal();
      // если мастеров нет — подгрузить (тогда шелл уже виден)
      void loadBookings();
      populateBookingForm();
    }
    if (view === 'schedule') {
      void initScheduleView();
    }
    if (view === 'inventory') {
      void loadInventoryAll();
      inventoryLowStock.openInventory();
    }
    if (view === 'clients') {
      switchClientsTab(clientsActiveTab);
      void loadClientsAll();
    }
    if (view === 'finance') {
      renderFinanceView();
    }
    if (view === 'salary') {
      void activateSalaryView();
    }
    if (view === 'telephony') {
      void activateTelephonyView();
    }
    if (view === 'settings') {
      void activateSettingsView();
    }
    if (view === 'messages') {
      // Восстановить выбранный канал: без этого после ухода в другой раздел
      // и возврата обе панели остаются в том состоянии, в каком их оставил
      // браузер, и видно сразу две.
      switchMessagesTab(messagesActiveTab);
    }
    if (view === 'aiassistant') {
      switchAiTab(aiActiveTab);
      void loadAiTemplates();
      void loadAiStatus();
      void loadAiChannel();
    }
    if (view === 'sales') {
      void activateSalesView();
    }
    if (view === 'promotion') {
      void activatePromotionView();
    }
    if (view === 'analytics') {
      void loadMasters().then(() => activateAnalyticsView());
      return;
    }
    if (view === 'today') {
      void loadTodayDashboard();
      return;
    }
  }

  // Sidebar nav clicks
  els.navItems.forEach((n) => {
    n.addEventListener('click', (e) => {
      e.preventDefault();
      if (n.classList.contains('disabled')) return;
      const v = n.dataset.view;
      if (v) setView(v);
      // мобильно: после выбора пункта меню — закрыть drawer
      document.body.classList.remove('sidebar-open');
      const back = document.getElementById('sidebarBackdrop');
      if (back) back.hidden = true;
    });
  });

  // ===== Mobile sidebar drawer =====
  const _burger = document.getElementById('topbarBurger');
  const _sbBack = document.getElementById('sidebarBackdrop');
  function _toggleSidebar(open) {
    const isOpen = open == null ? !document.body.classList.contains('sidebar-open') : !!open;
    document.body.classList.toggle('sidebar-open', isOpen);
    if (_sbBack) _sbBack.hidden = !isOpen;
    if (_burger) _burger.setAttribute('aria-expanded', String(isOpen));
  }
  if (_burger) _burger.addEventListener('click', () => _toggleSidebar());
  if (_sbBack) _sbBack.addEventListener('click', () => _toggleSidebar(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('sidebar-open')) _toggleSidebar(false);
  });

  // ===== Auth render =====
  function renderAuth() {
    invalidateBookingFormSession();
    // Скрытая вкладка остаётся в DOM при выходе и смене пользователя.
    if (aiActiveTab === 'dialogs') switchAiTab('templates');
    const user = store.user;
    const access = store.access;

    if (user && access) {
      document.body.classList.remove('guest');
      els.authGuest.hidden = true;
      els.authUser.hidden = false;

      const name = user.full_name || user.email || user.phone || user.id;
      els.userName.textContent = name;
      els.userMeta.textContent = [user.email, user.phone].filter(Boolean).join(' · ') || '—';
      els.userAvatar.textContent = (name || '?')[0].toUpperCase();
      els.userAvatar.style.background = stringToColor(user.id);

      const claims = decodeJwt(access);

      // Кто сейчас работает — в шапке сайдбара, рядом с логотипом.
      const who = document.getElementById('sidebarWho');
      if (who) who.hidden = false;
      // В шапке сайдбара — только имя, без почты и телефона. Если ФИО не
      // заполнено, показываем роль одной строкой: почта вида
      // «watest@samaya.test» ничего не говорит и выглядит как техданные.
      const whoName = document.getElementById('sidebarWhoName');
      const whoRole = document.getElementById('sidebarWhoRole');
      const roleWord = { owner: 'Владелец', admin: 'Администратор',
        master: 'Косметолог', client: 'Клиент' }[claims?.role];
      const personName = (user.full_name || '').trim();
      if (whoName) whoName.textContent = personName || roleWord || 'Сотрудник';
      if (whoRole) whoRole.textContent = personName ? (roleWord || '') : '';
      // Выход показываем вместе с учёткой: на экране входа он не нужен.
      const sbLogout = document.getElementById('sidebarLogoutBtn');
      if (sbLogout) sbLogout.hidden = false;

      // Role-based UI + RBAC фаза 2: гейтинг кнопок действий по правам
      const role = claims ? claims.role : 'client';
      const canMutate = role === 'owner' || role === 'admin';
      const perms = claims && claims.permissions;
      const can = (key) => role === 'owner' || !perms || perms[key] === true;
      els.addServiceToggle.style.display = (canMutate && can('services.manage')) ? '' : 'none';
      els.addMasterToggle.style.display = canMutate ? '' : 'none';
      [['finAddIncomeBtn', 'finance.manage'], ['finAddExpenseBtn', 'finance.manage'],
       ['finTransferBtn', 'finance.manage'], ['finAddAccountBtn', 'finance.manage']].forEach(([id, key]) => {
        const el = document.getElementById(id);
        if (el) el.style.display = can(key) ? '' : 'none';
      });

      // RBAC фаза 2: гейтинг навигации по правам
      applyNavPermissions(role, perms);

      // Карточка входящего: сервис сам ответит 403, если телефония не положена.
      startCallStream();

      // Preload data for sidebar counters
      void loadServices();
      void loadMasters();
    } else {
      document.body.classList.add('guest');
      els.authGuest.hidden = false;
      els.authUser.hidden = true;
      const whoOff = document.getElementById('sidebarWho');
      if (whoOff) whoOff.hidden = true;
      const sbLogoutOff = document.getElementById('sidebarLogoutBtn');
      if (sbLogoutOff) sbLogoutOff.hidden = true;
      stopCallStream();
      cachedServices = [];
      cachedMasters = [];
      ++journalLoad;
      ++journalAuthEpoch;
      ++schHistoryRequest;
      scheduleByMaster = new Map();
      schSelected.clear();
      scheduleLoadErrors.clear();
      els.schGrid.replaceChildren();
      document.getElementById('schHistory').open = false;
      ['schHistoryMaster', 'schHistoryResults', 'schSaveErrors', 'schAuditNotice', 'journalAuditNotice', 'journalPastConfirmed', 'journalUnknownCity', 'journalShiftConflicts'].forEach(id => document.getElementById(id).replaceChildren());
      cachedBookings = [];
      cachedTimeBlocks = [];
      journalClock = null;
      journalRelativeDay = 0;
      els.journalDate.value = '';
      miniCalAnchor = null;
      journalShiftRows = new Map();
      journalBookingState = 'loading';
      renderJournal();
      renderServices();
      renderMasters();
      // На неавторизованном — насильно профиль
      if (currentView !== 'profile') setView('profile');
    }
  }

  // RBAC фаза 2: какие права нужны для пунктов навигации (view → permission).
  // Не гейтим: today, profile, masters, promotion, messages.
  const NAV_PERM = {
    journal: 'bookings.view',
    schedule: 'schedule.view',
    clients: 'clients.view',
    services: 'services.view',
    salary: 'salary.view',
    sales: 'bookings.view',
    analytics: 'analytics.view',
    finance: 'finance.view',
    inventory: 'inventory.view',
    settings: 'settings.manage',
    promotion: 'promotions.view',
    // Раздел скрыт у тех, кому не выдали доступ к ассистенту. Без этого
    // пункт меню был виден всем, а запросы внутри падали с 403.
    aiassistant: 'ai.view',
    // То же и с перепиской: раздел открывался, список диалогов оставался
    // пустым, и это выглядело поломкой, а не отсутствием доступа.
    messages: 'messages.view',
  };
  function hasPerm(perms, key) {
    // owner проверяется отдельно; fail-open если в токене нет прав (старый токен)
    return !perms || perms[key] === true;
  }
  function applyNavPermissions(role, perms) {
    const isOwner = role === 'owner';
    document.querySelectorAll('.nav-item[data-view]').forEach((el) => {
      const key = NAV_PERM[el.dataset.view];
      const allowed = !key || isOwner || hasPerm(perms, key);
      el.style.display = allowed ? '' : 'none';
    });
    // Если текущий раздел скрыт по правам — уводим на «Сегодня»
    const curKey = NAV_PERM[currentView];
    if (curKey && !isOwner && !hasPerm(perms, curKey)) setView('today');
  }

  // ===== Services =====
  async function loadServices() {
    if (!store.access) return;
    const { ok, data } = await apiCall('GET', '/api/salons/services', null);
    if (!ok) return;
    cachedServices = data?.items || [];
    renderServices();
    renderMasters();
  }


  const svcCollapsedGroups = new Set();
  function renderServices() {
    if (!els.servicesCounter) return;
    els.servicesCounter.textContent = String(cachedServices.length);
    if (cachedServices.length === 0) {
      els.servicesList.innerHTML = '<div class="empty">Услуг пока нет.</div>';
      return;
    }
    const commMap = new Map(cachedCommissions.map((c) => [c.service_id, c]));
    const svcRow = (s) => {
      const comm = commMap.get(s.id);
      const commBadge = comm
        ? `<span class="badge badge-green">${comm.commission_type === 'percent' ? comm.amount + '% менеджерам' : fmtMoney(comm.amount) + ' ₽ оформившему'}</span>`
        : '';
      return `
        <div class="row-item clickable ${s.is_active ? '' : 'inactive'}" data-svc-id="${s.id}">
          <div class="dot-color" style="background: ${escapeHtml(s.color || stringToColor(s.id))}"></div>
          <div class="row-main">
            <div class="row-name">${escapeHtml(s.name)}</div>
            ${!s.is_active || commBadge
    ? `<div class="row-meta">${s.is_active ? '' : '<span class="badge">удалена</span> '}${commBadge}</div>`
    : ''}
          </div>
          <button type="button" class="svc-menu-flag ${s.show_in_menu ? 'is-on' : ''}" data-menu-id="${s.id}"
            title="${s.show_in_menu ? 'Отображается в меню сайта' : 'Не отображается в меню сайта'} — нажмите, чтобы переключить">
            <span class="svc-menu-flag-dot" aria-hidden="true"></span><span class="svc-menu-flag-text">в меню</span>
          </button>
          <div class="row-stat">${formatPrice(s.price)} · ${s.duration_minutes} мин</div>
        </div>`;
    };
    // Группировка по группе услуг (category_name); «без группы» — в конец
    const NONE = ' none';
    const groups = new Map();
    for (const s of cachedServices) {
      const key = s.category_name || NONE;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === NONE) return 1;
      if (b === NONE) return -1;
      return a.localeCompare(b, 'ru');
    });
    els.servicesList.innerHTML = keys.map((key) => {
      const list = groups.get(key);
      const title = key === NONE ? 'Без группы' : key;
      const collapsed = svcCollapsedGroups.has(key);
      return `
        <div class="svc-group${collapsed ? ' collapsed' : ''}">
          <div class="svc-group-head" data-group-toggle="${escapeHtml(key)}">
            <span class="svc-group-caret">▸</span>
            <span class="svc-group-name">${escapeHtml(title)}</span>
            <span class="svc-group-count">${list.length}</span>
          </div>
          <div class="svc-group-body">${list.map(svcRow).join('')}</div>
        </div>`;
    }).join('');
    els.servicesList.querySelectorAll('[data-group-toggle]').forEach((head) => {
      head.addEventListener('click', () => {
        const key = head.dataset.groupToggle;
        if (svcCollapsedGroups.has(key)) svcCollapsedGroups.delete(key);
        else svcCollapsedGroups.add(key);
        head.closest('.svc-group').classList.toggle('collapsed');
      });
    });
    els.servicesList.querySelectorAll('[data-svc-id]').forEach((row) => {
      row.addEventListener('click', () => openSvcEditModal(row.dataset.svcId));
    });
    // Быстрое переключение «Отображать в меню» без открытия карточки
    els.servicesList.querySelectorAll('.svc-menu-flag').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const s = cachedServices.find((x) => x.id === btn.dataset.menuId);
        if (!s) return;
        const next = !s.show_in_menu;
        const r = await apiCall('PATCH', `/api/salons/services/${s.id}`, { show_in_menu: next });
        if (!r.ok) { toast(r.data?.error || 'Не удалось переключить отображение в меню'); return; }
        s.show_in_menu = next;
        renderServices();
        toast(next ? 'Услуга показана в меню сайта' : 'Услуга скрыта из меню сайта');
      });
    });
  }

  async function openSvcEditModal(serviceId) {
    const s = cachedServices.find((x) => x.id === serviceId);
    if (!s) return;
    const comm = cachedCommissions.find((c) => c.service_id === s.id);
    document.getElementById('svcEditId').value = s.id;
    document.getElementById('svcEditTitle').textContent = s.name;
    document.getElementById('svcEditName').value = s.name;
    document.getElementById('svcEditPrice').value = s.price;
    document.getElementById('svcEditDuration').value = s.duration_minutes;
    enhanceDurationInputs(document.getElementById('svcEditForm'));
    document.getElementById('svcEditColor').value = s.color || '#93494b';
    document.getElementById('svcEditCommType').value = comm?.commission_type || '';
    document.getElementById('svcEditCommAmount').value = comm?.amount || '';
    document.getElementById('svcEditDesc').value = s.description || '';
    document.getElementById('svcEditShowInMenu').checked = !!s.show_in_menu;
    renderSvcSite(s);
    renderSvcPreview(s);
    if (s.video_status === 'processing') pollSvcPreview(s.id, 60); else stopSvcPoll();
    document.getElementById('svcEditError').hidden = true;
    // У погашенной услуги вместо «Удалить» показываем возврат в работу.
    document.getElementById('svcEditDelete').hidden = !s.is_active;
    document.getElementById('svcEditRestore').hidden = !!s.is_active;
    updateSvcCommLabel();
    svcSwitchTab('settings');
    toggleSvcCatAdd(false);
    await populateSvcCategoryDropdown(s.category_id || '');
    document.getElementById('svcEditBackdrop').hidden = false;
    void loadSvcMasters(s.id); // подгрузка вкладки «Сотрудники»
    void loadSvcMaterials(s.id); // подгрузка вкладки «Материалы»
  }

  // ----- Вкладки модалки услуги -----
  function svcSwitchTab(tab) {
    document.querySelectorAll('#svcEditModal .modal-tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.svctab === tab));
    document.querySelectorAll('#svcEditModal .svc-tab-panel').forEach((p) => {
      p.hidden = p.dataset.svcpanel !== tab;
    });
  }
  document.querySelectorAll('#svcEditModal .modal-tab').forEach((b) => {
    b.addEventListener('click', () => svcSwitchTab(b.dataset.svctab));
  });

  // ----- Вкладка «Сайт»: каталог /services (флаг меню + изображение) -----
  function renderSvcSite(s) {
    const cur = document.getElementById('svcImageCurrent');
    const delBtn = document.getElementById('svcImageDelete');
    const fileEl = document.getElementById('svcImageFile');
    const linkWrap = document.getElementById('svcSiteLinkWrap');
    const link = document.getElementById('svcSiteLink');
    if (fileEl) fileEl.value = '';
    if (cur) {
      // ?v= — имя файла при замене не меняется, а /media/ кэшируется сутки
      cur.innerHTML = s.image_path
        ? `<img src="/media/${escapeHtml(s.image_path)}?v=${Date.now()}" alt="" style="max-width:180px;border-radius:8px;display:block;" />`
        : 'Изображение не загружено — в карточке каталога будет цветная заглушка.';
    }
    if (delBtn) delBtn.hidden = !s.image_path;
    if (linkWrap && link) {
      linkWrap.hidden = !s.slug;
      if (s.slug) link.href = `${siteBase}/services/${s.slug}`;
    }
  }

  // ----- Вкладка «Сайт»: описание + видео-ролик + ссылка для клиента -----
  function svcPreviewLink(id) { return `${location.origin}/service.html?id=${id}`; }
  function renderSvcPreview(s) {
    const curEl = document.getElementById('svcPreviewCurrent');
    const delBtn = document.getElementById('svcPreviewDelete');
    const linkWrap = document.getElementById('svcPreviewLinkWrap');
    const fileEl = document.getElementById('svcPreviewFile');
    const progEl = document.getElementById('svcPreviewProgress');
    if (fileEl) fileEl.value = '';
    if (progEl) { progEl.hidden = true; progEl.textContent = ''; }
    const status = s.video_status;
    const hasVideo = !!(s.preview_enabled && s.video_path);
    let txt;
    if (status === 'processing') txt = '⏳ Конвертация видео… (обновится автоматически)';
    else if (status === 'failed') txt = '⚠ Загружено без конвертации — показываем как есть';
    else if (hasVideo) txt = '✓ Видео готово';
    else txt = 'Видео не загружено';
    if (curEl) curEl.textContent = txt;
    if (delBtn) delBtn.hidden = !(hasVideo || status);
    if (linkWrap) linkWrap.hidden = !hasVideo;
    if (hasVideo) {
      const link = svcPreviewLink(s.id);
      document.getElementById('svcPreviewLink').value = link;
      document.getElementById('svcPreviewOpen').href = link;
    }
  }
  // Автообновление статуса, пока идёт фоновая конвертация.
  let _svcPollTimer = null;
  function stopSvcPoll() { if (_svcPollTimer) { clearTimeout(_svcPollTimer); _svcPollTimer = null; } }
  function pollSvcPreview(id, tries) {
    stopSvcPoll();
    if (tries <= 0) return;
    _svcPollTimer = setTimeout(async () => {
      // Останавливаемся, если модалку закрыли или открыли другую услугу.
      if (document.getElementById('svcEditBackdrop').hidden
          || document.getElementById('svcEditId').value !== id) return;
      await loadServices();
      const s = cachedServices.find((x) => x.id === id);
      if (!s) return;
      renderSvcPreview(s);
      if (s.video_status === 'processing') pollSvcPreview(id, tries - 1);
      else if (s.video_status === 'ready') toast('Видео готово');
      else if (s.video_status === 'failed') toast('Видео загружено (без конвертации)');
    }, 4000);
  }
  async function reloadSvcAndPreview(id) {
    await loadServices();
    renderServices();
    const fresh = cachedServices.find((x) => x.id === id);
    if (fresh) { renderSvcPreview(fresh); renderSvcSite(fresh); }
  }
  // Загрузка видео (multipart, с прогрессом) — отдельным запросом, не через сохранение услуги.
  document.getElementById('svcPreviewUpload')?.addEventListener('click', () => {
    const id = document.getElementById('svcEditId').value;
    const file = document.getElementById('svcPreviewFile').files[0];
    const progEl = document.getElementById('svcPreviewProgress');
    if (!id) return;
    if (!file) { toast('Выберите видеофайл'); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/salons/services/${id}/preview-video`);
    xhr.setRequestHeader('Authorization', `Bearer ${store.access}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        progEl.hidden = false;
        progEl.textContent = `Загрузка… ${Math.round((e.loaded / e.total) * 100)}%`;
      }
    };
    xhr.onload = async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        progEl.hidden = true;
        toast('Видео загружено, идёт конвертация');
        await reloadSvcAndPreview(id);
        pollSvcPreview(id, 60); // ~4 мин ожидания конвертации
      } else {
        let msg = `Ошибка ${xhr.status}`;
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch (_e) { /* ignore */ }
        progEl.hidden = false; progEl.textContent = msg;
        toast(msg);
      }
    };
    xhr.onerror = () => { progEl.hidden = false; progEl.textContent = 'Сетевая ошибка'; };
    const fd = new FormData(); fd.append('video', file);
    progEl.hidden = false; progEl.textContent = 'Загрузка… 0%';
    xhr.send(fd);
  });
  document.getElementById('svcPreviewDelete')?.addEventListener('click', async () => {
    const id = document.getElementById('svcEditId').value;
    if (!id) return;
    if (!confirm('Удалить видео-превью услуги?')) return;
    const r = await apiCall('DELETE', `/api/salons/services/${id}/preview-video`, null);
    if (r.ok) { toast('Видео удалено'); await reloadSvcAndPreview(id); }
    else toast(r.data?.error || 'Ошибка удаления');
  });
  // Изображение карточки каталога — отдельным запросом, как видео
  document.getElementById('svcImageUpload')?.addEventListener('click', async () => {
    const id = document.getElementById('svcEditId').value;
    const file = document.getElementById('svcImageFile').files[0];
    if (!id) return;
    if (!file) { toast('Выберите изображение'); return; }
    // Ловим перебор по размеру до отправки: иначе 30 МБ уезжают на сервер впустую
    // и возвращается голый 413, по которому непонятно, что делать.
    if (file.size > 30 * 1024 * 1024) {
      toast(`Изображение ${formatFileSize(file.size)} — максимум 30 МБ`);
      return;
    }
    const fd = new FormData(); fd.append('image', file);
    let resp;
    try {
      resp = await fetch(`/api/salons/services/${id}/image`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${store.access}` },
        body: fd,
      });
    } catch (_e) { toast('Сетевая ошибка'); return; }
    if (!resp.ok) {
      let msg = `Ошибка ${resp.status}`;
      try { msg = (await resp.json()).error || msg; } catch (_e) { /* ignore */ }
      toast(msg);
      return;
    }
    toast('Изображение загружено');
    await reloadSvcAndPreview(id);
  });
  document.getElementById('svcImageDelete')?.addEventListener('click', async () => {
    const id = document.getElementById('svcEditId').value;
    if (!id) return;
    if (!confirm('Удалить изображение услуги?')) return;
    const r = await apiCall('DELETE', `/api/salons/services/${id}/image`, null);
    if (r.ok) { toast('Изображение удалено'); await reloadSvcAndPreview(id); }
    else toast(r.data?.error || 'Ошибка удаления');
  });
  document.getElementById('svcPreviewCopy')?.addEventListener('click', async () => {
    const link = document.getElementById('svcPreviewLink').value;
    try { await navigator.clipboard.writeText(link); toast('Ссылка скопирована'); }
    catch (_e) { document.getElementById('svcPreviewLink').select(); toast('Скопируйте вручную'); }
  });

  // Категории услуг нужны не только в карточке услуги, но и в правилах
  // начисления зарплаты — выносим загрузку отдельно.
  async function loadServiceCategories() {
    if (cachedServiceCategories.length) return cachedServiceCategories;
    const r = await setApi('GET', '/categories');
    cachedServiceCategories = r.ok ? (r.data?.items || []) : [];
    return cachedServiceCategories;
  }

  // ----- Группа услуг: dropdown + инлайн-создание -----
  async function populateSvcCategoryDropdown(selectedId) {
    const sel = document.getElementById('svcEditCategory');
    if (!sel) return;
    if (!cachedServiceCategories.length) {
      const r = await setApi('GET', '/categories');
      cachedServiceCategories = r.ok ? (r.data?.items || []) : [];
    }
    sel.innerHTML = '<option value="">— без группы —</option>'
      + cachedServiceCategories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    sel.value = selectedId || '';
  }
  // Тот же список групп для формы быстрого добавления услуги в разделе «Услуги».
  async function populateAddSvcCategories() {
    const sel = document.getElementById('svcCategory');
    if (!sel) return;
    const cats = await loadServiceCategories();
    const prev = sel.value;
    sel.innerHTML = '<option value="">— без группы —</option>'
      + cats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    sel.value = prev;
  }

  function toggleSvcCatAdd(show) {
    const inl = document.getElementById('svcEditCatAddInline');
    if (!inl) return;
    inl.hidden = !show;
    if (show) { const i = document.getElementById('svcEditCatNewName'); if (i) { i.value = ''; i.focus(); } }
  }
  document.getElementById('svcEditCatAddToggle')?.addEventListener('click', () => {
    toggleSvcCatAdd(document.getElementById('svcEditCatAddInline').hidden);
  });
  document.getElementById('svcEditCatAddCancel')?.addEventListener('click', () => toggleSvcCatAdd(false));
  async function saveNewSvcCategory() {
    const inp = document.getElementById('svcEditCatNewName');
    const name = (inp?.value || '').trim();
    if (!name) { toast('Введите название группы'); inp?.focus(); return; }
    const r = await setApi('POST', '/categories', { name });
    if (!r.ok) { toast(r.status === 409 ? 'Группа с таким названием уже есть' : `Ошибка: ${r.data?.error || r.status}`); return; }
    cachedServiceCategories = [];
    await populateSvcCategoryDropdown(r.data?.id || '');
    toggleSvcCatAdd(false);
    toast('Группа создана');
  }
  document.getElementById('svcEditCatAddSave')?.addEventListener('click', saveNewSvcCategory);
  document.getElementById('svcEditCatNewName')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveNewSvcCategory(); }
  });

  // ----- Вкладка «Сотрудники»: список мастеров с индивидуальной ценой -----
  async function loadSvcMasters(serviceId) {
    const list = document.getElementById('svcEditMastersList');
    if (list) list.innerHTML = '<div class="empty">Загрузка…</div>';
    const r = await setApi('GET', `/services/${serviceId}/masters`);
    svcEditMasters = r.ok ? (r.data?.items || []) : [];
    renderSvcMasters();
  }
  function renderSvcMasters() {
    const list = document.getElementById('svcEditMastersList');
    if (!list) return;
    if (!svcEditMasters.length) {
      list.innerHTML = '<div class="empty">Сотрудников пока нет. Добавьте их в разделе «Сотрудники».</div>';
      return;
    }
    list.innerHTML = svcEditMasters.map((m) => `
      <label class="svc-master-row">
        <input type="checkbox" class="svc-m-check" data-mid="${escapeHtml(m.master_id)}" ${m.assigned ? 'checked' : ''} />
        <span class="svc-m-name">${escapeHtml(m.display_name || '—')}</span>
        <input type="number" class="svc-m-price" data-mid="${escapeHtml(m.master_id)}" min="0" step="100"
               placeholder="цена ₽" value="${m.custom_price != null ? m.custom_price : ''}" ${m.assigned ? '' : 'disabled'} />
      </label>
    `).join('');
    list.querySelectorAll('.svc-m-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const price = list.querySelector(`.svc-m-price[data-mid="${cb.dataset.mid}"]`);
        if (price) price.disabled = !cb.checked;
      });
    });
  }

  // ----- Вкладка «Материалы»: техкарта (расходники) -----
  function svcMatNormalize(items) {
    return items.map((i) => `${i.product_id}:${Number(i.qty_per_service)}`).sort().join(',');
  }
  function addSvcMaterialRow(prefill) {
    const list = document.getElementById('svcEditMaterialsList');
    if (!list) return;
    const opts = cachedProducts.filter((p) => p.is_active)
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.unit)})</option>`).join('');
    const row = document.createElement('div');
    row.className = 'recipe-row';
    row.innerHTML = `
      <select class="svc-mat-product" required>${opts}</select>
      <input type="number" class="svc-mat-qty" step="any" min="0.001" required placeholder="кол-во" />
      <button type="button" class="r-del" aria-label="удалить">×</button>`;
    list.appendChild(row);
    if (prefill) {
      row.querySelector('.svc-mat-product').value = prefill.product_id;
      row.querySelector('.svc-mat-qty').value = prefill.qty_per_service;
    }
    row.querySelector('.r-del').addEventListener('click', () => row.remove());
  }
  async function loadSvcMaterials(serviceId) {
    const list = document.getElementById('svcEditMaterialsList');
    if (list) list.innerHTML = '';
    svcEditMaterialsOrig = '';
    if (!cachedProducts.length) {
      const rp = await apiCall('GET', '/api/inventory/products');
      cachedProducts = rp.ok ? (rp.data?.items || []) : [];
    }
    const rt = await apiCall('GET', '/api/inventory/tech-cards');
    const tc = (rt.ok ? (rt.data?.items || []) : []).find((t) => t.service_id === serviceId);
    const items = tc?.items || [];
    svcEditMaterialsOrig = svcMatNormalize(items);
    items.forEach((it) => addSvcMaterialRow(it));
  }
  document.getElementById('svcEditMaterialAdd')?.addEventListener('click', () => {
    if (!cachedProducts.filter((p) => p.is_active).length) {
      toast('Сначала добавьте расходники в разделе «Склад»');
      return;
    }
    addSvcMaterialRow();
  });

  function updateSvcCommLabel() {
    const type = document.getElementById('svcEditCommType')?.value;
    const label = document.getElementById('svcEditCommAmountLabel');
    const wrap = document.getElementById('svcEditCommAmountWrap');
    if (label) label.textContent = type === 'percent' ? 'Размер (%)' : 'Сумма (₽)';
    if (wrap) wrap.hidden = !type;
  }

  document.getElementById('svcEditCommType')?.addEventListener('change', updateSvcCommLabel);
  document.getElementById('svcEditClose')?.addEventListener('click', () => {
    stopSvcPoll();
    document.getElementById('svcEditBackdrop').hidden = true;
  });
  document.getElementById('svcEditCancel')?.addEventListener('click', () => {
    stopSvcPoll();
    document.getElementById('svcEditBackdrop').hidden = true;
  });
  document.getElementById('svcEditBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'svcEditBackdrop') { stopSvcPoll(); document.getElementById('svcEditBackdrop').hidden = true; }
  });

  // Удаление услуги — мягкое: записи хранят ссылку на услугу и её историческую
  // цену, поэтому строка остаётся, гасится только is_active. Отсюда и обратная
  // кнопка «Вернуть в работу» — иначе погашенную услугу было бы не поднять.
  document.getElementById('svcEditDelete')?.addEventListener('click', async () => {
    const id = document.getElementById('svcEditId').value;
    const s = cachedServices.find((x) => x.id === id);
    if (!s) return;
    if (!confirm(`Удалить услугу «${s.name}»?\nОна пропадёт из записи и с сайта. Прошлые записи и их суммы сохранятся, услугу можно вернуть.`)) return;
    const r = await apiCall('DELETE', `/api/salons/services/${id}`, null);
    if (!r.ok) { toast(r.data?.error || 'Не удалось удалить услугу'); return; }
    stopSvcPoll();
    document.getElementById('svcEditBackdrop').hidden = true;
    await loadServices();
    toast('Услуга удалена');
  });
  document.getElementById('svcEditRestore')?.addEventListener('click', async () => {
    const id = document.getElementById('svcEditId').value;
    const r = await apiCall('PATCH', `/api/salons/services/${id}`, { is_active: true });
    if (!r.ok) { toast(r.data?.error || 'Не удалось вернуть услугу'); return; }
    stopSvcPoll();
    document.getElementById('svcEditBackdrop').hidden = true;
    await loadServices();
    toast('Услуга снова в работе');
  });
  document.getElementById('svcEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('svcEditError');
    errEl.hidden = true;
    const serviceId = document.getElementById('svcEditId').value;
    const fd = new FormData(document.getElementById('svcEditForm'));
    // 1. Обновляем услугу
    const svcPayload = {
      name: fd.get('name'),
      price: parseFloat(fd.get('price')),
      duration_minutes: parseInt(fd.get('duration_minutes')),
      color: fd.get('color') || null,
      category_id: fd.get('category_id') || null,
      description: (fd.get('description') || '').trim() || null,
      show_in_menu: document.getElementById('svcEditShowInMenu').checked,
    };
    const r1 = await apiCall('PATCH', `/api/salons/services/${serviceId}`, svcPayload);
    if (!r1.ok) {
      errEl.textContent = r1.data?.error || 'Ошибка сохранения услуги';
      errEl.hidden = false;
      return;
    }
    // 2. Обновляем комиссию
    const commType = fd.get('commission_type');
    const commAmount = parseFloat(fd.get('commission_amount'));
    const existingComm = cachedCommissions.find((c) => c.service_id === serviceId);
    if (existingComm) {
      // Удаляем старое правило
      await salApi('DELETE', `/commissions/${existingComm.id}`);
    }
    if (commType && !isNaN(commAmount) && commAmount > 0) {
      const r2 = await salApi('POST', '/commissions', {
        service_id: serviceId,
        commission_type: commType,
        amount: commAmount,
      });
      if (!r2.ok) {
        errEl.textContent = r2.data?.error || 'Услуга сохранена, ошибка комиссии';
        errEl.hidden = false;
      }
    }
    // 3. Сохраняем привязку сотрудников (вкладка «Сотрудники»)
    const mList = document.getElementById('svcEditMastersList');
    if (mList && mList.querySelector('.svc-m-check')) {
      const assignments = Array.from(mList.querySelectorAll('.svc-m-check'))
        .filter((cb) => cb.checked)
        .map((cb) => {
          const priceEl = mList.querySelector(`.svc-m-price[data-mid="${cb.dataset.mid}"]`);
          const p = priceEl && priceEl.value !== '' ? parseFloat(priceEl.value) : null;
          return { master_id: cb.dataset.mid, custom_price: (p != null && !isNaN(p)) ? p : null };
        });
      const r3 = await setApi('PUT', `/services/${serviceId}/masters`, { assignments });
      if (!r3.ok) {
        errEl.textContent = r3.data?.error || 'Услуга сохранена, ошибка привязки сотрудников';
        errEl.hidden = false;
        return; // оставляем модалку открытой, чтобы показать ошибку
      }
    }
    // 4. Сохраняем материалы (техкарту), только если изменились
    const matList = document.getElementById('svcEditMaterialsList');
    if (matList) {
      const items = Array.from(matList.querySelectorAll('.recipe-row')).map((row) => ({
        product_id: row.querySelector('.svc-mat-product')?.value,
        qty_per_service: Number(row.querySelector('.svc-mat-qty')?.value),
      })).filter((it) => it.product_id && it.qty_per_service > 0);
      if (items.length && svcMatNormalize(items) !== svcEditMaterialsOrig) {
        const r4 = await apiCall('PUT', '/api/inventory/tech-cards', { service_id: serviceId, items });
        if (!r4.ok) {
          errEl.textContent = r4.data?.error || 'Услуга сохранена, ошибка материалов';
          errEl.hidden = false;
          return;
        }
      }
    }
    document.getElementById('svcEditBackdrop').hidden = true;
    await Promise.all([loadServices(), salLoadCommissions()]);
    renderServices();
  });

  // ===== Masters =====
  async function loadMasters({ force = false } = {}) {
    if (!store.access) return;
    if (!force && cachedMasters.length > 0 && Date.now() - mastersLoadedAt < 5 * 60_000) return;
    const session = journalAuthEpoch;
    const { ok, data } = await apiCall('GET', '/api/salons/masters', null);
    if (!ok || session !== journalAuthEpoch) return;
    cachedMasters = data?.items || [];
    mastersLoadedAt = Date.now();
    // Должности решают, кто получает колонку в журнале, поэтому грузятся вместе
    // с сотрудниками, а не только при открытии справочника.
    await loadPositions();
    renderMasters();
  }

  // ===== Справочник должностей =====
  let cachedPositions = [];

  async function loadPositions() {
    if (!store.access) return;
    const session = journalAuthEpoch;
    const { ok, data } = await apiCall('GET', '/api/salons/positions', null);
    if (!ok || session !== journalAuthEpoch) return;
    cachedPositions = data?.items || [];
  }

  const positionKey = (name) => (name || '').trim().toLowerCase();

  // Должность без записи в справочнике ведёт себя как видимая: справочник
  // сидируется из карточек, но сотрудника могли завести с новой должностью.
  function positionShowsInJournal(name) {
    const p = cachedPositions.find((x) => positionKey(x.name) === positionKey(name));
    return p ? p.show_in_journal !== false : true;
  }

  // Единственная точка правды о колонках журнала: сотрудник оказывает услуги
  // и его должность не помечена «не в журнале».
  function isJournalMaster(m) {
    return m.is_active && m.provides_services !== false && positionShowsInJournal(m.position);
  }

  function isJournalCityMaster(master) {
    // Место конкретной смены не заменяет список городов из карточки сотрудника.
    return isJournalMaster(master) && (!journalCity || (Array.isArray(master.work_cities) && master.work_cities.includes(journalCity)));
  }

  // Базовые должности плюс всё, что уже заведено в компании: список открытый,
  // и введённая однажды «Ассистент» должна подсказываться в следующий раз.
  const BASE_POSITIONS = [
    'Косметолог', 'Врач-косметолог', 'Лазерный технолог', 'Ассистент',
    'Специалист по бровям', 'Специалист по ресницам',
    'Менеджер по продажам', 'Администратор', 'Техничка',
  ];

  function renderPositionOptions() {
    const dl = document.getElementById('positionOptions');
    if (!dl) return;
    const used = cachedMasters.map((m) => (m.position || '').trim()).filter(Boolean);
    const known = cachedPositions.map((p) => (p.name || '').trim()).filter(Boolean);
    const all = [...new Set([...BASE_POSITIONS, ...known, ...used])].sort((a, b) => a.localeCompare(b, 'ru'));
    dl.innerHTML = all.map((p) => `<option value="${escapeHtml(p)}"></option>`).join('');
  }

  function renderMasters() {
    renderPositionOptions();
    if (!els.mastersCounter) return;
    els.mastersCounter.textContent = String(cachedMasters.length);
    if (cachedMasters.length === 0) {
      els.mastersList.innerHTML = '<div class="empty">Сотрудников пока нет.</div>';
      return;
    }
    els.mastersList.innerHTML = cachedMasters.map((m) => {
      const name = m.display_name || '—';
      // Названия услуг в строке не показываем: у врачей их десятки и список
      // превращается в простыню. Только счётчик; состав — в карточке.
      const svcCount = (m.service_ids || []).length;
      const badges = svcCount
        ? `<span class="row-svc-count">${svcCount} ${plural(svcCount, ['услуга', 'услуги', 'услуг'])}</span>`
        : '';
      const role = m.position || m.specialization || '';
      const avatar = m.avatar_url
        ? `<div class="user-avatar small" style="background-image:url('${m.avatar_url}');background-size:cover;background-position:center"></div>`
        : `<div class="user-avatar small" style="background: ${stringToColor(m.id)}">${escapeHtml((name || '?')[0].toUpperCase())}</div>`;
      return `
        <div class="row-item clickable ${m.is_active ? '' : 'inactive'}" data-master-id="${escapeHtml(m.id)}">
          ${avatar}
          <div class="row-main">
            <div class="row-name">${escapeHtml(name)}</div>
            <div class="row-meta">${escapeHtml(role)}${role && badges ? ' · ' : ''}${badges}</div>
          </div>
        </div>
      `;
    }).join('');

    // Кликабельность — открыть карточку сотрудника
    els.mastersList.querySelectorAll('[data-master-id]').forEach((row) => {
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        void openMasterCard(row.dataset.masterId);
      });
    });
  }

  // ===== Tabs (login/register) =====
  els.tabs.forEach((t) => {
    t.addEventListener('click', () => {
      els.tabs.forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      els.panes.forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.tab));
      els.authError.hidden = true;
    });
  });

  function showAuthError(msg) {
    els.authError.textContent = msg;
    els.authError.hidden = false;
  }

  // ===== Login =====
  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authError.hidden = true;
    const fd = new FormData(els.loginForm);
    const id = String(fd.get('identifier') || '').trim();
    const password = String(fd.get('password') || '');
    if (!id) { showAuthError('Email или телефон обязательны'); return; }
    const body = { password };
    if (id.includes('@')) body.email = id; else body.phone = id;
    const { ok, status, data } = await call('POST', '/api/auth/login', body);
    if (!ok) { showAuthError(`Ошибка входа: ${data?.error || status}`); return; }
    store.signIn(data);
    renderAuth();
  });

  // ===== Register =====
  els.registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.authError.hidden = true;
    const fd = new FormData(els.registerForm);
    const password = String(fd.get('password') || '');
    const role = String(fd.get('role') || 'client');
    const email = String(fd.get('email') || '').trim();
    const phone = String(fd.get('phone') || '').trim();
    const full_name = String(fd.get('full_name') || '').trim();
    if (!email && !phone) { showAuthError('Нужен email или телефон'); return; }
    const body = { password, role };
    if (email) body.email = email;
    if (phone) body.phone = phone;
    if (full_name) body.full_name = full_name;
    // Токен (если залогинен админ) нужен серверу для выдачи ролей персонала
    const { ok, status, data } = await call('POST', '/api/auth/register', body, store.access);
    if (!ok) { showAuthError(`Ошибка регистрации: ${data?.error || status}`); return; }
    store.signIn(data);
    renderAuth();
  });

  // ===== Refresh =====
  // Кнопка «Обновить токены» убрана из профиля — это отладка Phase 0a.
  // Токен обновляется автоматически в apiCall при ответе 401.


  // ===== Logout =====
  // Выход из аккаунта. Логика общая для кнопки в профиле и для кнопки в
  // сайдбаре — дублировать запрос на разлогин в двух местах нельзя: забудешь
  // поправить одно, и refresh-токен останется живым на сервере.
  async function doLogout() {
    const refresh = store.refresh;
    store.clear();
    renderAuth();
    if (refresh) await call('POST', '/api/auth/logout', { refresh_token: refresh });
  }

  els.logoutBtn.addEventListener('click', () => { void doLogout(); });
  document.getElementById('sidebarLogoutBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation(); // иначе клик уйдёт в блок пользователя и откроет профиль
    void doLogout();
  });

  // ===== Add service =====
  // Группы живут в «Настройки → Услуги»; из раздела услуг ведём туда, а не
  // заводим второй экран управления с теми же кнопками.
  document.getElementById('svcGroupsBtn')?.addEventListener('click', () => {
    setView('settings');
    setSwitchTab('services');
  });
  els.addServiceToggle.addEventListener('click', () => {
    els.addServiceBlock.open = !els.addServiceBlock.open;
    if (els.addServiceBlock.open) void populateAddSvcCategories();
  });
  els.addServiceCancel.addEventListener('click', () => {
    els.addServiceBlock.open = false;
    els.addServiceForm.reset();
  });
  els.addServiceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.addServiceForm);
    if (!fd.get('duration_minutes')) {
      document.getElementById('svcDurationTrigger')?.click();
      return;
    }
    const body = {
      name: String(fd.get('name') || '').trim(),
      price: Number(fd.get('price')) || 0,
      duration_minutes: Number(fd.get('duration_minutes')) || 60,
    };
    const color = String(fd.get('color') || '').trim();
    if (color) body.color = color;
    const categoryId = String(fd.get('category_id') || '').trim();
    if (categoryId) body.category_id = categoryId;
    body.show_in_menu = document.getElementById('svcShowInMenu').checked;
    const { ok, data, status } = await apiCall('POST', '/api/salons/services', body);
    if (!ok) { toast(`Ошибка создания услуги: ${data?.error || status}`); return; }
    els.addServiceForm.reset();
    els.addServiceBlock.open = false;
    await loadServices();
  });

  // ===== Каталоги услуг по ссылке: модалка из раздела «Услуги» =====
  // Список каталогов и редактор живут в одной модалке двумя панелями —
  // без стопки модалок. Состав каталога держим в Set, чтобы поиск по
  // услугам не сбрасывал отметки; порядок добавления = порядок в каталоге.
  let cachedCatalogs = [];
  let catalogSel = [];            // service_id в порядке добавления
  // 'own' — своя подборка (/c/<token>); 'site' — общий каталог сайта (/services),
  // у него нет токена и порядка: состав = флаг show_in_menu, раскладка по разделам.
  let catalogMode = 'own';
  // Публичный адрес сайта (FRONTEND_URL сервиса). Админку могут открыть по
  // IP:порту или с локалки — ссылки клиентам всё равно должны вести на домен.
  let siteBase = location.origin;
  let siteBaseLoaded = false;
  async function ensureSiteBase() {
    if (siteBaseLoaded) return siteBase;
    const { ok, data } = await apiCall('GET', '/api/salons/public/site-url', null);
    if (ok && data?.site_url) siteBase = data.site_url;
    siteBaseLoaded = true;
    const a = document.getElementById('svcSiteCatalogLink');
    if (a) a.href = `${siteBase}/services`;
    return siteBase;
  }
  const catalogLink = (token) => `${siteBase}/c/${token}`;
  const siteCatalogLink = () => `${siteBase}/services`;

  function renderCatalogSiteRow() {
    const meta = document.getElementById('catalogSiteMeta');
    if (!meta) return;
    const n = cachedServices.filter((s) => s.is_active && s.show_in_menu).length;
    meta.textContent = `${n} ${plural(n, ['услуга', 'услуги', 'услуг'])} с галочкой «Отображать в меню» · по разделам`;
  }

  async function loadCatalogs() {
    const { ok, data } = await apiCall('GET', '/api/salons/catalogs', null);
    if (!ok) return false;
    cachedCatalogs = data?.items || [];
    return true;
  }

  function renderCatalogsList() {
    const box = document.getElementById('catalogsList');
    if (!box) return;
    if (!cachedCatalogs.length) {
      box.innerHTML = '<div class="empty">Каталогов пока нет — создайте первый и добавьте в него услуги.</div>';
      return;
    }
    box.innerHTML = cachedCatalogs.map((c) => `
      <div class="catalog-row${c.is_active ? '' : ' inactive'}" data-catalog-id="${escapeHtml(c.id)}">
        <div class="row-main">
          <div class="row-name">${escapeHtml(c.name)}</div>
          <div class="row-meta">
            ${c.items_count || 0} ${plural(c.items_count || 0, ['услуга', 'услуги', 'услуг'])} · открытий: ${c.views || 0}
            ${c.is_active ? '' : ' · <span class="badge">ссылка выключена</span>'}
          </div>
        </div>
        <button type="button" class="btn-ghost btn-xs" data-catalog-copy="${escapeHtml(c.token)}" title="Скопировать ссылку">Ссылка</button>
        <a class="btn-ghost btn-xs" href="${escapeHtml(catalogLink(c.token))}" target="_blank" rel="noopener" data-catalog-open title="Открыть страницу">↗</a>
      </div>`).join('');
  }

  function showCatalogPanel(which) {
    const editing = which === 'edit';
    document.getElementById('catalogsListPanel').hidden = editing;
    document.getElementById('catalogEditPanel').hidden = !editing;
    document.getElementById('catalogsBack').hidden = !editing;
    document.getElementById('catalogsTitle').textContent = !editing ? 'Каталоги по ссылке'
      : (catalogMode === 'site' ? 'Каталог сайта' : 'Каталог');
  }

  async function openCatalogsModal() {
    await ensureSiteBase();
    if (!(await loadCatalogs())) { toast('Не удалось загрузить каталоги'); return; }
    if (!cachedServices.length) await loadServices();
    renderCatalogSiteRow();
    renderCatalogsList();
    showCatalogPanel('list');
    document.getElementById('catalogsBackdrop').hidden = false;
    document.getElementById('catalogsModal').hidden = false;
  }

  function closeCatalogsModal() {
    document.getElementById('catalogsBackdrop').hidden = true;
    document.getElementById('catalogsModal').hidden = true;
    document.getElementById('catalogQrWrap').hidden = true;
  }

  // Список услуг с галочками, сгруппированный по группам услуг; у отмеченных —
  // номер в каталоге. Фильтр — по подстроке названия, отметки не теряются.
  function renderCatalogServicesPicker() {
    const box = document.getElementById('catalogServicesBox');
    if (!box) return;
    const active = cachedServices.filter((s) => s.is_active);
    if (!active.length) {
      box.innerHTML = '<div class="muted" style="font-size:var(--fs-sm);padding:8px;">Активных услуг нет</div>';
      return;
    }
    const groups = new Map();
    for (const s of active) {
      const key = s.category_name || 'Без группы';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === 'Без группы') return 1;
      if (b === 'Без группы') return -1;
      return a.localeCompare(b, 'ru');
    });
    box.innerHTML = keys.map((key) => `
      <div class="catalog-svc-group" data-catalog-group>${escapeHtml(key)}</div>
      ${groups.get(key).map((s) => `
        <label class="promo-svc-item catalog-svc-item" data-catalog-svc data-name="${escapeHtml(s.name.toLowerCase())}">
          <input type="checkbox" class="catalog-svc-check" value="${escapeHtml(s.id)}" />
          <span>${escapeHtml(s.name)}</span>
          <span class="promo-svc-price">${formatPrice(s.price)}</span>
          <span class="catalog-svc-order"></span>
        </label>`).join('')}`).join('');
    syncCatalogPicker();
    applyCatalogSearch();
  }

  function syncCatalogPicker() {
    const box = document.getElementById('catalogServicesBox');
    const pos = new Map(catalogSel.map((id, i) => [id, i + 1]));
    box.querySelectorAll('.catalog-svc-item').forEach((item) => {
      const cb = item.querySelector('.catalog-svc-check');
      const n = pos.get(cb.value);
      cb.checked = !!n;
      // У каталога сайта порядок задают разделы, номера не нужны
      item.querySelector('.catalog-svc-order').textContent = (n && catalogMode === 'own') ? `#${n}` : '';
    });
    document.getElementById('catalogSelCount').textContent = String(catalogSel.length);
  }

  function applyCatalogSearch() {
    const q = document.getElementById('catalogSvcSearch').value.trim().toLowerCase();
    const box = document.getElementById('catalogServicesBox');
    box.querySelectorAll('.catalog-svc-item').forEach((item) => {
      item.classList.toggle('is-hidden', !!q && !item.dataset.name.includes(q));
    });
    // Заголовок группы прячем, если под ним ничего не осталось
    box.querySelectorAll('[data-catalog-group]').forEach((head) => {
      let el = head.nextElementSibling; let any = false;
      while (el && !el.hasAttribute('data-catalog-group')) {
        if (!el.classList.contains('is-hidden')) { any = true; break; }
        el = el.nextElementSibling;
      }
      head.hidden = !any;
    });
  }

  // Переключение полей редактора между своей подборкой и каталогом сайта
  function applyCatalogMode(mode) {
    catalogMode = mode;
    const site = mode === 'site';
    document.getElementById('catalogEditOwnFields').hidden = site;
    document.getElementById('catalogLinkRegen').hidden = site;
    document.getElementById('catalogEditDelete').hidden = site;
    document.getElementById('catalogEditViews').hidden = site;
    document.getElementById('catalogEditName').readOnly = site;
    document.getElementById('catalogPickerHint').textContent = site
      ? 'Отмеченные услуги показываются на сайте (то же, что галочка «Отображать в меню» в карточке услуги). Сохраняется кнопкой «Сохранить».'
      : 'Отметьте услуги — они появятся в каталоге в порядке добавления. Сохраняется кнопкой «Сохранить».';
  }

  async function openSiteCatalogEditor() {
    if (!cachedServices.length) await loadServices();
    applyCatalogMode('site');
    catalogSel = cachedServices.filter((s) => s.is_active && s.show_in_menu).map((s) => s.id);
    document.getElementById('catalogEditId').value = '';
    document.getElementById('catalogEditName').value = 'Каталог сайта — все услуги';
    document.getElementById('catalogEditLink').value = siteCatalogLink();
    document.getElementById('catalogLinkOpen').href = siteCatalogLink();
    document.getElementById('catalogQrWrap').hidden = true;
    document.getElementById('catalogEditError').hidden = true;
    document.getElementById('catalogSvcSearch').value = '';
    renderCatalogServicesPicker();
    showCatalogPanel('edit');
  }

  function fillCatalogEditor(c) {
    applyCatalogMode('own');
    document.getElementById('catalogEditId').value = c.id;
    document.getElementById('catalogEditName').value = c.name;
    document.getElementById('catalogEditDesc').value = c.description || '';
    document.getElementById('catalogEditActive').checked = !!c.is_active;
    document.getElementById('catalogEditLink').value = catalogLink(c.token);
    document.getElementById('catalogLinkOpen').href = catalogLink(c.token);
    document.getElementById('catalogEditViews').textContent = `Открытий: ${c.views || 0}`;
    document.getElementById('catalogQrWrap').hidden = true;
    document.getElementById('catalogEditError').hidden = true;
  }

  async function openCatalogEditor(id) {
    const c = cachedCatalogs.find((x) => x.id === id);
    if (!c) return;
    if (!cachedServices.length) await loadServices();
    catalogSel = [...(c.service_ids || [])];
    document.getElementById('catalogSvcSearch').value = '';
    fillCatalogEditor(c);
    renderCatalogServicesPicker();
    showCatalogPanel('edit');
    setTimeout(() => document.getElementById('catalogEditName').focus(), 50);
  }

  document.getElementById('svcCatalogsBtn')?.addEventListener('click', () => { void openCatalogsModal(); });
  document.getElementById('catalogSiteRow')?.addEventListener('click', (e) => {
    if (e.target.closest('#catalogSiteCopy, #catalogSiteOpen')) return;
    void openSiteCatalogEditor();
  });
  document.getElementById('catalogSiteCopy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(siteCatalogLink()); toast('Ссылка на каталог сайта скопирована'); }
    catch (_e) { toast('Не удалось скопировать — откройте каталог и скопируйте из поля'); }
  });
  document.getElementById('catalogsClose')?.addEventListener('click', closeCatalogsModal);
  document.getElementById('catalogsDone')?.addEventListener('click', closeCatalogsModal);
  document.getElementById('catalogsBackdrop')?.addEventListener('click', closeCatalogsModal);
  document.getElementById('catalogsBack')?.addEventListener('click', async () => {
    await loadCatalogs();
    renderCatalogsList();
    showCatalogPanel('list');
  });
  document.getElementById('catalogEditCancel')?.addEventListener('click', async () => {
    await loadCatalogs();
    renderCatalogsList();
    showCatalogPanel('list');
  });

  // Создание: сразу открываем редактор, чтобы добавить услуги и скопировать ссылку
  document.getElementById('catalogAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('catalogNewName');
    const name = input.value.trim();
    if (!name) return;
    const { ok, data, status } = await apiCall('POST', '/api/salons/catalogs', { name });
    if (!ok) { toast(`Не удалось создать каталог: ${data?.error || status}`); return; }
    input.value = '';
    cachedCatalogs.unshift(data);
    toast('Каталог создан — добавьте услуги и скопируйте ссылку');
    await openCatalogEditor(data.id);
  });

  document.getElementById('catalogsList')?.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-catalog-copy]');
    if (copyBtn) {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(catalogLink(copyBtn.dataset.catalogCopy)); toast('Ссылка скопирована'); }
      catch (_e) { toast('Не удалось скопировать — откройте каталог и скопируйте из поля'); }
      return;
    }
    if (e.target.closest('[data-catalog-open]')) { e.stopPropagation(); return; }
    const row = e.target.closest('[data-catalog-id]');
    if (row) void openCatalogEditor(row.dataset.catalogId);
  });

  document.getElementById('catalogServicesBox')?.addEventListener('change', (e) => {
    const cb = e.target.closest('.catalog-svc-check');
    if (!cb) return;
    if (cb.checked) { if (!catalogSel.includes(cb.value)) catalogSel.push(cb.value); }
    else catalogSel = catalogSel.filter((id) => id !== cb.value);
    syncCatalogPicker();
  });
  document.getElementById('catalogSvcSearch')?.addEventListener('input', applyCatalogSearch);

  document.getElementById('catalogLinkCopy')?.addEventListener('click', async () => {
    const link = document.getElementById('catalogEditLink').value;
    if (!link) return;
    try { await navigator.clipboard.writeText(link); toast('Ссылка скопирована'); }
    catch (_e) { document.getElementById('catalogEditLink').select(); toast('Скопируйте вручную'); }
  });

  document.getElementById('catalogLinkQr')?.addEventListener('click', async () => {
    const wrap = document.getElementById('catalogQrWrap');
    const link = document.getElementById('catalogEditLink').value;
    if (!link) return;
    if (!wrap.hidden) { wrap.hidden = true; return; }
    const canvas = document.getElementById('catalogQrCanvas');
    try {
      await QRCode.toCanvas(canvas, link, { width: 220, margin: 1, color: { dark: '#5e2b2d', light: '#ffffff' } });
      const dl = document.getElementById('catalogQrDownload');
      dl.href = canvas.toDataURL('image/png');
      dl.download = 'catalog-qr.png';
      wrap.hidden = false;
    } catch (_e) { toast('Не удалось построить QR'); }
  });

  document.getElementById('catalogLinkRegen')?.addEventListener('click', async () => {
    const id = document.getElementById('catalogEditId').value;
    if (!id) return;
    if (!confirm('Старая ссылка перестанет открываться. Сменить?')) return;
    const { ok, data, status } = await apiCall('POST', `/api/salons/catalogs/${id}/regenerate`, {});
    if (!ok) { toast(`Не удалось сменить ссылку: ${data?.error || status}`); return; }
    const i = cachedCatalogs.findIndex((x) => x.id === id);
    if (i >= 0) cachedCatalogs[i] = data;
    document.getElementById('catalogEditLink').value = catalogLink(data.token);
    document.getElementById('catalogLinkOpen').href = catalogLink(data.token);
    document.getElementById('catalogEditViews').textContent = 'Открытий: 0';
    document.getElementById('catalogQrWrap').hidden = true;
    toast('Ссылка обновлена');
  });

  document.getElementById('catalogEditDelete')?.addEventListener('click', async () => {
    const id = document.getElementById('catalogEditId').value;
    if (!id) return;
    if (!confirm('Удалить каталог? Ссылка перестанет открываться.')) return;
    const { ok, data, status } = await apiCall('DELETE', `/api/salons/catalogs/${id}`, null);
    if (!ok) { toast(`Не удалось удалить: ${data?.error || status}`); return; }
    toast('Каталог удалён');
    await loadCatalogs();
    renderCatalogsList();
    showCatalogPanel('list');
  });

  document.getElementById('catalogEditPanel')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('catalogEditId').value;
    const errEl = document.getElementById('catalogEditError');
    errEl.hidden = true;
    if (catalogMode === 'site') {
      // Каталог сайта: пишем только изменившиеся show_in_menu, по одной услуге
      const sel = new Set(catalogSel);
      const changed = cachedServices.filter((s) => s.is_active && !!s.show_in_menu !== sel.has(s.id));
      const failed = [];
      for (const s of changed) {
        const r = await apiCall('PATCH', `/api/salons/services/${s.id}`, { show_in_menu: sel.has(s.id) });
        if (r.ok) s.show_in_menu = sel.has(s.id); else failed.push(s.name);
      }
      if (failed.length) {
        errEl.textContent = `Не удалось сохранить: ${failed.join(', ')}`; errEl.hidden = false; return;
      }
      renderServices();
      renderCatalogSiteRow();
      toast(changed.length ? `Каталог сайта обновлён: изменено ${changed.length}` : 'Изменений нет');
      showCatalogPanel('list');
      return;
    }
    const body = {
      name: document.getElementById('catalogEditName').value.trim(),
      description: document.getElementById('catalogEditDesc').value.trim() || null,
      is_active: document.getElementById('catalogEditActive').checked,
    };
    if (!body.name) { errEl.textContent = 'Укажите название'; errEl.hidden = false; return; }
    const r1 = await apiCall('PATCH', `/api/salons/catalogs/${id}`, body);
    if (!r1.ok) { errEl.textContent = r1.data?.error || `Ошибка ${r1.status}`; errEl.hidden = false; return; }
    const r2 = await apiCall('PUT', `/api/salons/catalogs/${id}/services`, { service_ids: catalogSel });
    if (!r2.ok) { errEl.textContent = r2.data?.error || `Ошибка ${r2.status}`; errEl.hidden = false; return; }
    const i = cachedCatalogs.findIndex((x) => x.id === id);
    if (i >= 0) cachedCatalogs[i] = r2.data;
    toast('Каталог сохранён');
    renderCatalogsList();
    showCatalogPanel('list');
  });

  // ===== Справочник должностей: модалка из раздела «Сотрудники» =====
  function renderPositionsList() {
    const box = document.getElementById('positionsList');
    if (!box) return;
    if (!cachedPositions.length) {
      box.innerHTML = '<div class="empty">Должностей пока нет — добавьте первую.</div>';
      return;
    }
    box.innerHTML = cachedPositions.map((p) => `
      <div class="positions-row" data-pos-id="${escapeHtml(p.id)}">
        <span class="positions-name">${escapeHtml(p.name)}</span>
        <span class="positions-count">${p.masters_count || 0}</span>
        <label class="positions-flag" title="Показывать сотрудников с этой должностью в журнале записей">
          <input type="checkbox" data-pos-journal ${p.show_in_journal !== false ? 'checked' : ''} />
          <span>В журнале</span>
        </label>
        <button type="button" class="btn-ghost btn-xs" data-pos-del aria-label="Удалить должность">×</button>
      </div>`).join('');
  }

  function openPositionsModal() {
    document.getElementById('positionsBackdrop').hidden = false;
    document.getElementById('positionsModal').hidden = false;
    renderPositionsList();
  }

  function closePositionsModal() {
    document.getElementById('positionsBackdrop').hidden = true;
    document.getElementById('positionsModal').hidden = true;
  }

  document.getElementById('positionsToggle')?.addEventListener('click', async () => {
    await loadPositions();
    openPositionsModal();
  });
  document.getElementById('positionsClose')?.addEventListener('click', closePositionsModal);
  document.getElementById('positionsDone')?.addEventListener('click', closePositionsModal);
  document.getElementById('positionsBackdrop')?.addEventListener('click', closePositionsModal);

  document.getElementById('positionsAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('positionsNewName');
    const name = input.value.trim();
    if (!name) return;
    const { ok, data, status } = await apiCall('POST', '/api/salons/positions', { name });
    if (!ok) { toast(`Не удалось добавить: ${data?.error || status}`); return; }
    input.value = '';
    await loadPositions();
    renderPositionsList();
    renderPositionOptions();
  });

  document.getElementById('positionsList')?.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-pos-journal]');
    if (!cb) return;
    const id = cb.closest('[data-pos-id]')?.dataset.posId;
    if (!id) return;
    const { ok, data, status } = await apiCall('PATCH', `/api/salons/positions/${id}`, {
      show_in_journal: cb.checked,
    });
    if (!ok) {
      cb.checked = !cb.checked;
      toast(`Не удалось сохранить: ${data?.error || status}`);
      return;
    }
    await loadPositions();
    // Журнал перерисовываем сразу: смысл флага в том, чтобы колонка появилась
    // или исчезла, и проверять это перезагрузкой страницы — так себе способ.
    renderJournal();
  });

  document.getElementById('positionsList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pos-del]');
    if (!btn) return;
    const row = btn.closest('[data-pos-id]');
    const name = row?.querySelector('.positions-name')?.textContent || '';
    if (!confirm(`Удалить должность «${name}» из справочника? У сотрудников она останется.`)) return;
    const { ok, data, status } = await apiCall('DELETE', `/api/salons/positions/${row.dataset.posId}`, null);
    if (!ok) { toast(`Не удалось удалить: ${data?.error || status}`); return; }
    await loadPositions();
    renderPositionsList();
    renderPositionOptions();
  });

  // ===== Add master =====
  let addMasterSaving = false;
  let addMasterPending = null;
  els.addMasterToggle.addEventListener('click', () => {
    if (addMasterSaving) return;
    els.addMasterBlock.open = !els.addMasterBlock.open;
  });
  els.addMasterCancel.addEventListener('click', () => {
    if (addMasterSaving) return;
    els.addMasterBlock.open = false;
    els.addMasterForm.reset();
    addMasterPending = null;
    document.getElementById('addMasterError').hidden = true;
    void loadMasters({ force: true });
  });
  els.addMasterForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (addMasterSaving) return;
    const error = document.getElementById('addMasterError');
    error.hidden = true;
    const fd = new FormData(els.addMasterForm);
    const body = { display_name: String(fd.get('display_name') || '').trim() };
    const position = String(fd.get('position') || '').trim();
    if (position) body.position = position;
    const phone = String(fd.get('phone') || '').trim();
    if (phone) body.phone = phone;
    // Чекбокс: если снят — provides_services=false
    body.provides_services = document.getElementById('mProvidesServices').checked;
    const city = String(fd.get('work_cities') || '');
    body.work_cities = city === 'both' ? ['Москва', 'Каспийск'] : city ? [city] : null;
    if (addMasterPending && JSON.stringify(addMasterPending.body) !== JSON.stringify(body)) {
      error.textContent = 'Сотрудник уже создан. Подтвердите прежние данные или отмените форму и откройте его в списке.';
      error.hidden = false;
      return;
    }
    const controls = [...els.addMasterForm.querySelectorAll('button, input, select')].map((el) => [el, el.disabled]);
    addMasterSaving = true;
    controls.forEach(([el]) => { el.disabled = true; });
    try {
      if (!addMasterPending) {
        const { ok, data, status } = await apiCall('POST', '/api/salons/masters', body);
        if (!ok) {
          error.textContent = `Ошибка создания сотрудника: ${data?.error || status}`;
          error.hidden = false;
          return;
        }
        addMasterPending = { id: data.id, body };
      }
      const readback = await apiCall('GET', `/api/salons/masters/${addMasterPending.id}`);
      if (!readback.ok || !addMasterPending.id || readback.data?.id !== addMasterPending.id ||
          Object.entries(body).some(([key, value]) => JSON.stringify(readback.data[key]) !== JSON.stringify(value))) {
        error.textContent = 'Не удалось подтвердить создание. Повторите проверку, не создавая сотрудника заново.';
        error.hidden = false;
        return;
      }
      addMasterPending = null;
      els.addMasterForm.reset();
      document.getElementById('mProvidesServices').checked = true;
      els.addMasterBlock.open = false;
      await loadMasters({ force: true });
    } catch {
      error.textContent = 'Не удалось подтвердить создание. Проверьте сотрудника в списке перед повтором.';
      error.hidden = false;
    } finally {
      controls.forEach(([el, disabled]) => { el.disabled = disabled; });
      addMasterSaving = false;
    }
  });

  // ===== Journal (bookings) =====
  let journalLoad = 0;
  let journalAuthEpoch = 0;
  let journalBookingState = 'loading';
  let journalShiftRows = new Map();

  function hasKnownCity(row) {
    return row.city === 'Москва' || row.city === 'Каспийск';
  }

  function shiftTime(value) {
    return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value || '')
      ? value.padEnd(8, ':00') : '';
  }

  function shiftSummary(shift) {
    if (!shift) return 'Нет смены';
    const city = hasKnownCity(shift) ? shift.city : 'Город не указан';
    const start = shiftTime(shift.start_time), end = shiftTime(shift.end_time);
    if (shift.is_day_off) return `Выходной · ${city}`;
    if (!start || !end || start >= end) return `Часы не заданы или некорректны · ${city}`;
    return `${start.slice(0, 5)}–${end.slice(0, 5)} · ${city}`;
  }

  async function loadBookings() {
    if (!store.access && !store.refresh) { renderJournal(); return; }
    const request = ++journalLoad;
    const { from, to } = getJournalRange();
    const query = `from=${from}&to=${to}`;
    cachedBookings = [];
    cachedTimeBlocks = [];
    journalShiftRows = new Map();
    journalBookingState = 'loading';
    renderJournal();
    // Берём тот же список без city: иначе невидимы записи, у которых город не задан.
    const bookingRequest = apiCall('GET', `/api/bookings?${query}`);
    // У старого GET блоков границы не в TZ клиники; добираем соседние даты и фильтруем в сетке.
    const blockRequest = apiCall('GET', `/api/bookings/blocks?from=${addJournalDays(from, -1)}&to=${addJournalDays(to, 1)}`);
    const shiftRequest = (async () => {
      await loadMasters();
      if (request !== journalLoad) return;
      if (!canViewBookingSchedule()) { renderJournal(); return; }
      const results = await Promise.all(cachedMasters.filter(isJournalCityMaster).map(async master => {
        const result = await apiCall('GET', `/api/salons/schedule/${encodeURIComponent(master.id)}?${query}`);
        return [master.id, result.ok && Array.isArray(result.data?.items)
          ? new Map(result.data.items.map(row => [row.work_date, row])) : null];
      }));
      if (request !== journalLoad) return;
      journalShiftRows = new Map(results);
      renderJournal();
    })();
    const [bookings, blocks] = await Promise.all([bookingRequest, blockRequest]);
    if (request !== journalLoad) return;
    const loaded = bookings.ok && Array.isArray(bookings.data?.items);
    if (loaded && bookings.data.meta?.timezone !== journalClock?.zone) {
      const clock = makeJournalClock(bookings.data.meta?.timezone);
      if (clock) {
        journalClock = clock;
        // Первый GET нужен, чтобы узнать TZ; не показываем его записи, если запрошен не тот день.
        if (journalRelativeDay !== null) {
          const anchor = addJournalDays(journalToday(), journalRelativeDay);
          els.journalDate.value = anchor;
          miniCalAnchor = anchor.slice(0, 7);
          if (journalDatePopEl()?.hidden === false) {
            datePopAnchor = miniCalAnchor;
            renderJournalDatePop();
          }
          const range = getJournalRange();
          if (range.from !== from || range.to !== to) return loadBookings();
        }
      }
    }
    journalBookingState = loaded ? 'ready' : 'error';
    cachedBookings = loaded ? bookings.data.items.filter(b => !journalCity || b.city === journalCity) : [];
    journalUnknownCount = loaded ? bookings.data.items.filter(b => !hasKnownCity(b)).length : 0;
    cachedTimeBlocks = blocks.ok && Array.isArray(blocks.data?.items) ? blocks.data.items : [];
    renderJournal();
    await shiftRequest;
  }

  let journalUnknownCount = 0;
  const bookingShiftConflictLabels = new Map([
    ['missing_shift', 'Нет смены'],
    ['day_off', 'У сотрудника выходной'],
    ['outside_shift', 'Вне часов смены'],
    ['city_mismatch', 'Другой город смены'],
  ]);

  function bookingShiftWarnings(booking) {
    // На повторяющемся часу DST настенное время не определяет, попала ли запись в смену.
    if (!['pending', 'confirmed'].includes(booking.status) || !Array.isArray(booking.schedule_conflicts)) return [];
    return booking.schedule_conflicts.map(code => bookingShiftConflictLabels.get(code)).filter(Boolean);
  }

  function renderCityAuditNotice(host, count, filter, label) {
    host.replaceChildren();
    host.hidden = !count || !filter.value;
    if (host.hidden) return;
    const text = document.createElement('span');
    text.textContent = `Без города: ${count} (${label} за выбранный период).`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-secondary btn-xs';
    button.textContent = 'Показать все города';
    button.onclick = () => { filter.value = ''; filter.dispatchEvent(new Event('change', { bubbles: true })); };
    host.append(text, button);
  }

  function renderJournalAuditLists() {
    const notice = document.getElementById('journalAuditNotice');
    renderCityAuditNotice(notice, journalBookingState === 'ready' ? journalUnknownCount : 0,
      document.getElementById('journalCity'), 'записи');
    if (journalBookingState === 'error') {
      notice.hidden = false;
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn-secondary btn-xs';
      retry.textContent = 'Повторить'; retry.onclick = () => void loadBookings();
      notice.append('Не удалось загрузить записи.', retry);
    }
    const populate = (id, title, rows, withWarnings = false) => {
      const host = document.getElementById(id);
      const wasOpen = host.querySelector('details')?.open;
      host.replaceChildren();
      host.hidden = !rows.length;
      if (!rows.length) return;
      const details = document.createElement('details');
      details.open = !!wasOpen;
      const summary = document.createElement('summary');
      summary.textContent = `${title}: ${rows.length}`;
      const list = document.createElement('ul');
      list.className = 'schedule-audit-list';
      for (const b of rows) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-ghost btn-xs';
        button.textContent = `${journalWall(b.starts_at).date} · ${formatJournalTimeRange(b.starts_at, b.ends_at)} · ${b.client_name || 'Без имени'} · ${hasKnownCity(b) ? b.city : 'Город не указан'}`;
        if (withWarnings) button.textContent += ` · ${bookingShiftWarnings(b).join(' · ')}`;
        button.onclick = () => openBookingModal(b);
        li.appendChild(button);
        list.appendChild(li);
      }
      details.append(summary, list);
      host.appendChild(details);
    };
    populate('journalUnknownCity', 'Записи без города', journalCity ? [] : cachedBookings.filter(b => !hasKnownCity(b)));
    const filtered = getFilteredBookings();
    populate('journalPastConfirmed', 'Прошедшие подтверждённые записи', filtered
      .filter(b => b.status === 'confirmed' && new Date(b.ends_at).getTime() <= Date.now()));
    populate('journalShiftConflicts', 'Записи для сверки с графиком', filtered.filter(b => bookingShiftWarnings(b).length > 0), true);
  }

  function applyJournalMode() {
    els.calToggleBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === journalMode));
    const isList = journalMode === 'list';
    if (els.journalCalendar) els.journalCalendar.hidden = isList || journalMode === 'month';
    document.getElementById('journalMonthCalendar').hidden = journalMode !== 'month';
    if (els.journalList) els.journalList.hidden = !isList;
    if (els.journalFiltersPanel) els.journalFiltersPanel.hidden = !isList;
    if (els.journalCharts) els.journalCharts.hidden = !isList;
  }

  function getFilteredBookings() {
    return cachedBookings.filter((b) => {
      if (journalCity && b.city !== journalCity) return false;
      if (jrnSelectedMasters && !jrnSelectedMasters.has(b.master_id)) return false;
      if (!jrnSelectedMasters && journalFilters.master_id && b.master_id !== journalFilters.master_id) return false;
      // Отменённые/«не пришёл» скрыты по умолчанию — видны, только если явно выбран этот статус в фильтре
      if (!journalFilters.status && (b.status === 'canceled' || b.status === 'no_show')) return false;
      if (journalFilters.status && b.status !== journalFilters.status) return false;
      if (journalFilters.source && (b.source || '') !== journalFilters.source) return false;
      if (journalFilters.anon && b.client_phone) return false;
      if (journalFilters.client) {
        const q = journalFilters.client.toLowerCase();
        const hay = `${b.client_name || ''} ${b.client_phone || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function populateJournalFilters() {
    jrnRenderMasterFilter();
    if (els.filterMaster) {
      const cur = journalFilters.master_id;
      els.filterMaster.innerHTML = '<option value="">Все</option>' +
        cachedMasters.filter(isJournalCityMaster)
          .map((m) => `<option value="${m.id}">${escapeHtml(m.display_name)}</option>`).join('');
      els.filterMaster.value = cur;
    }
    if (els.filterSource) {
      const cur = journalFilters.source;
      const sources = Array.from(new Set(cachedBookings.map((b) => b.source || '').filter(Boolean))).sort();
      const labels = { manual: 'Вручную', widget: 'Виджет', public: 'Публичный', api: 'API' };
      els.filterSource.innerHTML = '<option value="">Все</option>' +
        sources.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(labels[s] || s)}</option>`).join('');
      els.filterSource.value = cur;
    }
  }

  // ===== DIKIDI-style day calendar grid =====
  let _bookingTooltipEl = null;
  function showBookingTooltip(b, anchor) {
    hideBookingTooltip();
    const durMin = Math.round((new Date(b.ends_at) - new Date(b.starts_at)) / 60000);
    const hours = Math.floor(durMin / 60);
    const mins = durMin % 60;
    const durStr = bookingDuration(durMin);
    const isPaid = !!b.paid_at;

    const tip = document.createElement('div');
    tip.className = 'cal-tooltip';
    tip.innerHTML = `
      <div class="cal-tooltip-row">
        <span class="cal-tooltip-time">${formatJournalTimeRange(b.starts_at, b.ends_at)}</span>
        <span class="cal-tooltip-duration">⏱ ${escapeHtml(durStr)}</span>
      </div>
      <div class="cal-tooltip-row">
        <span class="cal-tooltip-name">${escapeHtml(b.client_name || '—')}</span>
        <span class="cal-tooltip-phone">${escapeHtml(b.client_phone || '')}</span>
      </div>
      ${(b.services || []).map((s) => `<div class="cal-tooltip-svc">${escapeHtml(s.service_name)}${s.price ? ' · <b>' + formatPrice(s.price) + '</b>' : ''}</div>`).join('')}
      ${isPaid ? '<div class="cal-tooltip-paid">✓ Оплачено</div>' : ''}
      ${b.notes ? `<div class="cal-tooltip-note">${escapeHtml(b.notes)}</div>` : ''}
    `;
    document.body.appendChild(tip);
    const r = anchor.getBoundingClientRect();
    const tipR = tip.getBoundingClientRect();
    let left = r.right + 8;
    if (left + tipR.width > window.innerWidth - 12) left = r.left - tipR.width - 8;
    let top = r.top;
    if (top + tipR.height > window.innerHeight - 12) top = window.innerHeight - tipR.height - 12;
    tip.style.left = Math.max(12, left) + 'px';
    tip.style.top = Math.max(12, top) + 'px';
    _bookingTooltipEl = tip;
  }
  function hideBookingTooltip() {
    if (_bookingTooltipEl) { _bookingTooltipEl.remove(); _bookingTooltipEl = null; }
  }

  function renderCalendar() {
    if (!els.journalCalendar) return;
    const masters = cachedMasters.filter((m) => isJournalCityMaster(m)
      && (!jrnSelectedMasters || jrnSelectedMasters.has(m.id)));
    if (masters.length === 0) {
      els.journalCalendar.innerHTML = `
        <div class="cal-empty">
          <div class="cal-empty-icon">
            <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4">
              <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM4 21v-1a7 7 0 0114 0v1" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div class="cal-empty-title">${journalCity ? 'Нет выбранных сотрудников для этого города' : 'Нет выбранных сотрудников'}</div>
          <div class="cal-empty-desc">${journalCity ? 'Проверьте рабочие города в карточках сотрудников или выберите «Все города».' : 'Проверьте настройки сотрудников и фильтр журнала.'}</div>
          <div class="cal-empty-actions">
            <a href="#masters" class="btn-primary btn-sm" data-empty-go="masters">Перейти в «Сотрудники»</a>
            <a href="#schedule" class="btn-secondary btn-sm" data-empty-go="schedule">Открыть «График работы»</a>
          </div>
        </div>
      `;
      els.journalCalendar.querySelectorAll('[data-empty-go]').forEach((a) => {
        a.addEventListener('click', (e) => { e.preventDefault(); setView(a.dataset.emptyGo); });
      });
      return;
    }
    const byMaster = new Map(masters.map((m) => [m.id, []]));
    const blocksByMaster = new Map(masters.map((m) => [m.id, []]));
    const dayISO = els.journalDate.value || journalToday();
    let startHour = CAL_START_HOUR, endHour = CAL_END_HOUR;
    function place(row, columns) {
      const col = columns.get(row.master_id);
      if (!col) return;
      const start = journalWall(row.starts_at);
      if (start.date !== dayISO) return;
      const end = journalWall(row.ends_at);
      if (!end.date) return;
      const elapsed = (Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60_000;
      // При возврате часов конец может быть раньше начала на циферблате.
      const endMin = end.date > dayISO ? 1440 : end.minutes > start.minutes
        ? end.minutes : Math.min(1440, start.minutes + Math.max(0, elapsed));
      col.push({ row, start, endMin });
      // Не растягиваем обычный день: расширяем только для реальных ранних/поздних событий.
      startHour = Math.min(startHour, Math.floor(start.minutes / 60));
      endHour = Math.max(endHour, Math.ceil(endMin / 60));
    }
    for (const b of cachedBookings) {
      if ((!journalCity || b.city === journalCity) && !['canceled', 'no_show'].includes(b.status)) place(b, byMaster);
    }
    for (const block of cachedTimeBlocks) place(block, blocksByMaster);
    const gridHeight = (endHour - startHour) * 60 * CAL_PX_PER_MIN;

    const grid = document.createElement('div');
    grid.className = 'cal-grid';
    grid.style.gridTemplateColumns = window.innerWidth <= 768
      ? `42px repeat(${masters.length}, minmax(160px, 1fr)) 0px`
      : `${CAL_TIME_AXIS_W}px repeat(${masters.length}, minmax(180px, 1fr)) ${CAL_TIME_AXIS_W}px`;
    grid.style.gridTemplateRows = `${CAL_HEAD_H}px ${gridHeight}px`;

    // Top-left corner
    const corner = document.createElement('div');
    corner.className = 'cal-corner';
    corner.style.gridRow = '1'; corner.style.gridColumn = '1';
    grid.appendChild(corner);

    // Master heads
    masters.forEach((m, i) => {
      const head = document.createElement('div');
      head.className = 'cal-master-head';
      head.style.gridRow = '1'; head.style.gridColumn = String(i + 2);
      const rows = journalShiftRows.get(m.id);
      const shift = rows?.get(dayISO);
      const summary = !canViewBookingSchedule() ? 'Нет доступа к графику'
        : journalShiftRows.has(m.id) ? !rows ? 'Не удалось загрузить смену'
          : journalCity && shift?.city !== journalCity ? `Нет смены в ${journalCity === 'Москва' ? 'Москве' : 'Каспийске'}` : shiftSummary(shift)
        : 'Загружаем смену…';
      head.title = summary;
      const initials = (m.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
      const headAvatar = m.avatar_url
        ? `<div class="cal-master-avatar" style="background-image:url('${m.avatar_url}');background-size:cover;background-position:center;"></div>`
        : `<div class="cal-master-avatar" style="background:${stringToColor(m.id)};color:#fff;">${escapeHtml(initials || '?')}</div>`;
      head.innerHTML = `
        ${headAvatar}
        <div class="cal-master-info">
          <div class="cal-master-name">${escapeHtml(m.display_name || '—')}</div>
          <div class="cal-master-hours">${escapeHtml(summary)}</div>
        </div>
      `;
      grid.appendChild(head);
    });

    // Top-right corner
    const cornerR = document.createElement('div');
    cornerR.className = 'cal-corner right';
    cornerR.style.gridRow = '1'; cornerR.style.gridColumn = String(masters.length + 2);
    grid.appendChild(cornerR);

    // Left time axis
    const axisL = document.createElement('div');
    axisL.className = 'cal-time-axis';
    axisL.style.gridRow = '2'; axisL.style.gridColumn = '1'; axisL.style.height = gridHeight + 'px';
    for (let h = startHour; h <= endHour; h++) {
      const lbl = document.createElement('div');
      lbl.className = 'cal-hour-label';
      lbl.style.top = ((h - startHour) * CAL_HOUR_H * CAL_PX_PER_MIN) + 'px';
      lbl.textContent = `${String(h).padStart(2, '0')}:00`;
      axisL.appendChild(lbl);
    }
    grid.appendChild(axisL);

    // Master columns
    masters.forEach((m, i) => {
      const col = document.createElement('div');
      col.className = 'cal-master-col';
      col.style.gridRow = '2'; col.style.gridColumn = String(i + 2);
      col.style.height = gridHeight + 'px';
      col.style.cursor = 'pointer';
      col.title = 'Кликните по свободному времени, чтобы создать запись';

      // Клик по пустому месту колонки → поповер с выбором времени начала
      col.addEventListener('click', (e) => {
        if (e.target.closest('.cal-booking')) return; // по существующей записи — не создаём
        if (e.target.closest('.cal-block')) return;   // по занятому времени — тоже
        const rect = col.getBoundingClientRect();
        const y = e.clientY - rect.top;
        let minutes = Math.floor((y / CAL_PX_PER_MIN) / 5) * 5; // снап к 5 мин вниз
        minutes = Math.max(0, minutes);
        const abs = startHour * 60 + minutes;
        if (abs >= Math.min(endHour * 60 + 1, 1440)) return;
        openSlotPopover(m.id, dayISO, abs, e.clientX, e.clientY, endHour);
      });

      // Занятое время мастера — серой штриховкой под записями.
      blocksByMaster.get(m.id).forEach(({ row: tb, start, endMin }) => {
        const sMin = start.minutes - startHour * 60;
        const el = document.createElement('div');
        el.className = 'cal-block';
        el.style.top = (sMin * CAL_PX_PER_MIN) + 'px';
        el.style.height = Math.max(20, (endMin - start.minutes) * CAL_PX_PER_MIN) + 'px';
        el.dataset.blockId = tb.id;
        el.title = `Занято${tb.reason ? ': ' + tb.reason : ''} — нажмите, чтобы освободить`;
        if (tb.color) {
          el.style.borderColor = tb.color;
          el.style.background = `${tb.color}22`; // тот же цвет, но полупрозрачный
        }
        const durMin = Math.round((Date.parse(tb.ends_at) - Date.parse(tb.starts_at)) / 60_000);
        const durLabel = durMin >= 60
          ? `${Math.floor(durMin / 60)} ч${durMin % 60 ? ' ' + (durMin % 60) + ' мин' : ''}`
          : `${durMin} мин`;
        el.innerHTML = `
          <div class="cal-block-time">${formatJournalTimeRange(tb.starts_at, tb.ends_at)} · ${durLabel}</div>
          ${tb.reason ? `<div class="cal-block-reason">${escapeHtml(tb.reason)}</div>` : ''}
        `;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void releaseTimeBlock(tb);
        });
        col.appendChild(el);
      });


      const list = byMaster.get(m.id) || [];
      list.forEach(({ row: b, start, endMin }) => {
        const top = (start.minutes - startHour * 60) * CAL_PX_PER_MIN;
        const height = Math.max(28, (endMin - start.minutes) * CAL_PX_PER_MIN);

        const block = document.createElement('div');
        block.className = `cal-booking ${b.status || ''}`;
        block.dataset.city = b.city || '';
        const auditLabels = bookingShiftWarnings(b);
        if (!hasKnownCity(b)) auditLabels.unshift('Город не указан');
        block.title = [hasKnownCity(b) ? `Город: ${b.city}` : '', ...auditLabels].filter(Boolean).join(' · ');
        if (auditLabels.length) block.classList.add('has-audit');
        block.style.top = top + 'px';
        block.style.height = height + 'px';
        // Два вхождения одного часа не должны перекрывать друг друга и перехватывать клик.
        const fold = list.find((other) => other.start.offset !== start.offset
          && other.start.minutes < start.minutes + height / CAL_PX_PER_MIN
          && start.minutes < Math.max(other.endMin, other.start.minutes + 28 / CAL_PX_PER_MIN));
        if (fold) block.style[start.offset > fold.start.offset ? 'right' : 'left'] = 'calc(50% + 2px)';
        block.dataset.id = b.id;

        const services = (b.services || []).map((s) => s.service_name).join(', ');
        const note = b.notes || '';
        const createdAt = b.created_at ? new Date(b.created_at).getTime() : 0;
        const isNew = createdAt && (Date.now() - createdAt) < 24 * 3600 * 1000;
        const isPaid = !!b.paid_at;

        const badges = [];
        if (note) badges.push(`<span class="cal-badge message" title="есть заметка"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M21 11.5a8.4 8.4 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.4 8.4 0 01-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.4 8.4 0 013.8-.9h.5a8.5 8.5 0 018 8v.5z" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`);
        if (b.status === 'confirmed' || isPaid) badges.push(`<span class="cal-badge confirmed" title="подтверждена"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`);
        if (isNew) badges.push(`<span class="cal-badge new">NEW</span>`);

        const showFull = height >= 56;
        const phoneBlock = showFull && b.client_phone ? `<div class="cal-booking-phone">${escapeHtml(b.client_phone)}</div>` : '';
        const svcBlock = showFull && services ? `<div class="cal-booking-svc">${escapeHtml(services)}</div>` : '';
        const noteBlock = showFull && note && height >= 90 ? `<div class="cal-booking-note">${escapeHtml(note)}</div>` : '';

        block.innerHTML = `
          ${badges.length ? `<div class="cal-booking-badges">${badges.join('')}</div>` : ''}
          <div class="cal-booking-time">${formatJournalTimeRange(b.starts_at, b.ends_at)}</div>
          ${auditLabels.length ? `<div class="cal-booking-audit">${escapeHtml(auditLabels.join(' · '))}</div>` : ''}
          <div class="cal-booking-name">${escapeHtml(b.client_name || '—')}</div>
          ${phoneBlock}
          ${svcBlock}
          ${noteBlock}
        `;

        // Цвет записи перекрывает статусный фон: администратор пометил визит
        // осознанно, и эта пометка важнее дефолтной раскраски по статусу.
        if (b.color) {
          block.style.background = `${b.color}2e`;
          block.style.borderLeftColor = b.color;
        }

        block.addEventListener('mouseenter', (e) => showBookingTooltip(b, e.currentTarget));
        block.addEventListener('mouseleave', hideBookingTooltip);
        // Все записи открываются одной формой: завершённые и отменённые —
        // в заблокированном виде. Разные окна для одного объекта путают
        // сильнее, чем недоступные поля с объяснением, почему они недоступны.
        block.addEventListener('click', () => openEditBooking(b));

        col.appendChild(block);
      });

      grid.appendChild(col);
    });

    // Right time axis
    const axisR = document.createElement('div');
    axisR.className = 'cal-time-axis right';
    axisR.style.gridRow = '2'; axisR.style.gridColumn = String(masters.length + 2);
    axisR.style.height = gridHeight + 'px';
    for (let h = startHour; h <= endHour; h++) {
      const lbl = document.createElement('div');
      lbl.className = 'cal-hour-label';
      lbl.style.top = ((h - startHour) * CAL_HOUR_H * CAL_PX_PER_MIN) + 'px';
      lbl.textContent = `${String(h).padStart(2, '0')}:00`;
      axisR.appendChild(lbl);
    }
    grid.appendChild(axisR);

    els.journalCalendar.innerHTML = '';
    els.journalCalendar.appendChild(grid);
  }

  // ===== Mini-calendar (right aside in journal) =====
  // Разметка общая для двух мест: календарь в правой колонке и всплывающий
  // календарь под датой в шапке журнала. Держать две копии сетки месяца
  // означало бы чинить выходные и «сегодня» дважды.
  function miniCalHtml(anchorMonth, selected) {
    const [y, m] = anchorMonth.split('-').map(Number);
    const first = journalCivilDate(`${anchorMonth}-01`);
    const monthName = MONTHS_RU[m - 1];
    const today = journalToday();
    const startDow = (first.getUTCDay() + 6) % 7; // monday-first
    const daysInMonth = new Date(y, m, 0).getDate();
    const prevDays = new Date(y, m - 1, 0).getDate();

    const dows = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];
    let html = `
      <div class="mini-cal-head">
        <button class="mini-cal-nav" data-mc="prev" type="button" aria-label="Назад">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 6l-6 6 6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div class="mini-cal-title">${escapeHtml(monthName)}</div>
        <button class="mini-cal-nav" data-mc="next" type="button" aria-label="Вперёд">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
      <div class="mini-cal-grid">
        ${dows.map((d, idx) => `<div class="mini-cal-dow ${idx >= 5 ? 'weekend' : ''}">${d}</div>`).join('')}
    `;
    for (let i = 0; i < startDow; i++) {
      const day = prevDays - startDow + i + 1;
      const prevM = m === 1 ? 12 : m - 1;
      const prevY = m === 1 ? y - 1 : y;
      const iso = `${prevY}-${String(prevM).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      html += `<div class="mini-cal-day outside" data-iso="${iso}">${day}</div>`;
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dt = journalCivilDate(iso);
      const dow = dt.getUTCDay();
      const isWk = dow === 0 || dow === 6;
      const isToday = iso === today;
      const isSelected = iso === selected;
      const cls = ['mini-cal-day'];
      if (isWk) cls.push('weekend');
      if (isToday) cls.push('today');
      if (isSelected) cls.push('selected');
      html += `<div class="${cls.join(' ')}" data-iso="${iso}">${d}</div>`;
    }
    const used = startDow + daysInMonth;
    const trail = used % 7 === 0 ? 0 : 7 - (used % 7);
    for (let i = 1; i <= trail; i++) {
      const nextM = m === 12 ? 1 : m + 1;
      const nextY = m === 12 ? y + 1 : y;
      const iso = `${nextY}-${String(nextM).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      html += `<div class="mini-cal-day outside" data-iso="${iso}">${i}</div>`;
    }
    html += '</div>';
    return html;
  }

  // Сдвиг месяца в сетке: 'prev' | 'next'.
  function shiftMonth(anchorMonth, dir) {
    const [yy, mm] = anchorMonth.split('-').map(Number);
    let nm = mm + (dir === 'next' ? 1 : -1);
    let ny = yy;
    if (nm < 1) { nm = 12; ny--; }
    if (nm > 12) { nm = 1; ny++; }
    return `${ny}-${String(nm).padStart(2, '0')}`;
  }

  function renderMiniCal() {
    if (!els.miniCal) return;
    const selected = els.journalDate.value || journalToday();
    if (!miniCalAnchor) miniCalAnchor = selected.slice(0, 7);
    els.miniCal.innerHTML = miniCalHtml(miniCalAnchor, selected);
  }

  // Делегирование, а не слушатели на ячейках: сетка перерисовывается на каждое
  // переключение месяца, и прямые слушатели пришлось бы навешивать заново.
  els.miniCal?.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-mc]');
    if (nav) {
      miniCalAnchor = shiftMonth(miniCalAnchor || journalToday().slice(0, 7), nav.dataset.mc);
      renderMiniCal();
      return;
    }
    const cell = e.target.closest('.mini-cal-day');
    if (!cell?.dataset.iso) return;
    pickJournalDate(cell.dataset.iso);
  });

  // ===== Календарь под датой в шапке журнала =====
  // Дата в шапке раньше прикрывала невидимый input[type=date]: клик по ней
  // ставил фокус, но нативный календарь Chrome так не раскрывается — по нажатию
  // не происходило ничего. Показываем ту же сетку месяца, что и в правой
  // колонке: она видна и в списочном режиме, где правой колонки нет.
  let datePopAnchor = null;

  function journalDatePopEl() { return document.getElementById('journalDatePop'); }

  function renderJournalDatePop() {
    const pop = journalDatePopEl();
    if (!pop) return;
    const selected = els.journalDate.value || journalToday();
    if (!datePopAnchor) datePopAnchor = selected.slice(0, 7);
    pop.innerHTML = miniCalHtml(datePopAnchor, selected);
  }

  function openJournalDatePop() {
    const pop = journalDatePopEl();
    if (!pop) return;
    // Месяц открываем на выбранной дате, а не там, где его оставили в прошлый
    // раз: иначе после перехода стрелками календарь показывает чужой месяц.
    datePopAnchor = (els.journalDate.value || journalToday()).slice(0, 7);
    renderJournalDatePop();
    pop.hidden = false;
    els.journalDateBtn?.setAttribute('aria-expanded', 'true');
  }

  function closeJournalDatePop() {
    const pop = journalDatePopEl();
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    els.journalDateBtn?.setAttribute('aria-expanded', 'false');
  }

  // Выбор числа из любой сетки: обе меняют якорь журнала, период не трогаем —
  // в режиме «Неделя» или «Месяц» показывается тот период, куда попало число.
  function pickJournalDate(iso) {
    journalRelativeDay = null;
    els.journalDate.value = iso;
    miniCalAnchor = iso.slice(0, 7);
    datePopAnchor = miniCalAnchor;
    closeJournalDatePop();
    void loadBookings();
  }

  els.journalDateBtn?.addEventListener('click', () => {
    if (journalDatePopEl()?.hidden === false) closeJournalDatePop();
    else openJournalDatePop();
  });

  journalDatePopEl()?.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-mc]');
    if (nav) {
      // Нажатая стрелка исчезает вместе с перерисованной сеткой, и до
      // обработчика «клик мимо» доходит уже отцепленный от документа узел —
      // календарь принимал такой клик за внешний и закрывался на каждом
      // переключении месяца. Дальше событию идти незачем.
      e.stopPropagation();
      datePopAnchor = shiftMonth(datePopAnchor || journalToday().slice(0, 7), nav.dataset.mc);
      renderJournalDatePop();
      return;
    }
    const cell = e.target.closest('.mini-cal-day');
    if (!cell?.dataset.iso) return;
    pickJournalDate(cell.dataset.iso);
  });

  document.addEventListener('click', (e) => {
    if (journalDatePopEl()?.hidden !== false) return;
    // composedPath, а не closest от target: путь события помнит исходные узлы,
    // даже если обработчик выше уже заменил разметку под ними.
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
    if (path.some((el) => el instanceof Element && el.classList.contains('journal-datepick'))) return;
    closeJournalDatePop();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeJournalDatePop();
  });

  // ===== Finance widget =====
  function renderFinance() {
    if (!els.financeTotal) return;
    let cash = 0, card = 0;
    cachedBookings.forEach((b) => {
      if (!b.paid_at) return;
      const total = Number(b.total_price) || 0;
      if (b.payment_method === 'cash') cash += total;
      else card += total;
    });
    const total = cash + card;
    els.financeTotal.textContent = total > 0 ? total.toLocaleString('ru-RU') : '0';
    els.financeCash.textContent = cash.toLocaleString('ru-RU');
    els.financeCard.textContent = card.toLocaleString('ru-RU');
    if (els.financeDonutCash) {
      const cashPct = total > 0 ? (cash / total) * 100 : 0;
      els.financeDonutCash.setAttribute('stroke-dasharray', `${cashPct} ${100 - cashPct}`);
    }
  }

  // ===== Date label / nav =====
  function updateJournalDateLabel() {
    if (!els.journalDateLabel) return;
    els.journalDateLabel.textContent = formatRangeLabel(getJournalRange());
    updateJournalPeriodActive();
  }

  // Подсветка пилюль: активная — та, что соответствует текущему период+якорю.
  function updateJournalPeriodActive() {
    if (!els.journalPeriodBtns?.length) return;
    const anchor = els.journalDate.value || journalToday();
    const today = journalToday();
    const tomorrow = addJournalDays(today, 1);
    let active = '';
    if (journalPeriod === 'day' && anchor === today) active = 'today';
    else if (journalPeriod === 'day' && anchor === tomorrow) active = 'tomorrow';
    else if (journalPeriod === 'week') active = 'week';
    else if (journalPeriod === 'month') active = 'month';
    els.journalPeriodBtns.forEach((b) => b.classList.toggle('active', b.dataset.period === active));
  }

  // Стрелки вперёд/назад двигают на 1 единицу периода (день/неделя/месяц).
  function shiftJournalDate(direction) {
    const cur = els.journalDate.value || journalToday();
    let next;
    if (journalPeriod === 'month') {
      const [y, m] = cur.split('-').map(Number);
      next = new Date(Date.UTC(y, m - 1 + direction, 1)).toISOString().slice(0, 10);
    } else {
      const step = journalPeriod === 'week' ? 7 : 1;
      next = addJournalDays(cur, step * direction);
    }
    journalRelativeDay = null;
    els.journalDate.value = next;
    miniCalAnchor = next.slice(0, 7);
    void loadBookings();
  }

  function setJournalPeriod(period, anchor, relativeDay = null) {
    journalPeriod = period;
    localStorage.setItem('journalPeriod', period);
    if (anchor) {
      journalRelativeDay = relativeDay;
      els.journalDate.value = anchor;
      miniCalAnchor = anchor.slice(0, 7);
    }
    void loadBookings();
  }

  function _renderCalendarLegacy() {
    if (!els.journalCalendar) return;
    const masters = cachedMasters.filter((m) => isJournalMaster(m)
      && (!jrnSelectedMasters || jrnSelectedMasters.has(m.id)));
    if (masters.length === 0) {
      els.journalCalendar.innerHTML = '<div class="empty">Сначала добавь хотя бы одного сотрудника.</div>';
      return;
    }
    const totalHeight = (CAL_END_HOUR - CAL_START_HOUR) * 60 * CAL_PX_PER_MIN;
    const masterMap = new Map(masters.map((m) => [m.id, m]));
    const byMaster = new Map(masters.map((m) => [m.id, []]));
    cachedBookings.forEach((b) => {
      if (b.status === 'canceled') return;
      const arr = byMaster.get(b.master_id);
      if (arr) arr.push(b);
    });

    const headerCols = masters.map((m) => {
      const initial = (m.display_name || '?')[0].toUpperCase();
      return `
        <div class="cal-master-head">
          <div class="user-avatar small" style="background: ${stringToColor(m.id)}">${escapeHtml(initial)}</div>
          <div class="cal-master-name">${escapeHtml(m.display_name)}</div>
        </div>`;
    }).join('');

    const hourLabels = [];
    for (let h = CAL_START_HOUR; h < CAL_END_HOUR; h++) {
      hourLabels.push(`<div class="cal-hour-label" style="height: ${60 * CAL_PX_PER_MIN}px">${String(h).padStart(2, '0')}:00</div>`);
    }

    const masterCols = masters.map((m) => {
      const bookings = byMaster.get(m.id) || [];
      const blocks = bookings.map((b) => {
        const start = new Date(b.starts_at);
        const end = new Date(b.ends_at);
        const startMin = (start.getHours() - CAL_START_HOUR) * 60 + start.getMinutes();
        const durMin = Math.max(15, (end - start) / 60_000);
        const top = startMin * CAL_PX_PER_MIN;
        const height = durMin * CAL_PX_PER_MIN;
        const color = (b.services?.[0]?.color)
          || stringToColor((b.services?.[0]?.service_id || b.id) + 'svc');
        const services = (b.services || []).map((s) => s.service_name).join(', ');
        const isPending = b.status === 'pending';
        const isDone = b.status === 'completed';
        const startStr = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
        const endStr = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
        return `
          <div class="cal-booking ${isPending ? 'pending' : ''} ${isDone ? 'done' : ''}"
               style="top: ${top}px; height: ${height}px; background: ${color}22; border-left-color: ${color};"
               data-id="${b.id}"
               title="${escapeHtml(b.client_name || '')} · ${escapeHtml(b.client_phone || '')}\n${escapeHtml(services)}\n${startStr}-${endStr}\n${formatPrice(b.total_price)}\nstatus: ${escapeHtml(b.status)}">
            <div class="cal-booking-time">${startStr}–${endStr}</div>
            <div class="cal-booking-name">${escapeHtml(b.client_name || '—')}</div>
            <div class="cal-booking-svc">${escapeHtml(services || '')}</div>
            ${isPending ? '<div class="cal-booking-badge">NEW</div>' : ''}
          </div>`;
      }).join('');
      const lines = [];
      for (let h = CAL_START_HOUR + 1; h < CAL_END_HOUR; h++) {
        lines.push(`<div class="cal-hour-line" style="top: ${(h - CAL_START_HOUR) * 60 * CAL_PX_PER_MIN}px"></div>`);
      }
      for (let h = CAL_START_HOUR; h < CAL_END_HOUR; h++) {
        lines.push(`<div class="cal-half-line" style="top: ${((h - CAL_START_HOUR) * 60 + 30) * CAL_PX_PER_MIN}px"></div>`);
      }
      return `
        <div class="cal-master-col" data-master-id="${m.id}" style="height: ${totalHeight}px">
          ${lines.join('')}
          ${blocks}
        </div>`;
    }).join('');

    els.journalCalendar.innerHTML = `
      <div class="cal-grid" style="grid-template-columns: 60px repeat(${masters.length}, 1fr)">
        <div class="cal-corner"></div>
        ${headerCols}
        <div class="cal-time-axis">${hourLabels.join('')}</div>
        ${masterCols}
      </div>`;

    els.journalCalendar.querySelectorAll('.cal-booking').forEach((blk) => {
      blk.addEventListener('click', () => {
        const id = blk.getAttribute('data-id');
        const b = cachedBookings.find((x) => x.id === id);
        if (!b) return;
        const master = masterMap.get(b.master_id);
        const lines = [
          `${b.client_name || '—'} · ${b.client_phone || ''}`,
          `${master?.display_name || ''}`,
          `${(b.services || []).map((s) => s.service_name).join(', ')}`,
          `${new Date(b.starts_at).toLocaleString('ru-RU')} → ${new Date(b.ends_at).toLocaleTimeString('ru-RU').slice(0, 5)}`,
          `Сумма: ${formatPrice(b.total_price)}`,
          `Статус: ${b.status}`,
        ];
        if (b.notes) lines.push(`Заметка: ${b.notes}`);
        toast(lines.join('\n'));
      });
    });
  }

  function renderJournalMonth() {
    const host = document.getElementById('journalMonthCalendar');
    if (journalMode !== 'month') return;
    const anchor = (els.journalDate.value || journalToday()).slice(0, 7);
    const range = monthRange(anchor);
    const first = journalCivilDate(range.from).getUTCDay();
    const leading = (first + 6) % 7;
    const counts = new Map();
    for (const booking of getFilteredBookings()) {
      const { date } = journalWall(booking.starts_at);
      counts.set(date, (counts.get(date) || 0) + 1);
    }
    const today = journalToday();
    host.innerHTML = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((day) => `<b class="journal-month-weekday">${day}</b>`).join('')
      + '<span></span>'.repeat(leading)
      + Array.from({ length: range.days }, (_, index) => {
        const iso = addJournalDays(range.from, index);
        const count = counts.get(iso);
        return `<button type="button" data-month-date="${iso}" class="${iso === today ? 'today' : ''}"><b>${index + 1}</b><small>${count ? `${count} зап.` : '—'}</small></button>`;
      }).join('');
  }
  document.getElementById('journalMonthCalendar')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-month-date]');
    if (!button) return;
    journalMode = 'calendar';
    setJournalPeriod('day', button.dataset.monthDate);
  });

  function renderJournalDateStrip() {
    const strip = document.getElementById('journalDateStrip');
    const anchor = els.journalDate.value || journalToday();
    const from = addJournalDays(anchor, -3);
    strip.innerHTML = Array.from({ length: 11 }, (_, index) => addJournalDays(from, index)).map((iso) => {
      const d = journalCivilDate(iso);
      return `<button type="button" data-journal-date="${iso}" class="${iso === anchor ? 'active' : ''}" aria-pressed="${iso === anchor}"><b>${d.getUTCDate()} ${WEEKDAYS_RU[d.getUTCDay()]}</b><span>${MONTHS_RU_SHORT[d.getUTCMonth()]}</span></button>`;
    }).join('');
    document.querySelectorAll('[data-journal-mode]').forEach((btn) => {
      const active = btn.dataset.journalMode === (journalPeriod === 'month' ? 'month' : journalMode === 'list' ? 'list' : 'day');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.getElementById('journalSort').hidden = journalMode !== 'list';
  }

  document.getElementById('journalDateStrip')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-journal-date]');
    if (button) { journalPeriod = 'day'; pickJournalDate(button.dataset.journalDate); }
  });
  document.getElementById('journalMobileModes')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-journal-mode]');
    if (!button) return;
    journalMode = button.dataset.journalMode === 'day' ? 'calendar' : button.dataset.journalMode;
    localStorage.setItem('journalMode', journalMode);
    setJournalPeriod(button.dataset.journalMode === 'month' ? 'month' : 'day');
  });
  document.getElementById('journalCity')?.addEventListener('change', (event) => {
    journalCity = event.target.value;
    jrnSelectedMasters = null;
    journalFilters.master_id = '';
    populateJournalFilters();
    void loadBookings();
  });
  document.getElementById('journalSort')?.addEventListener('change', (event) => {
    journalSort = event.target.value;
    renderJournal();
  });
  document.getElementById('journalFab')?.addEventListener('click', () => els.addBookingToggle?.click());
  document.getElementById('mobileBottomNav')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-mobile-view]');
    if (button) setView(button.dataset.mobileView);
    if (event.target.closest('[data-mobile-menu]')) _toggleSidebar();
  });

  function renderJournal() {
    if (!els.journalCounter) return;
    els.journalCounter.textContent = journalBookingState === 'ready' ? String(cachedBookings.length) : '—';
    renderJournalAuditLists();
    updateJournalDateLabel();
    renderJournalDateStrip();
    applyJournalMode();
    populateJournalFilters();
    renderCalendar();
    renderMiniCal();
    renderJournalMonth();
    renderFinance();
    const filtered = getFilteredBookings();
    renderJournalCharts(filtered);
    if (cachedBookings.length === 0) {
      const empty = { loading: 'Загрузка записей…', error: 'Данные записей недоступны.', ready: 'На этот период записей нет.' };
      els.journalList.innerHTML = `<div class="empty">${empty[journalBookingState]}</div>`;
      return;
    }
    if (filtered.length === 0) {
      els.journalList.innerHTML = '<div class="empty">Под фильтры ничего не подходит.</div>';
      return;
    }
    const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name]));
    const showDate = journalPeriod !== 'day';
    els.journalList.innerHTML = sortJournalBookings(filtered, journalSort).map((b) => {
      const master = masterMap.get(b.master_id) || '?';
      const services = (b.services || []).map((s) => escapeHtml(s.service_name)).join(', ');
      const status = STATUS_LABEL[b.status] || { ru: b.status, cls: 'pill-mute', icon: '' };
      const isActive = b.status === 'pending' || b.status === 'confirmed';
      const payBadge = b.status === 'completed' && b.payment_method
        ? `<span class="pay-badge pay-${b.payment_method}">${{ cash: 'Нал', card: 'Карта', online: 'Онлайн', balance: 'Баланс' }[b.payment_method] || ''}</span>`
        : '';
      const actions = isActive
        ? `<button class="btn-ghost btn-xs" data-action="cancel" data-id="${b.id}">Отменить</button>
           <button class="btn-secondary btn-xs" data-action="complete" data-id="${b.id}">Завершить</button>`
        : '';
      const start = journalWall(b.starts_at);
      const datePrefix = showDate
        ? `<span class="booking-date">${Number(start.date.slice(8))} ${MONTHS_RU_GENITIVE[Number(start.date.slice(5, 7)) - 1]}</span> `
        : '';
      return `
        <div class="row-item booking-row ${isActive ? '' : 'inactive'} status-${b.status}" data-city="${escapeHtml(b.city || '')}" data-booking-id="${b.id}">
          <div class="booking-time">${datePrefix}${formatJournalTimeRange(b.starts_at, b.ends_at)}</div>
          <div class="row-main">
            <div class="row-name">${escapeHtml(b.client_name || '—')} · ${escapeHtml(b.client_phone || '')}</div>
            <div class="row-meta">${escapeHtml(hasKnownCity(b) ? b.city : 'Город не указан')} · ${escapeHtml(master)} · ${services}</div>
            ${bookingShiftWarnings(b).map(message => `<div class="cal-booking-audit">${escapeHtml(message)}</div>`).join('')}
          </div>
          <div class="booking-right">
            <div class="row-stat">${formatPrice(b.total_price)}${payBadge}</div>
            <span class="status-pill ${status.cls}">${escapeHtml(status.ru)}</span>
          </div>
          ${actions ? `<div class="booking-actions">${actions}</div>` : ''}
        </div>
      `;
    }).join('');

    els.journalList.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const action = btn.getAttribute('data-action');
        if (!id) return;
        const booking = cachedBookings.find((b) => b.id === id);
        if (booking) openEditBooking(booking);
      });
    });

    els.journalList.querySelectorAll('.booking-row[data-booking-id]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const b = cachedBookings.find((x) => x.id === row.dataset.bookingId);
        if (b) openEditBooking(b);
      });
    });
  }

  // ===== Journal charts (4 donuts in list mode) =====
  const CHART_PALETTE = ['#93494b', '#22c5d8', '#22c55e', '#f59e0b', '#ec4899', '#94a3b8'];
  // Палитры по типу графика, как у DIKIDI:
  // masters — мягкие пастельные (голубой → розовый → зелёный → лавандовый → персиковый)
  // services — насыщенные разноцветные (синий, жёлтый, фиолетовый, мятный, оранжевый)
  // sources — оттенки красного (один источник = монотон)
  // types — оттенки зелёного
  const CHART_PALETTES = {
    masters:  ['#5dade2', '#ec7ab7', '#82c995', '#a78bfa', '#f4a261', '#f1c40f'],
    services: ['#3b82f6', '#facc15', '#a855f7', '#5eead4', '#fb923c', '#f472b6'],
    sources:  ['#ef4444', '#f87171', '#fca5a5', '#fecaca', '#fed7d7', '#fee2e2'],
    types:    ['#16a34a', '#22c55e', '#4ade80', '#86efac', '#bbf7d0', '#dcfce7'],
  };
  function paletteFor(kind) { return CHART_PALETTES[kind] || CHART_PALETTE; }

  function aggregateTop(items, keyFn, labelFn, limit = 5) {
    const counts = new Map();
    items.forEach((b) => {
      const keys = keyFn(b);
      (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
        if (!k) return;
        counts.set(k, (counts.get(k) || 0) + 1);
      });
    });
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, limit).map(([k, n]) => ({ key: k, label: labelFn(k), value: n }));
    const restSum = sorted.slice(limit).reduce((acc, [, n]) => acc + n, 0);
    if (restSum > 0) top.push({ key: '__rest', label: 'Остальные', value: restSum });
    return top;
  }

  // Рендерит donut в svg по {label, value} массиву. Сегмент = stroke-dasharray на круге.
  // Палитра по типу графика (masters/services/sources/types) — как в DIKIDI у каждой карточки своя.
  // Без числа в центре (DIKIDI его не показывает).
  function renderDonut(svg, segments, total, kind) {
    if (!svg) return;
    const palette = paletteFor(kind);
    if (!total || segments.length === 0) {
      svg.innerHTML = `<circle cx="21" cy="21" r="15.915" fill="none" stroke="#e5e7eb" stroke-width="5.4"/>`;
      return;
    }
    let offset = 25; // визуальный поворот — старт сверху
    const arcs = segments.map((s, i) => {
      const len = (s.value / total) * 100;
      const arc = `<circle cx="21" cy="21" r="15.915" fill="none"
        stroke="${palette[i % palette.length]}" stroke-width="5.4"
        stroke-dasharray="${len.toFixed(2)} ${(100 - len).toFixed(2)}"
        stroke-dashoffset="${offset.toFixed(2)}"
        stroke-linecap="butt"/>`;
      offset = (offset - len + 100) % 100;
      return arc;
    }).join('');
    svg.innerHTML = `
      <circle cx="21" cy="21" r="15.915" fill="none" stroke="#f1f5f9" stroke-width="5.4"/>
      ${arcs}`;
  }

  function renderLegend(ul, segments, kind) {
    if (!ul) return;
    const palette = paletteFor(kind);
    if (segments.length === 0) {
      ul.innerHTML = '<li class="legend-empty">нет данных</li>';
      return;
    }
    ul.innerHTML = segments.map((s, i) => `
      <li>
        <span class="dot" style="background:${palette[i % palette.length]}"></span>
        <span class="legend-label">${escapeHtml(s.label)}</span>
        <span class="legend-val">${s.value}</span>
      </li>
    `).join('');
  }

  function renderJournalCharts(filtered) {
    if (!els.journalCharts) return;
    const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name]));
    const masterAgg = aggregateTop(filtered, (b) => b.master_id, (k) => masterMap.get(k) || '—');
    const serviceAgg = aggregateTop(
      filtered,
      (b) => (b.services || []).map((s) => s.service_id),
      (k) => {
        for (const b of filtered) {
          const s = (b.services || []).find((x) => x.service_id === k);
          if (s) return s.service_name;
        }
        return '—';
      },
    );
    const sourceLabels = { manual: 'Вручную', widget: 'Виджет', public: 'Публичный', api: 'API', ios: 'Приложение iOS', android: 'Приложение Android' };
    const sourceAgg = aggregateTop(filtered, (b) => b.source || 'manual', (k) => sourceLabels[k] || k);
    // Типы записей — пока есть только один тип «Личный кабинет», но если backend пришлёт type — отрисуем.
    const typeLabels = { lk: 'Личный кабинет', online: 'Онлайн', walk_in: 'С улицы', repeat: 'Повторная' };
    const typeAgg = aggregateTop(filtered, (b) => b.type || 'lk', (k) => typeLabels[k] || k);

    const total = filtered.length;
    renderDonut(els.journalCharts.querySelector('[data-chart="masters"]'), masterAgg, total, 'masters');
    renderLegend(els.legendMasters, masterAgg, 'masters');
    renderDonut(els.journalCharts.querySelector('[data-chart="services"]'), serviceAgg, serviceAgg.reduce((a, s) => a + s.value, 0), 'services');
    renderLegend(els.legendServices, serviceAgg, 'services');
    renderDonut(els.journalCharts.querySelector('[data-chart="sources"]'), sourceAgg, total, 'sources');
    renderLegend(els.legendSources, sourceAgg, 'sources');

    // 4-я карточка — типы записей. Если в HTML она была-заглушка с «Phase 1» — заменим на нормальную.
    const typesCard = els.journalCharts.querySelector('.chart-card:nth-child(4) .chart-card-body');
    if (typesCard) {
      typesCard.classList.remove('chart-card-empty');
      typesCard.innerHTML = `
        <svg class="donut-svg" viewBox="0 0 42 42" width="120" height="120" data-chart="types"></svg>
        <ul class="chart-legend" id="legendTypes"></ul>
      `;
      renderDonut(typesCard.querySelector('[data-chart="types"]'), typeAgg, total, 'types');
      renderLegend(typesCard.querySelector('#legendTypes'), typeAgg, 'types');
    }
  }

  // ===== Booking view modal =====

  let _bkModalCurrent = null;

  function openBookingModal(b) {
    closeBkTopup();
    _bkModalCurrent = b;
    const masterName = (new Map(cachedMasters.map((m) => [m.id, m.display_name]))).get(b.master_id) || '—';
    const status = STATUS_LABEL[b.status] || { ru: b.status, cls: 'pill-mute' };
    const isCanceled = b.status === 'canceled' || b.status === 'no_show';

    if (els.bkModalDot) els.bkModalDot.style.background = STATUS_COLOR[b.status] || '#94a3b8';

    const [year, month, day] = journalWall(b.starts_at).date.split('-').map(Number);
    const dateStr = `${day} ${MONTHS_RU_GENITIVE[month - 1]} ${year}`;
    els.bkModalTitle.textContent = `${dateStr} · ${formatJournalTimeRange(b.starts_at, b.ends_at)}`;
    els.bkModal.classList.toggle('is-canceled', isCanceled);

    const svcRows = (b.services || []).map((s) => `
      <tr>
        <td>${escapeHtml(s.service_name)}</td>
        <td>${s.price ? formatPrice(s.price) : '—'}</td>
      </tr>
    `).join('');
    const totalRow = b.total_price
      ? `<tr><td><b>Итого</b></td><td><b>${formatPrice(b.total_price)}</b></td></tr>` : '';

    // Карточка приведена к стилю формы записи: секции с разделителями,
    // крупные значения и итог, а не мелкая таблица «label: value».
    const money = (v) => formatPrice(Number(v) || 0);
    const discountSum = Number(b.discount_amount || 0);
    const paidLabels = { cash: 'Наличные', card: 'Карта', online: 'Онлайн', balance: 'С баланса' };

    els.bkModalBody.innerHTML = `
      <div class="bkv-section">
        <div class="bkv-row">
          <span class="bkv-label">Статус</span>
          <span class="bkv-value"><span class="status-pill ${status.cls}">${escapeHtml(status.ru)}</span></span>
        </div>
        <div class="bkv-row">
          <span class="bkv-label">Сотрудник</span>
          <span class="bkv-value">${escapeHtml(masterName)}</span>
        </div>
        <div class="bkv-row">
          <span class="bkv-label">Клиент</span>
          <span class="bkv-value">${escapeHtml(b.client_name || '—')}</span>
        </div>
        <div class="bkv-row">
          <span class="bkv-label">Телефон</span>
          <span class="bkv-value">${escapeHtml(b.client_phone || '—')}</span>
        </div>
        <div class="bkv-row">
          <span class="bkv-label">Источник</span>
          <span class="bkv-value">${escapeHtml(SOURCE_LABEL[b.source] || b.source || 'Вручную')}</span>
        </div>
        ${b.payment_method ? `
        <div class="bkv-row">
          <span class="bkv-label">Оплата</span>
          <span class="bkv-value">${escapeHtml(paidLabels[b.payment_method] || b.payment_method)}${b.paid_at ? ' · оплачено' : ''}</span>
        </div>` : ''}
        ${b.notes ? `
        <div class="bkv-row">
          <span class="bkv-label">Комментарий</span>
          <span class="bkv-value">${escapeHtml(b.notes)}</span>
        </div>` : ''}
      </div>

      ${svcRows ? `
      <hr class="bk-divider" />
      <div class="bkv-section">
        <div class="bkv-svc-head">
          <span>Услуга</span><span>Цена</span>
        </div>
        ${(b.services || []).map((sv) => `
          <div class="bkv-svc-row">
            <span>${escapeHtml(sv.service_name)}</span>
            <span>${sv.price ? money(sv.price) : '—'}</span>
          </div>`).join('')}
        ${discountSum > 0 ? `
          <div class="bkv-svc-row bkv-discount">
            <span>Скидка${b.discount_pct > 0 ? ` ${b.discount_pct}%` : ''}</span>
            <span>−${money(discountSum)}</span>
          </div>` : ''}
        <div class="bkv-svc-row bkv-total">
          <span>Итого</span>
          <span>${money(Number(b.total_price || 0) - discountSum)}</span>
        </div>
      </div>` : ''}
    `;

    const isActive = ['pending', 'confirmed'].includes(b.status);
    if (els.bkModalRepeat) els.bkModalRepeat.hidden = !isCanceled;
    const completeBtn = document.getElementById('bkModalComplete');
    if (completeBtn) completeBtn.hidden = !isActive || !canAcceptBookingPayment(decodeJwt(store.access));
    const confirmBtn = document.getElementById('bkModalConfirm');
    if (confirmBtn) confirmBtn.hidden = b.status !== 'pending';
    const cancelBtn2 = document.getElementById('bkModalCancel2');
    if (cancelBtn2) cancelBtn2.hidden = !isActive;
    const noShowBtn = document.getElementById('bkModalNoShow');
    if (noShowBtn) noShowBtn.hidden = !isActive;
    // Пополнить лицевой счёт — если запись привязана к клиенту и роль admin/owner
    // (эндпоинт /balance/topup требует admin/owner — не показываем «мёртвую» кнопку мастеру).
    const topupRole = (decodeJwt(store.access) || {}).role;
    const canTopup = topupRole === 'owner' || topupRole === 'admin';
    const topupBtn = document.getElementById('bkModalTopup');
    if (topupBtn) topupBtn.hidden = !(b.client_id && canTopup);
    // Изменить можно только незавершённую запись: суммы завершённой уже ушли
    // в выручку, зарплату и финансовые операции — сервер такую правку отклонит.
    const editBtn = document.getElementById('bkModalEdit');
    if (editBtn) editBtn.hidden = !(isActive && canTopup);
    if (els.bkModalBackdrop) els.bkModalBackdrop.hidden = false;
    els.bkModal.hidden = false;
    _bkModalRelease = trapFocus(els.bkModal);
  }

  let _bkModalRelease = null;
  function closeBookingModal() {
    // Чек мог ещё ждать бонусы: закрытая карточка не должна открыть его позже.
    ++_saleModalRequest;
    closeBkTopup();
    _bkModalCurrent = null;
    if (els.bkModalBackdrop) els.bkModalBackdrop.hidden = true;
    if (els.bkModal) els.bkModal.hidden = true;
    if (_bkModalRelease) { _bkModalRelease(); _bkModalRelease = null; }
  }

  // ===== Модальное окно «Новая запись» / «Изменение записи» =====
  let _addBookingRelease = null;
  // id редактируемой записи; null — создаём новую.
  let editingBookingId = null;
  let editingBookingStart = null;
  let bookingSlotInstants = new Map();

  function openEditBooking(b) {
    // Оплаченную запись править можно: в кассе ошибаются, и исправить цену
    // должно быть можно — так же работает DIKIDI. Заблокирована только
    // отменённая: менять в ней нечего.
    const readOnly = b.status === 'canceled' || b.status === 'no_show';
    closeBookingModal();
    // Порядок важен: resetBookingForm() обнуляет editingBookingId, поэтому
    // сначала чистим форму и только потом помечаем режим правки. Иначе
    // сохранение уходило в POST и создавало дубль на занятое время.
    resetBookingForm();
    editingBookingId = b.id;
    editingBookingStart = b.starts_at;
    openAddBookingModal();
    setAddBookingMode('booking');
    // Форма заполняется после populateBookingForm — она перерисовывает
    // селекты мастеров и список услуг асинхронно при первой загрузке.
    setTimeout(() => {
      const start = journalWall(b.starts_at);
      if (els.bMaster) els.bMaster.value = b.master_id;
      document.getElementById('bCity').value = b.city || '';
      if (els.bDate) els.bDate.value = start.date;
      if (els.bTime) {
        const time = start.time;
        els.bTime.innerHTML = `<option value="${time}">${time} · текущее время</option>`;
        els.bTime.value = time;
      }
      const phoneEl = document.getElementById('bPhone');
      if (phoneEl) phoneEl.value = b.client_phone || '';
      setBookingClientName(b.client_name);
      _clientSelectedLabel = clientLabel(b);
      if (els.bClientSearch) els.bClientSearch.value = _clientSelectedLabel;
      if (els.bManager && b.manager_id) els.bManager.value = b.manager_id;
      const notesEl = document.getElementById('bNotes');
      if (notesEl) notesEl.value = b.notes || '';

      // Услуги: отмечаем и подставляем цены записи, а не текущий прайс —
      // иначе редактирование молча переоценит запись по новому прайсу.
      // Цены берём из записи, а не из прайса: открытие на редактирование не
      // должно молча переоценить запись по новым ценам.
      svcRows = bookingServiceRows(b);
      renderServiceRows();
      selectedBookingColor = b.color || null;
      renderBookingColors();

      renderPayBar(b);
      void renderSelectedClient(b);
      document.querySelectorAll('#addBookingBlock .edit-only').forEach((el) => { el.hidden = false; });

      // Набор действий зависит от состояния записи: подтверждать уже
      // подтверждённую или пополнять счёт клиенту, которого нет, — некуда.
      const role = (decodeJwt(store.access) || {}).role;
      const canMoney = role === 'owner' || role === 'admin';
      const showIf = (id, cond) => {
        const el = document.getElementById(id);
        if (el) el.hidden = !cond;
      };
      showIf('bFootConfirm', b.status === 'pending');
      // «Оформить продажу» только для непроведённой записи: сервер её всё
      // равно отклонит (complete требует pending/confirmed), а администратор
      // успевал набрать способы оплаты и получал английское «not completable»
      // уже после ввода сумм. Оплаченная запись правится через возврат.
      showIf('bFootComplete', canAcceptBookingPayment(decodeJwt(store.access)) && (b.status === 'pending' || b.status === 'confirmed'));
      showIf('bFootTopup', !!b.client_id && canMoney);

      applyBookingReadOnly(readOnly, b);

      const title = document.getElementById('addBookingTitle');
      if (title) title.textContent = readOnly ? 'Запись' : 'Изменение записи';
      const submit = document.getElementById('addBookingSubmit');
      if (submit) { submit.textContent = 'Сохранить'; submit.hidden = readOnly; }
      // Занимать время в режиме правки нечего — вкладку прячем.
      const tabs = document.getElementById('addBookingTabs');
      if (tabs) tabs.hidden = true;
    }, 60);
  }

  let bookingFormSession;

  function openAddBookingModal() {
    bookingFormSession = store.session;
    closeBkTopup();
    populateBookingForm();
    // Палитра рисуется здесь, а не только в resetBookingForm: открытие через
    // клик по слоту сброс формы не делает, и палитра оставалась пустой.
    renderBookingColors();
    if (els.addBookingBackdrop) els.addBookingBackdrop.hidden = false;
    if (els.addBookingBlock) {
      els.addBookingBlock.hidden = false;
      _addBookingRelease = trapFocus(els.addBookingBlock);
    }
  }

  function closeAddBookingModal() {
    bookingFormSession = undefined;
    bkSlotsBox()?.querySelector('.bk-schedule-setup .ic-no')?.click();
    ++_bookingClientRenderRequest;
    ++_slotsReq;
    ++_bookingCityReq;
    closeBkTopup();
    if (els.addBookingBackdrop) els.addBookingBackdrop.hidden = true;
    if (els.addBookingBlock) els.addBookingBlock.hidden = true;
    if (_addBookingRelease) { _addBookingRelease(); _addBookingRelease = null; }
    closeClientSuggest();
  }

  const isAddBookingOpen = () => els.addBookingBlock && !els.addBookingBlock.hidden;

  function invalidateBookingFormSession() {
    if (!isAddBookingOpen() || bookingFormSession === store.session) return;
    closeAddBookingModal();
    resetBookingForm();
    bkSlotsBox()?.replaceChildren();
    toast('Сессия изменилась. Откройте запись заново.');
  }

  window.addEventListener('storage', (event) => {
    // Ротация access/refresh не меняет поколение; вход и выход меняют даже для той же учётки.
    if (event.key === 'auth_session' || event.key === null) invalidateBookingFormSession();
  });

  // ===== Поповер свободного слота (как в DIKIDI) =====
  // Клик по пустому месту в календаре не должен сразу открывать большую форму:
  // сначала уточняем минуты и выбираем, что делать — записать клиента или занять время.
  let _slotCtx = null; // { masterId, dateStr, minutes }

  const minutesToHHMM = (abs) =>
    `${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;

  function openSlotPopover(masterId, dateStr, absMinutes, clientX, clientY, endHour) {
    const pop = document.getElementById('slotPopover');
    const times = document.getElementById('slotPopoverTimes');
    if (!pop || !times) return;
    _slotCtx = { masterId, dateStr, minutes: absMinutes };

    // Три варианта с шагом 5 минут — попасть точно в 14:05 мышью нереально.
    const options = [absMinutes, absMinutes + 5, absMinutes + 10]
      .filter((m) => m < 1440 && Math.floor(m / 60) <= endHour);
    times.innerHTML = options.map((m, i) => `
      <button type="button" class="slot-time${i === 0 ? ' active' : ''}" data-min="${m}">${minutesToHHMM(m)}</button>
    `).join('');

    pop.hidden = false;
    // Позиционируем у курсора, но не даём вылезти за экран.
    const rect = pop.getBoundingClientRect();
    const left = Math.min(clientX + 8, window.innerWidth - rect.width - 12);
    const top = Math.min(clientY + 8, window.innerHeight - rect.height - 12);
    pop.style.left = Math.max(12, left) + 'px';
    pop.style.top = Math.max(12, top) + 'px';
  }

  function closeSlotPopover() {
    const pop = document.getElementById('slotPopover');
    if (pop) pop.hidden = true;
    _slotCtx = null;
  }

  document.getElementById('slotPopoverTimes')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.slot-time');
    if (!btn || !_slotCtx) return;
    _slotCtx.minutes = Number(btn.dataset.min);
    document.querySelectorAll('#slotPopoverTimes .slot-time')
      .forEach((b) => b.classList.toggle('active', b === btn));
  });

  document.getElementById('slotPopoverAdd')?.addEventListener('click', () => {
    if (!_slotCtx) return;
    const { masterId, dateStr, minutes } = _slotCtx;
    closeSlotPopover();
    openNewBookingAt(masterId, dateStr, minutesToHHMM(minutes));
  });

  document.getElementById('slotPopoverBlock')?.addEventListener('click', () => {
    if (!_slotCtx) return;
    const { masterId, dateStr, minutes } = _slotCtx;
    closeSlotPopover();
    openNewBookingAt(masterId, dateStr, minutesToHHMM(minutes));
    setTimeout(() => setAddBookingMode('block'), 10);
  });

  document.addEventListener('click', (e) => {
    const pop = document.getElementById('slotPopover');
    if (!pop || pop.hidden) return;
    if (pop.contains(e.target) || e.target.closest('.cal-master-col')) return;
    closeSlotPopover();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSlotPopover(); });

  // ===== Режим модалки: запись клиента или «занять время» =====
  let addBookingMode = 'booking';
  const inactiveBookingControls = new WeakMap();
  function syncBookingTabControls() {
    els.addBookingBlock?.querySelectorAll('.booking-only, .block-only').forEach(section => {
      const inactive = section.classList.contains('booking-only') ? addBookingMode === 'block' : addBookingMode !== 'block';
      section.querySelectorAll('input, select, textarea, button').forEach(control => {
        if (inactive) {
          if (!inactiveBookingControls.has(control)) inactiveBookingControls.set(control, control.disabled);
          control.disabled = true;
        } else if (inactiveBookingControls.has(control)) {
          control.disabled = inactiveBookingControls.get(control);
          inactiveBookingControls.delete(control);
        }
      });
    });
  }

  // Палитра меток занятого времени — как в DIKIDI: цветом кодируют причину.
  const BLOCK_COLORS = ['#9aa0a6', '#4c8bf5', '#34a853', '#fbbc04', '#ea4335', '#a142f4', '#00acc1', '#f57c00'];
  let selectedBlockColor = BLOCK_COLORS[0];

  function renderBlockColors() {
    const host = document.getElementById('bBlockColors');
    if (!host) return;
    host.innerHTML = BLOCK_COLORS.map((c) => `
      <button type="button" class="color-dot${c === selectedBlockColor ? ' active' : ''}"
              data-color="${c}" style="background:${c}" aria-label="Цвет ${c}"></button>
    `).join('');
  }

  // Цвет самой записи — та же палитра, но «без цвета» по умолчанию: красить
  // каждую запись необязательно, цветом помечают только особые визиты.
  let selectedBookingColor = null;

  function renderBookingColors() {
    const host = document.getElementById('bBookingColors');
    if (!host) return;
    const check = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    host.innerHTML = `
      <button type="button" class="bk-color bk-color--none${selectedBookingColor === null ? ' is-selected' : ''}"
              data-color="" title="Без цвета" aria-label="Без цвета"></button>
    ` + BLOCK_COLORS.map((c) => `
      <button type="button" class="bk-color${c === selectedBookingColor ? ' is-selected' : ''}"
              data-color="${c}" style="background:${c}" aria-label="Цвет ${c}">${c === selectedBookingColor ? check : ''}</button>
    `).join('');
  }

  document.getElementById('bBookingColors')?.addEventListener('click', (e) => {
    const dot = e.target.closest('.bk-color');
    if (!dot) return;
    const prev = selectedBookingColor;
    selectedBookingColor = dot.dataset.color || null;
    renderBookingColors();
    // В открытой записи цвет применяется сразу, без «Сохранить» — как и
    // правка суммы: администраторы меняли цвет, закрывали окно крестиком и
    // считали, что запись перекрашена. Шлём ТОЛЬКО цвет, чтобы не сохранить
    // заодно недоделанные правки остальных полей формы.
    if (editingBookingId && addBookingMode !== 'block' && prev !== selectedBookingColor) {
      void autoSaveBookingColor(editingBookingId, selectedBookingColor);
    }
  });

  async function autoSaveBookingColor(id, color) {
    const { ok, data, status } = await apiCall('PATCH', `/api/bookings/${id}`, { color });
    if (!ok) { toast(`Цвет не сохранён: ${data?.error || status}`); return; }
    await loadBookings();
    toast('Цвет записи обновлён');
  }

  document.getElementById('bBlockColors')?.addEventListener('click', (e) => {
    const dot = e.target.closest('.color-dot');
    if (!dot) return;
    selectedBlockColor = dot.dataset.color;
    renderBlockColors();
  });

  function setAddBookingMode(mode) {
    addBookingMode = mode === 'block' ? 'block' : 'booking';
    const isBlock = addBookingMode === 'block';
    els.addBookingBlock?.querySelectorAll('.booking-only')
      .forEach((el) => { el.hidden = isBlock; });
    els.addBookingBlock?.querySelectorAll('.block-only')
      .forEach((el) => { el.hidden = !isBlock; });
    // display:none не исключает rangeUnderflow/required из проверки формы.
    syncBookingTabControls();
    // required на скрытом поле блокирует submit с непонятной ошибкой браузера.
    const phone = document.getElementById('bPhone');
    if (phone) phone.required = !isBlock;

    const title = document.getElementById('addBookingTitle');
    if (title) title.textContent = isBlock ? 'Занять время' : 'Новая запись';
    const submit = document.getElementById('addBookingSubmit');
    if (submit) submit.textContent = isBlock ? 'Занять' : 'Создать';
    document.querySelectorAll('#addBookingTabs .tab-btn').forEach((b) => {
      b.classList.toggle('tab-btn--active', b.dataset.mode === addBookingMode);
    });
    if (isBlock) { closeClientSuggest(); renderBlockColors(); }
    const topup = document.getElementById('bFootTopup');
    const role = (decodeJwt(store.access) || {}).role;
    if (topup) topup.hidden = isBlock || !_bookingSelectedClient?.client_id || !['owner', 'admin'].includes(role);
    void loadBookingSlots();
  }

  document.getElementById('addBookingTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    setAddBookingMode(btn.dataset.mode);
  });

  // Блокировка формы для завершённых и отменённых записей: поля видны, но
  // недоступны, а сверху — объяснение, почему менять нельзя.
  function applyBookingReadOnly(readOnly, b) {
    const form = document.getElementById('addBookingForm');
    if (!form) return;
    form.querySelectorAll('input, select, textarea, button').forEach((el) => {
      if (el.closest('.modal-foot')) return;
      el.disabled = readOnly;
    });
    // Кнопки действий, которые для закрытой записи не имеют смысла.
    ['bFootComplete', 'bFootConfirm', 'bFootNoShow', 'bFootCancelBooking'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && readOnly) el.hidden = true;
    });

    let note = document.getElementById('bReadOnlyNote');
    if (readOnly) {
      if (!note) {
        note = document.createElement('div');
        note.id = 'bReadOnlyNote';
        note.className = 'bk-readonly-note';
        form.prepend(note);
      }
      note.textContent = b.status === 'no_show'
        ? 'Клиент не пришёл — запись закрыта.'
        : 'Запись отменена — изменить нельзя.';
      note.className = 'bk-readonly-note';
      note.hidden = false;
    } else if (note) {
      note.hidden = true;
    }

    // Оплаченную править можно, но предупреждаем: суммы уже в отчётах.
    let warn = document.getElementById('bPaidWarnNote');
    if (b.status === 'completed') {
      if (!warn) {
        warn = document.createElement('div');
        warn.id = 'bPaidWarnNote';
        warn.className = 'bk-readonly-note is-warn';
        form.prepend(warn);
      }
      warn.textContent = 'Запись оплачена. Снижение суммы требует подтверждения возврата на баланс клиента. '
        + 'Если корректировка недоступна, отмените продажу с возвратом и создайте новую запись.';
      warn.hidden = false;
    } else if (warn) {
      warn.hidden = true;
    }
  }

  // Итог к оплате / оплачено / долг — как в DIKIDI.
  //
  // Считаем от ТЕКУЩИХ строк калькулятора, а не от сохранённой записи: при
  // правке цены плашка оставалась со старой суммой, и «Итого к оплате»
  // расходилось с итогом таблицы прямо на глазах у администратора.
  // Сохранённая запись нужна только для факта оплаты: сколько реально
  // проведено через кассу, правка строк не меняет.
  function renderPayBar(b) {
    const host = document.getElementById('bPayBar');
    if (!host) return;
    // svcRows заполнены, когда модалка уже отрисовала калькулятор; при самом
    // первом вызове берём суммы из записи.
    const due = svcRows.length
      ? Math.round(bookingSubtotal())
      : Math.max(0, Number(b?.total_price || 0) - Number(b?.discount_amount || 0));
    // Проведённая оплата — сумма реальных платежей (bookings.booking_payments),
    // а не цена записи. Раньше здесь был total_price, но его переписывает
    // автосохранение при правке цены: поменяв 50 000 на 100 000 и вернув
    // обратно, администратор видел «Оплачено: 100 000» — денег, которых в
    // кассе нет. Платежи же правкой цены не меняются.
    //
    // Не восстанавливаем оплату из изменяемой цены: после возврата paid_total законно равен нулю.
    const paid = Math.max(0, Number(b?.paid_total ?? 0));
    const debt = Math.max(0, due - paid);
    const over = Math.max(0, paid - due);
    host.innerHTML = `
      <span>Итого к оплате: <b>${formatPrice(due)}</b></span>
      <span class="bk-pay-sep">/</span>
      <span>Оплачено: <span class="bk-pay-paid">${formatPrice(paid)}</span></span>
      <span class="bk-pay-sep">/</span>
      <span>Долг: <span class="bk-pay-debt">${formatPrice(debt)}</span></span>
      ${over > 0 ? `<span class="bk-pay-sep">/</span>
      <span>Переплата: <span class="bk-pay-debt">${formatPrice(over)}</span></span>` : ''}
    `;
  }

  // Выбранный клиент показывается карточкой: имя, телефон и переход в его
  // историю — искать клиента в общем списке ради этого неудобно.
  let _bookingSelectedClient = null;
  let _bookingClientRenderRequest = 0;
  function clearBookingClientSelection(preserveInput = null) {
    closeBkTopup();
    ++_bookingClientRenderRequest;
    const host = document.getElementById('bClientSelected');
    const hadSelection = !!(_bookingSelectedClient || _clientSelectedLabel || (host && !host.hidden));
    _bookingSelectedClient = null;
    _clientSelectedLabel = '';
    if (host) { host.hidden = true; host.innerHTML = ''; }
    const topup = document.getElementById('bFootTopup');
    if (topup) topup.hidden = true;
    toggleClientManualFields(true);
    // Удаляем автоподстановку только при снятии выбора, а не каждый новый
    // символ поиска: иначе теряется уже введённый вручную новый клиент.
    if (hadSelection) {
      ['bPhone', 'bLastName', 'bFirstName', 'bMiddleName'].forEach((id) => {
        const input = document.getElementById(id);
        if (input && input !== preserveInput) input.value = '';
      });
    }
  }
  async function renderSelectedClient(b) {
    closeBkTopup();
    const request = ++_bookingClientRenderRequest;
    _bookingSelectedClient = b.client_id ? { ...b } : null;
    const role = (decodeJwt(store.access) || {}).role;
    const topup = document.getElementById('bFootTopup');
    if (topup) topup.hidden = !(b.client_id && ['owner', 'admin'].includes(role) && addBookingMode !== 'block');
    const host = document.getElementById('bClientSelected');
    if (!host) return;
    if (!b.client_name && !b.client_phone) { host.hidden = true; toggleClientManualFields(true); return; }
    host.innerHTML = `
      <span class="bk-cs-name">${escapeHtml(b.client_name || 'Без имени')}</span>
      <span class="bk-client-phone">${escapeHtml(b.client_phone || '')}</span>
      <span class="bk-cs-balance" id="bClientBalance"></span>
      ${b.client_id ? `<button type="button" class="bk-link" data-client-id="${b.client_id}">История записей</button>` : ''}
    `;
    host.hidden = false;
    toggleClientManualFields(false);

    // Баланс лицевого счёта прямо здесь: без него легко пополнить счёт
    // однофамильцу и не заметить — в клинике фамилии часто похожи.
    if (!b.client_id) return;
    const r = await apiCall('GET', `/api/clients/${b.client_id}`, null);
    const balEl = document.getElementById('bClientBalance');
    // Даже повторный выбор того же id — другая карточка: старый баланс
    // не должен перезаписать свежий после очистки или переоткрытия формы.
    if (request !== _bookingClientRenderRequest || !isAddBookingOpen()
      || !balEl || !r.ok || !r.data || _bookingSelectedClient?.client_id !== b.client_id) return;
    const bal = Number(r.data.balance || 0);
    balEl.textContent = `На счету: ${formatPrice(bal)}`;
    balEl.classList.toggle('is-positive', bal > 0);
  }

  // Имя клиента в записи хранится одной строкой, в форме — тремя полями.
  function setBookingClientName(fullName) {
    const fio = (fullName || '').trim().split(/\s+/).filter(Boolean);
    const setV = (id, v) => { const e = document.getElementById(id); if (e) e.value = v || ''; };
    setV('bLastName', fio[0]);
    setV('bFirstName', fio[1]);
    setV('bMiddleName', fio.slice(2).join(' '));
  }
  function getBookingClientName() {
    return ['bLastName', 'bFirstName', 'bMiddleName']
      .map((id) => document.getElementById(id)?.value.trim())
      .filter(Boolean).join(' ');
  }

  // Поля ручного ввода телефона/имени видны только пока клиент не выбран из
  // базы: для выбранного данные показывает карточка, а дублирующие поля
  // провоцировали править их вразнобой.
  function toggleClientManualFields(show) {
    ['bPhoneWrap', 'bNameWrap'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = !show;
    });
  }

  document.getElementById('bClientSelected')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.bk-link');
    if (!btn) return;
    closeAddBookingModal();
    setView('clients');
    setTimeout(async () => {
      await openClientModal(btn.dataset.clientId);
      // Открываем сразу историю: ссылка называется «История записей», а
      // карточка по умолчанию показывает вкладку с данными.
      document.getElementById('clientTabHistory')?.click();
    }, 60);
  });

  // Действия над записью прямо из формы правки — не нужно закрывать её и
  // искать запись в календаре заново.
  document.getElementById('bFootHistory')?.addEventListener('click', async () => {
    if (!editingBookingId) return;
    let body = document.getElementById('bInlineHistory');
    if (!body) {
      body = document.createElement('div');
      body.id = 'bInlineHistory';
      body.className = 'bk-section';
      els.addBookingForm.appendChild(body);
    }
    body.hidden = !body.hidden && body.innerHTML !== '';
    if (!body.hidden) { await renderBookingHistory(editingBookingId, body); body.scrollIntoView({ block: 'nearest' }); }
  });

  document.getElementById('bFootConfirm')?.addEventListener('click', async () => {
    const id = editingBookingId;
    if (!id) return;
    const { ok, data, status } = await apiCall('PATCH', `/api/bookings/${id}`, { status: 'confirmed' });
    if (!ok) { toast(`Ошибка: ${data?.error || status}`); return; }
    toast('Запись подтверждена');
    resetBookingForm();
    closeAddBookingModal();
    await loadBookings();
  });

  document.getElementById('bFootNoShow')?.addEventListener('click', async () => {
    const id = editingBookingId;
    if (!id) return;
    if (!await confirmInline(document.getElementById('bFootNoShow'), 'Отметить, что клиент не пришёл?')) return;
    const { ok, data, status } = await apiCall('POST', `/api/bookings/${id}/cancel`, { no_show: true });
    if (!ok) { toast(`Ошибка: ${data?.error || status}`); return; }
    toast('Отмечено: клиент не пришёл');
    resetBookingForm();
    closeAddBookingModal();
    await loadBookings();
  });

  // Клик по денежной кнопке снимает фокус с поля цены — автосохранение уже
  // запущено, дожидаемся его: иначе продажа и пополнение открылись бы с
  // суммой, которую только что заменили.
  document.getElementById('bFootComplete')?.addEventListener('click', async () => {
    if (!requireBookingPaymentPermission()) return;
    const id = editingBookingId;
    const request = _bookingClientRenderRequest;
    const saved = cachedBookings.find((item) => item.id === id);
    if (!saved || !['pending', 'confirmed'].includes(saved.status)) return;
    if (!await autoSaveBookingMoney() || editingBookingId !== id
      || request !== _bookingClientRenderRequest || !isAddBookingOpen()) return;
    if (!requireBookingPaymentPermission()) return;
    const b = cachedBookings.find((x) => x.id === id);
    if (!b) return;
    resetBookingForm();
    closeAddBookingModal();
    openSaleFor(b);
  });

  document.getElementById('bFootTopup')?.addEventListener('click', async () => {
    const id = editingBookingId;
    const request = ++_bkTopupRequest;
    const clientRequest = _bookingClientRenderRequest;
    const clientId = _bookingSelectedClient?.client_id;
    const saved = cachedBookings.find((item) => item.id === id);
    // Закрытая запись заблокирована целиком: FormData пуста, а PATCH запрещён.
    // Пополняем счёт клиента, не пытаясь сохранить отменённый визит.
    const readOnly = saved?.status === 'canceled' || saved?.status === 'no_show';
    if (id && !readOnly && (!await autoSaveBookingMoney() || editingBookingId !== id)) return;
    if (request !== _bkTopupRequest || clientRequest !== _bookingClientRenderRequest
      || !isAddBookingOpen() || _bookingSelectedClient?.client_id !== clientId) return;
    const b = _bookingSelectedClient;
    if (!b) return;
    void openTopupFor({ ...b, total_price: bookingSubtotal(), discount_amount: 0 });
  });

  document.getElementById('bFootRepeat')?.addEventListener('click', () => {
    const b = cachedBookings.find((x) => x.id === editingBookingId);
    if (b) repeatBooking(b);
  });

  // Подтверждение возврата без браузерного confirm(): во встроенном браузере
  // модальные диалоги заблокированы и кнопка выглядит «мёртвой». Рисуем
  // панель прямо под кнопкой отмены и ждём явного выбора.
  function confirmInline(anchorEl, text, okLabel = 'Подтвердить') {
    return new Promise((resolve) => {
      if (!anchorEl) { resolve(false); return; }
      anchorEl.parentElement?.querySelectorAll('.inline-confirm').forEach((n) => n.remove());
      const box = document.createElement('div');
      box.className = 'inline-confirm';
      box.innerHTML = `
        <div class="inline-confirm-text"></div>
        <div class="inline-confirm-actions">
          <button type="button" class="btn-danger-outline btn-sm ic-ok"></button>
          <button type="button" class="btn-ghost btn-sm ic-no">Нет</button>
        </div>`;
      box.querySelector('.inline-confirm-text').textContent = text;
      box.querySelector('.ic-ok').textContent = okLabel;
      anchorEl.insertAdjacentElement('afterend', box);
      const done = (v) => { box.remove(); resolve(v); };
      box.querySelector('.ic-ok').addEventListener('click', () => done(true));
      box.querySelector('.ic-no').addEventListener('click', () => done(false));
    });
  }

  // Единая отмена записи. Оплаченную сервер не отменит без refund=true —
  // на его отказ показываем, что именно произойдёт с деньгами, и спрашиваем
  // ещё раз. Так случайный клик не уводит выручку, а осознанный проходит
  // за два шага без похода в кассу руками.
  async function cancelBookingFlow(id, anchorEl, opts = {}) {
    const body = { ...opts };
    let r = await apiCall('POST', `/api/bookings/${id}/cancel`, body);
    if (!r.ok && r.data?.code === 'PAID_NEEDS_REFUND') {
      const agree = await confirmInline(anchorEl,
        'Запись оплачена. Отмена продажи вернёт деньги на баланс клиента, снимет начисления зарплаты и вернёт бонусы. Продолжить?',
        'Отменить с возвратом');
      if (!agree) return { ok: false, canceled: true };
      r = await apiCall('POST', `/api/bookings/${id}/cancel`, { ...body, refund_to_balance: true });
    }
    if (!r.ok) { toast(`Ошибка: ${r.data?.message || r.data?.error || r.status}`); return r; }
    toast(r.data?.refunded ? 'Запись отменена, возврат проведён' : 'Запись отменена');
    return r;
  }

  document.getElementById('bFootCancelBooking')?.addEventListener('click', async (e) => {
    const id = editingBookingId;
    if (!id) return;
    const r = await cancelBookingFlow(id, e.currentTarget);
    if (!r.ok) return;
    resetBookingForm();
    closeAddBookingModal();
    await loadBookings();
  });

  async function releaseTimeBlock(tb) {
    const label = `${formatJournalTimeRange(tb.starts_at, tb.ends_at)}${tb.reason ? ' · ' + tb.reason : ''}`;
    const anchor = document.querySelector(`[data-block-id="${tb.id}"]`);
    if (!await confirmInline(anchor, `Освободить время ${label}?`)) return;
    const { ok, data, status } = await apiCall('DELETE', `/api/bookings/blocks/${tb.id}`, null);
    if (!ok) { toast(`Не удалось освободить: ${data?.error || status}`); return; }
    toast('Время освобождено');
    await loadBookings();
  }

  // Открыть форму новой записи с подставленными мастером, датой и временем
  // (клик по пустой ячейке в журнале).
  function openNewBookingAt(masterId, dateStr, timeStr) {
    resetBookingForm();
    openAddBookingModal();
    if (svcRows.length === 0) addServiceRow();
    if (els.bMaster) els.bMaster.value = masterId;
    if (els.bDate) els.bDate.value = dateStr;
    if (els.bTime) {
      els.bTime.value = '';
      els.bTime.dataset.preferred = timeStr;
    }
    void loadBookingSlots();
    // На телефоне обычный focus уводил верх формы с нажатым временем за экран.
    if (els.addBookingForm) els.addBookingForm.scrollTop = 0;
    els.bClientSearch?.focus({ preventScroll: true });
    void refreshBookingCity();
  }

  async function refreshBookingCity() {
    const cityReq = ++_bookingCityReq;
    const city = document.getElementById('bCity');
    const masterId = els.bMaster.value, date = els.bDate.value;
    document.getElementById('bCityWarning')?.remove();
    if (editingBookingId) return;
    if (!bookingCityExplicit) city.value = '';
    if (!masterId || !date) return;
    const result = await apiCall('GET', `/api/salons/schedule/${encodeURIComponent(masterId)}?from=${date}&to=${date}`);
    if (cityReq !== _bookingCityReq || !isAddBookingOpen() || editingBookingId
      || els.bMaster.value !== masterId || els.bDate.value !== date) return;
    if (!result.ok || !Array.isArray(result.data?.items)) return;
    const shifts = result.data.items.filter(item => item.work_date === date);
    const shift = shifts.length === 1 ? shifts[0] : null;
    if (shift && !shift.is_day_off && !shift.city) {
      const warning = document.createElement('p');
      warning.id = 'bCityWarning';
      warning.className = 'bk-slots-hint booking-only';
      warning.hidden = addBookingMode === 'block';
      warning.textContent = 'В смене не указан город. Укажите его в графике или обратитесь к администратору.';
      if (canViewBookingSchedule()) appendScheduleLink(warning);
      city.after(warning);
      return;
    }
    // Фильтр журнала и ручной выбор (включая очистку во время GET) важнее подсказки.
    if (bookingCityExplicit) return;
    const profile = cachedMasters.find(m => m.id === masterId)?.work_cities;
    const suggested = shift && !shift.is_day_off ? shift.city
      : !shifts.length && Array.isArray(profile) && profile.length === 1 ? profile[0] : null;
    if (['Москва', 'Каспийск'].includes(suggested)) {
      city.value = suggested;
      void loadBookingSlots();
    }
  }

  function repeatBooking(b) {
    closeBookingModal();
    openAddBookingModal();
    setTimeout(() => {
      if (els.bMaster) els.bMaster.value = b.master_id;
      const timeStr = journalWall(b.starts_at).time;
      if (els.bDate) els.bDate.value = addJournalDays(journalToday(), 1);
      if (els.bTime) els.bTime.dataset.preferred = timeStr;
      void loadBookingSlots();
      const bPhoneEl = document.getElementById('bPhone');
      if (bPhoneEl) bPhoneEl.value = b.client_phone || '';
      setBookingClientName(b.client_name);
      _clientSelectedLabel = clientLabel(b);
      if (els.bClientSearch) els.bClientSearch.value = _clientSelectedLabel;
      const bNotesEl = document.getElementById('bNotes');
      if (bNotesEl) bNotesEl.value = b.notes || '';
      const serviceIds = new Set((b.services || []).map((s) => s.service_id));
      svcRows = bookingServiceRows(b);
      renderServiceRows();
    }, 30);
  }

  function populateBookingForm() {
    if (!cachedMasters.length || !cachedServices.length) {
      void Promise.all([loadMasters(), loadServices()]).then(populateBookingForm);
    }
    // Тот же фильтр, что и у колонок журнала: записать на сотрудника, которого
    // в журнале нет, значит потерять запись из виду.
    const previousMaster = els.bMaster.value;
    els.bMaster.innerHTML = cachedMasters
      .filter(isJournalMaster)
      .map((m) => `<option value="${m.id}">${escapeHtml(m.display_name)}</option>`).join('');
    // Поздняя загрузка списка не должна менять уже выбранного мастера и его город.
    if (isAddBookingOpen() && !editingBookingId) {
      if (previousMaster && Array.from(els.bMaster.options).some(option => option.value === previousMaster)) {
        els.bMaster.value = previousMaster;
      }
      if (previousMaster !== els.bMaster.value) void refreshBookingCity();
    }
    // Менеджеры: сотрудники с provides_services=false (не техничка) ИЛИ с должностью менеджер/администратор
    const managerPositions = ['менеджер', 'администратор'];
    const managers = cachedMasters.filter((m) => {
      if (!m.is_active) return false;
      const pos = (m.position || '').toLowerCase();
      if (pos === 'техничка') return false;
      if (m.provides_services === false) return true;
      return managerPositions.some((p) => pos.includes(p));
    });
    cachedBookingManagers = managers;
    if (els.bManager) {
      els.bManager.innerHTML = '<option value="">— без менеджера —</option>' +
        managers.map((m) => `<option value="${m.id}">${escapeHtml(m.display_name)}${m.position ? ' · ' + m.position : ''}</option>`).join('');
    }
    renderServiceRows();
  }

  // Тот же список менеджеров нужен и в строке услуги — держим его рядом,
  // чтобы селект позиции не пересобирал фильтры по должностям заново.
  let cachedBookingManagers = [];
  function svcManagerOptions(selected) {
    return '<option value="">как у записи</option>' + cachedBookingManagers
      .map((m) => `<option value="${m.id}"${m.id === selected ? ' selected' : ''}>${escapeHtml(m.display_name)}</option>`)
      .join('');
  }

  // ===== Услуги записи: строка на позицию =====
  // Раньше был список чекбоксов: 50+ услуг занимали пол-экрана, а цену и
  // скидку приходилось искать в отдельном блоке. Теперь строка на услугу —
  // выбор, длительность, цена, скидка и итог рядом, как в кассовом чеке.
  // rows: [{ service_id, price, discountPct, duration }]
  let svcRows = [];

  // Услуги для выбора в записи. Фильтруем по выбранному мастеру: в карточке
  // сотрудника отмечено, какие процедуры он делает (salons.master_services),
  // и показывать весь прайс врачу, который ведёт три процедуры из полутора
  // сотен, — прямой путь записать клиента не на то. Если у мастера не отмечено
  // ничего, ограничивать нечем: показываем весь активный прайс, иначе
  // ненастроенный сотрудник остался бы вообще без услуг.
  const activeServices = () => {
    const all = cachedServices.filter((s) => s.is_active);
    const masterId = els.bMaster?.value || '';
    if (!masterId) return all;
    const master = cachedMasters.find((m) => m.id === masterId);
    const allowed = new Set(master?.service_ids || []);
    if (allowed.size === 0) return all;
    return all.filter((s) => allowed.has(s.id));
  };

  function serviceById(id) {
    return cachedServices.find((s) => s.id === id) || null;
  }

  function rowTotal(row) {
    const price = Number(row.price) || 0;
    const disc = Math.min(100, Math.max(0, Number(row.discountPct) || 0));
    return Math.max(0, Math.round((price - price * disc / 100) * 100) / 100);
  }

  const bookingSubtotal = () => svcRows.reduce((acc, r) => acc + rowTotal(r), 0);
  const bookingDiscountSum = () =>
    svcRows.reduce((acc, r) => acc + Math.max(0, (Number(r.price) || 0) - rowTotal(r)), 0);

  function addServiceRow(serviceId) {
    // Без аргумента строка создаётся ПУСТОЙ: менеджер выбирает услугу сам,
    // автоподстановка первой из прайса приводила к продажам не той услуги.
    const svc = serviceId ? serviceById(serviceId) : null;
    svcRows.push({
      service_id: svc ? svc.id : null,
      price: svc ? Number(svc.price) : 0,
      discountPct: 0,
      duration: svc ? svc.duration_minutes : 0,
      // Пусто — комиссию получит менеджер записи. Заполняют, когда процедуры
      // в одной записи привели разные люди.
      manager_id: '',
    });
    renderServiceRows();
  }

  function renderServiceRows() {
    const grid = document.getElementById('bSvcGrid');
    if (!grid) return;
    // Шапка (первые 7 элементов) остаётся, строки перерисовываем.
    grid.querySelectorAll('.bk-svc-cell').forEach((el) => el.remove());

    const options = activeServices();
    svcRows.forEach((row, idx) => {
      const svc = serviceById(row.service_id);
      const base = svc ? Number(svc.price) : 0;
      const cells = document.createElement('template');
      cells.innerHTML = `
        <div class="bk-svc-cell bk-combo" data-idx="${idx}">
          <button type="button" class="bk-combo-trigger" data-idx="${idx}">
            <span class="bk-combo-value${svc ? '' : ' is-empty'}">${escapeHtml(svc ? svc.name : 'Выберите услугу')}</span>
            <svg class="bk-combo-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9l6 6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <div class="bk-combo-panel" hidden>
            <input type="text" class="bk-combo-search" placeholder="Поиск услуги" autocomplete="off" spellcheck="false" />
            <div class="bk-combo-list"></div>
          </div>
          <div class="bk-svc-mgr">
            <span class="bk-svc-mgr-label">Оформил</span>
            <select class="bk-svc-manager" data-idx="${idx}" aria-label="Менеджер, оформивший услугу">
              ${svcManagerOptions(row.manager_id || '')}
            </select>
          </div>
        </div>
        <div class="bk-svc-cell" data-mobile-label="Длительность, мин"><input class="bk-svc-duration" data-duration-picker data-idx="${idx}" type="number" min="5" max="1440" step="5" value="${row.duration}" aria-label="Длительность, мин" /></div>
        <div class="bk-svc-cell bk-price-wrap" data-mobile-label="Цена, ₽">
          ${row.price !== base ? '<span class="bk-price-badge">изм</span>' : ''}
          <input class="bk-svc-price" data-idx="${idx}" type="number" min="0" step="1" value="${row.price}" aria-label="Цена" />
        </div>
        <div class="bk-svc-cell" data-mobile-label="Скидка, %"><input class="bk-svc-disc-pct" data-idx="${idx}" type="number" min="0" max="100" step="any" value="${row.discountPct}" aria-label="Скидка %" /></div>
        <div class="bk-svc-cell" data-mobile-label="Скидка, ₽"><input class="bk-svc-disc-sum" data-idx="${idx}" type="number" min="0" step="1" value="${Math.round((Number(row.price) || 0) - rowTotal(row))}" aria-label="Скидка сумма" /></div>
        <div class="bk-svc-cell"><output class="bk-svc-total-cell">${formatPrice(rowTotal(row))}</output></div>
        <div class="bk-svc-cell">
          <button type="button" class="bk-svc-del" data-idx="${idx}" aria-label="Убрать услугу">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M5 12h14" stroke-linecap="round"/></svg>
          </button>
        </div>
      `;
      grid.appendChild(cells.content);
    });

    // Итоговая строка по колонкам — как в чеке: суммарная длительность,
    // сумма цен, общий процент скидки, сумма скидок и итог.
    if (svcRows.length) {
      const sumPrice = svcRows.reduce((a, r) => a + (Number(r.price) || 0), 0);
      const sumTotal = bookingSubtotal();
      const sumDisc = Math.round(sumPrice - sumTotal);
      const sumMin = svcRows.reduce((a, r) => a + (Number(r.duration) || 0), 0);
      const pct = sumPrice ? Math.round((sumDisc / sumPrice) * 1000) / 10 : 0;
      const hours = Math.floor(sumMin / 60);
      const durLabel = bookingDuration(sumMin);
      const foot = document.createElement('template');
      foot.innerHTML = `
        <span class="bk-svc-cell bk-svc-sum bk-sum-spacer"></span>
        <span class="bk-svc-cell bk-svc-sum num bk-sum-dur">${durLabel}</span>
        <span class="bk-svc-cell bk-svc-sum num bk-sum-price">${formatPrice(sumPrice)}</span>
        <span class="bk-svc-cell bk-svc-sum num bk-sum-pct">${pct} %</span>
        <span class="bk-svc-cell bk-svc-sum num bk-sum-disc">${formatPrice(sumDisc)}</span>
        <span class="bk-svc-cell bk-svc-sum num bk-sum-total"><b>${formatPrice(sumTotal)}</b></span>
        <span class="bk-svc-cell">
          <button type="button" class="bk-svc-add" id="bSvcAddInline" aria-label="Добавить услугу">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M12 5v14M5 12h14" stroke-linecap="round"/></svg>
          </button>
        </span>
      `;
      grid.appendChild(foot.content);
    }

    enhanceDurationInputs(grid);
    syncBookingTabControls();
    const totalEl = document.getElementById('bTotal');
    if (totalEl) totalEl.textContent = formatPrice(bookingSubtotal());
    // Плашка «Итого к оплате / Оплачено / Долг» читает те же svcRows —
    // без этого вызова она застывала на сумме, с которой запись открыли.
    renderPayBar(cachedBookings.find((x) => x.id === editingBookingId) || null);
    // Кнопка «+» живёт в строке итогов; пока услуг нет, строки нет —
    // показываем запасную кнопку с подсказкой.
    const emptyFoot = document.getElementById('bSvcFootEmpty');
    if (emptyFoot) emptyFoot.hidden = svcRows.length > 0;
    checkBookingOverlap();
    // Длительность услуг задаёт шаг и границы окон — состав изменился, пересчитываем.
    void loadBookingSlots();
  }

  // Предупреждаем о наложении сразу, а не после нажатия «Создать»: время
  // окончания зависит от длительности услуг, и на глаз конфликт не виден.
  function checkBookingOverlap() {
    const warn = document.getElementById('bTimeWarn');
    if (!warn) return;
    const startLocal = bookingStartLocal();
    const masterId = els.bMaster?.value;
    const minutes = svcRows.reduce((acc, r) => acc + (Number(r.duration) || 0), 0);
    if (!startLocal || !masterId || !minutes) { warn.hidden = true; return; }

    const start = Date.parse(bookingStartTimestamp(startLocal));
    if (!Number.isFinite(start)) { warn.hidden = true; return; }
    const end = start + minutes * 60_000;
    const conflict = cachedBookings.find((b) => {
      if (b.master_id !== masterId) return false;
      if (b.status === 'canceled' || b.status === 'no_show') return false;
      if (editingBookingId && b.id === editingBookingId) return false;
      return start < new Date(b.ends_at).getTime() && end > new Date(b.starts_at).getTime();
    });
    const block = cachedTimeBlocks.find((tb) => {
      if (tb.master_id !== masterId) return false;
      return start < new Date(tb.ends_at).getTime() && end > new Date(tb.starts_at).getTime();
    });

    if (conflict) {
      warn.textContent = `Пересекается с записью ${formatJournalTimeRange(conflict.starts_at, conflict.ends_at)}`
        + (conflict.client_name ? ` · ${conflict.client_name}` : '');
      warn.hidden = false;
    } else if (block) {
      warn.textContent = `Время занято мастером: ${formatJournalTimeRange(block.starts_at, block.ends_at)}`;
      warn.hidden = false;
    } else if (startLocal.slice(0, 10) < journalToday()) {
      // Записи уходили в прошлый месяц незамеченными: журнал листают
      // календарём, и, промахнувшись месяцем, администратор весь день заводил
      // клиентов на август, а в карточках потом «нет сентябрьских записей».
      // Заводить задним числом иногда нужно, поэтому предупреждаем, а не
      // запрещаем — но так, чтобы дату было видно целиком.
      const d = new Date(startLocal.slice(0, 10) + 'T00:00:00');
      warn.textContent = `Дата в прошлом: ${d.getDate()} ${MONTHS_RU_GENITIVE[d.getMonth()]} ${d.getFullYear()}`
        + ` — проверьте, тот ли месяц выбран`;
      warn.hidden = false;
      warn.classList.add('is-conflict');
      return;
    } else {
      const endD = new Date(end);
      const pad2 = (n) => String(n).padStart(2, '0');
      warn.textContent = `Запись займёт ${bookingDuration(minutes)} · до ${pad2(endD.getHours())}:${pad2(endD.getMinutes())}`;
      warn.hidden = false;
      warn.classList.remove('is-conflict');
      return;
    }
    warn.classList.add('is-conflict');
  }

  // Время выбирается только из подтверждённых сервером свободных окон.
  let _slotsReq = 0;
  let _bookingCityReq = 0;
  let bookingCityExplicit = false;
  function bkSlotsBox() { return document.getElementById('bSlots'); }
  function bkSlotsMessage(html) {
    const box = bkSlotsBox();
    if (box) {
      const hint = document.createElement('span');
      hint.className = 'bk-slots-hint';
      hint.textContent = html;
      box.replaceChildren(hint);
      updateBookingAvailability(html);
    }
  }

  function canSetBookingShift() {
    const claims = decodeJwt(store.access) || {};
    return claims.role === 'owner' || (claims.role === 'admin' && hasPerm(claims.permissions, 'schedule.edit'));
  }

  function canViewBookingSchedule() {
    const claims = decodeJwt(store.access) || {};
    return claims.role === 'owner' || hasPerm(claims.permissions, 'schedule.view');
  }

  function appendScheduleLink(container) {
    const link = document.createElement('a');
    link.href = '#schedule';
    link.textContent = 'Открыть график';
    link.addEventListener('click', () => closeAddBookingModal());
    container?.append(' ', link);
  }

  async function showBookingScheduleSetup({ masterId, date, reqId, session }) {
    const current = () => session === store.session && session === bookingFormSession
      && reqId === _slotsReq && isAddBookingOpen() && els.bMaster.value === masterId && els.bDate.value === date;
    if (!current()) return;
    const addScheduleRetry = () => {
      const retry = document.createElement('button');
      retry.id = 'bScheduleRecheck';
      retry.type = 'button';
      retry.className = 'btn-secondary btn-sm';
      retry.textContent = 'Проверить график ещё раз';
      retry.addEventListener('click', () => {
        if (!current() || retry.disabled) return;
        retry.disabled = true;
        void refreshBookingCity();
        void loadBookingSlots();
      });
      bkSlotsBox()?.append(' ', retry);
    };
    const linkToSchedule = () => appendScheduleLink(bkSlotsBox());
    if (!canSetBookingShift()) {
      bkSlotsMessage('Нет рабочей смены для выбранного города и даты. Обратитесь к администратору, чтобы проверить график.');
      addScheduleRetry();
      if (canViewBookingSchedule()) linkToSchedule();
      return;
    }
    bkSlotsMessage('Проверяем смену на выбранную дату…');
    // Без фильтра города: существующую смену в другом филиале нельзя затереть.
    const url = `/api/salons/schedule/${encodeURIComponent(masterId)}?from=${date}&to=${date}`;
    const result = await apiCall('GET', url, undefined, session);
    if (!current()) return;
    if (!result.ok || !Array.isArray(result.data?.items)) {
      bkSlotsMessage('Не удалось проверить график. Создание смены недоступно — повторите выбор даты или обратитесь к администратору.');
      addScheduleRetry();
      linkToSchedule();
      return;
    }
    const dailyRows = result.data.items.filter(item => item.work_date === date);
    const shift = dailyRows[0];
    const bookingCity = document.getElementById('bCity').value;
    const replaceDayOff = !editingBookingId && dailyRows.length === 1 && shift.is_day_off === true
      && (!shift.city || (hasKnownCity(shift) && (!bookingCity || bookingCity === shift.city)));
    if (dailyRows.length > 1 || (shift && !replaceDayOff)) {
      bkSlotsMessage(dailyRows.length > 1 ? 'Найдено несколько строк графика. Проверьте график перед изменением.'
        : shift.is_day_off ? `Сохранён выходной${shift.city ? `: ${shift.city}` : ''}. ${editingBookingId
          ? 'Измените выходной в графике сотрудников.' : 'Быстрая замена для другого города недоступна.'}`
        : `На эту дату уже задана смена${shift.city ? `: ${shift.city}` : ''}. Проверьте город записи и график — существующая смена не изменена.`);
      addScheduleRetry();
      linkToSchedule();
      return;
    }
    const panel = document.createElement('div');
    panel.className = 'bk-schedule-setup';
    const who = cachedMasters.find(item => item.id === masterId)?.display_name || 'Сотрудник';
    // Поля отдельного действия не участвуют в проверке/отправке основной записи.
    panel.innerHTML = `<strong>${replaceDayOff ? 'В графике отмечен выходной' : 'Задать смену на выбранную дату'}</strong>
      <p>${escapeHtml(who)} · ${escapeHtml(date)}. Изменится только этот день выбранного сотрудника. Выберите город и проверьте часы организации перед созданием смены.</p>
      <div class="bk-shift-fields">
        <label>Начало смены<input name="shift_start" form="" type="time" step="300" /></label>
        <label>Конец смены<input name="shift_end" form="" type="time" step="300" /></label>
        <label>Город смены<select name="shift_city" form=""><option value="">Выберите город</option><option>Москва</option><option>Каспийск</option></select></label>
      </div>
      <p class="bk-shift-hours" role="status">Выберите город — подставим часы организации на эту дату.</p>
      <p class="bk-shift-error" role="status" aria-live="polite"></p>
      <button type="button" class="btn-secondary">${replaceDayOff ? 'Заменить выходной сменой' : 'Создать смену'}</button>`;
    const cityInput = panel.querySelector('[name="shift_city"]');
    const startInput = panel.querySelector('[name="shift_start"]');
    const endInput = panel.querySelector('[name="shift_end"]');
    const hoursHint = panel.querySelector('.bk-shift-hours');
    // Оператор явно выбирает город, даже если у дня уже указан филиал. Смена
    // выходного не переносит его в другой город.
    if (replaceDayOff && shift.city) {
      [...cityInput.options].filter(option => option.value && option.value !== shift.city).forEach(option => option.remove());
    }
    cityInput.value = '';
    const button = panel.querySelector('button');
    const error = panel.querySelector('.bk-shift-error');
    let hoursRequest = 0;
    cityInput.addEventListener('change', async () => {
      if (!current()) return;
      const request = ++hoursRequest;
      const city = cityInput.value;
      startInput.value = endInput.value = '';
      error.textContent = '';
      button.disabled = startInput.disabled = endInput.disabled = !!city;
      hoursHint.textContent = city ? 'Получаем часы организации…' : 'Выберите город — подставим часы организации на эту дату.';
      if (!city) return;
      const response = await apiCall('GET', `/api/salons/schedule/organization-hours?date=${encodeURIComponent(date)}&city=${encodeURIComponent(city)}`, undefined, session);
      if (!current() || request !== hoursRequest) return;
      const hours = response.data;
      const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
      if (response.ok && hours?.date === date && hours.city === city && hours.status === 'open'
        && time(hours.start_time) && time(hours.end_time) && hours.start_time < hours.end_time) {
        startInput.value = hours.start_time;
        endInput.value = hours.end_time;
        hoursHint.textContent = `Часы организации на ${date}: ${hours.start_time}–${hours.end_time}. При необходимости измените вручную.`;
      } else {
        hoursHint.textContent = response.ok && hours?.status === 'closed'
          ? 'По графику организация закрыта. Для согласованного выхода укажите часы вручную.'
          : 'Часы организации не заданы или недоступны. Укажите согласованные часы вручную — интервал не подставлен.';
      }
      button.disabled = startInput.disabled = endInput.disabled = false;
    });
    button.addEventListener('click', async () => {
      if (!current() || !canSetBookingShift() || button.disabled) return;
      const start = panel.querySelector('[name="shift_start"]').value;
      const end = panel.querySelector('[name="shift_end"]').value;
      const city = cityInput.value;
      if (!start || !end || start >= end || !city || (replaceDayOff && shift.city && city !== shift.city)) {
        error.textContent = 'Укажите город и начало/конец смены в пределах одного дня; конец должен быть позже начала.';
        return;
      }
      button.disabled = cityInput.disabled = startInput.disabled = endInput.disabled = true;
      try {
        if (replaceDayOff && !await confirmInline(button,
          `${who} · ${date}: заменить сохранённый выходной рабочей сменой ${start}–${end}, ${city}? Запись клиента не будет создана.`,
          'Да, продолжить')) return;
        if (!current() || !canSetBookingShift()) return;
        error.textContent = 'Проверяем и сохраняем смену…';
        // Повторный GET нужен для раннего сообщения; атомарную защиту обеспечивает expected в PUT.
        const check = await apiCall('GET', url, undefined, session);
        if (!current()) return;
        const latest = Array.isArray(check.data?.items) ? check.data.items.filter(item => item.work_date === date) : null;
        const snapshot = item => item ? {
          is_day_off: item.is_day_off,
          start_time: item.start_time == null ? null : item.start_time.length === 5 ? `${item.start_time}:00` : item.start_time,
          end_time: item.end_time == null ? null : item.end_time.length === 5 ? `${item.end_time}:00` : item.end_time,
          city: item.city ?? null,
        } : null;
        const expected = snapshot(shift);
        if (!check.ok || !latest || latest.length > 1 || JSON.stringify(snapshot(latest[0])) !== JSON.stringify(expected)) {
          error.textContent = 'График изменился или недоступен. Повторите выбор даты и проверьте смену перед сохранением.';
          return;
        }
        const item = { work_date: date, start_time: start, end_time: end, city, is_day_off: false, expected };
        const saved = await apiCall('PUT', `/api/salons/schedule/${encodeURIComponent(masterId)}`, { items: [item] }, session);
        if (!current()) return;
        if (!saved.ok) {
          error.textContent = saved.data?.message || saved.data?.error || 'Смена не сохранена. Проверьте график и права доступа.';
          return;
        }
        const verified = await apiCall('GET', url, undefined, session);
        if (!current()) return;
        const sameDay = Array.isArray(verified.data?.items) ? verified.data.items.filter(entry => entry.work_date === date) : [];
        const actual = sameDay.length === 1 ? sameDay[0] : null;
        if (!verified.ok || !actual || actual.is_day_off !== false || actual.start_time?.slice(0, 5) !== start
          || actual.end_time?.slice(0, 5) !== end || actual.city !== city) {
          error.textContent = 'Не удалось подтвердить сохранение смены. Проверьте график перед записью.';
          return;
        }
        // Выбор города смены не является согласием изменить город существующей записи.
        if (!editingBookingId) {
          ++_bookingCityReq;
          bookingCityExplicit = true;
          document.getElementById('bCityWarning')?.remove();
          document.getElementById('bCity').value = city;
        }
        // Не сбрасываем форму: клиент и svcRows остаются, обновляются только свободные окна.
        await loadBookingSlots();
      } finally {
        button.disabled = cityInput.disabled = startInput.disabled = endInput.disabled = false;
      }
    });
    bkSlotsBox()?.replaceChildren(panel);
    updateBookingAvailability(replaceDayOff ? 'В графике отмечен выходной. Для записи нужна рабочая смена.'
      : 'Смена на эту дату не найдена в загруженном графике. Если её уже добавили, обновите проверку.');
    addScheduleRetry();
    linkToSchedule();
  }

  function updateBookingAvailability(reason = 'Выберите время из доступных стартов.') {
    const hasTimes = addBookingMode === 'block'
      ? [...(els.bTime?.options || [])].some(option => option.value)
      : !!els.bTime?.value;
    const submit = document.getElementById('addBookingSubmit');
    const hint = document.getElementById('bAvailabilityHint');
    if (submit) {
      submit.disabled = !hasTimes;
      if (!hasTimes) submit.setAttribute('aria-describedby', 'bAvailabilityHint');
      else submit.removeAttribute('aria-describedby');
    }
    if (hint) {
      hint.hidden = hasTimes;
      hint.textContent = `Создание недоступно: ${reason}`;
    }
  }

  async function loadBookingSlots() {
    if (!bkSlotsBox() || !els.bTime) return;
    const session = bookingFormSession;
    if (session === undefined || session !== store.session) return;
    const reqId = ++_slotsReq;
    bookingSlotInstants = new Map();
    const current = els.bTime.value || els.bTime.dataset.preferred || '';
    if (current) els.bTime.dataset.preferred = current;
    const setOptions = (times, label = 'Выберите время') => {
      els.bTime.innerHTML = `<option value="">${label}</option>` + times.map((time) => `<option value="${time}">${time}</option>`).join('');
      els.bTime.value = times.includes(current) ? current : '';
      const booking = cachedBookings.find((item) => item.id === editingBookingId);
      const original = booking && journalWall(booking.starts_at, journalClock || makeJournalClock('+03:00'));
      if (original && current === original.time && !times.includes(current)
        && els.bDate.value === original.date && els.bMaster.value === booking.master_id
        && document.getElementById('bCity').value === (booking.city || '')) {
        const option = new Option(`${current} · текущее, без переноса`, current, false, true);
        // Текущее время разрешено только при неизменённых дате, мастере и городе.
        els.bTime.add(option);
      }
      updateBookingAvailability();
      checkBookingOverlap();
    };
    if (addBookingMode === 'block') {
      setOptions(Array.from({ length: 288 }, (_, index) => `${String(Math.floor(index / 12)).padStart(2, '0')}:${String(index % 12 * 5).padStart(2, '0')}`));
      bkSlotsMessage('Занятое время · шаг 5 минут');
      return;
    }
    const masterId = els.bMaster?.value;
    const date = els.bDate?.value;
    const ids = svcRows.map((row) => row.service_id).filter(Boolean);
    const minutes = svcRows.reduce((sum, row) => sum + (Number(row.duration) || 0), 0);
    const city = document.getElementById('bCity').value;
    const missing = [];
    if (!masterId) missing.push('мастера');
    if (!date) missing.push('дату');
    if (!ids.length || svcRows.some(row => !row.service_id)) missing.push('услугу');
    else if (!minutes || svcRows.some(row => !(Number(row.duration) > 0))) missing.push('длительность услуг');
    if (!city && !editingBookingId) missing.push('город');
    // Намерение из журнала видно сразу, но пустое value не выдаёт его за свободный слот.
    setOptions([], current ? `${current} · не проверено` : 'Выберите время');
    if (missing.length) {
      bkSlotsMessage(`Выберите ${missing.join(', ')} — проверим свободные старты${current ? ` для ${current}` : ''}.`);
      return;
    }
    bkSlotsMessage('Считаем свободные окна…');
    // Это право только добавления: при переносе остаётся future-only политика.
    const allowBackdate = !editingBookingId && canBackdateBooking(decodeJwt(store.access) || {});
    const pastWithoutGrant = !editingBookingId && !allowBackdate && journalWallInstant(`${date}T${current || '23:59'}`) <= Date.now();
    const pastReason = `${current ? `${current}: ` : ''}время уже прошло. Нужно отдельное право «Добавлять записи задним числом». `;
    const slotsPath = allowBackdate ? 'staff-slots' : 'slots';
    let url = `/api/bookings/${slotsPath}?master_id=${encodeURIComponent(masterId)}`
      + `&date=${encodeURIComponent(date)}&service_ids=${encodeURIComponent(ids.join(','))}`;
    const companyId = (decodeJwt(store.access) || {}).company_id;
    if (companyId) url += `&company_id=${encodeURIComponent(companyId)}`;
    if (city) url += `&city=${encodeURIComponent(city)}`;
    const durations = Object.fromEntries(svcRows.filter((row) => row.service_id).map((row) => [row.service_id, Number(row.duration)]));
    url += `&duration_overrides=${encodeURIComponent(JSON.stringify(durations))}`;
    if (editingBookingId) url += `&exclude_booking_id=${encodeURIComponent(editingBookingId)}`;
    const { ok, data } = await apiCall('GET', url, undefined, session);
    if (reqId !== _slotsReq || session !== store.session) return;
    if (!ok) {
      bkSlotsMessage('Не удалось получить свободные окна. Нажатое время не проверено. Повторите проверку.');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.id = 'bSlotsRetry';
      retry.className = 'btn-secondary btn-sm';
      retry.textContent = 'Повторить проверку';
      retry.addEventListener('click', () => { void loadBookingSlots(); });
      bkSlotsBox()?.append(retry);
      return;
    }
    if (data?.meta?.schedule === 'day_off_or_missing') {
      await showBookingScheduleSetup({ masterId, date, reqId, session });
      return;
    }
    const clock = makeJournalClock(data?.meta?.timezone) || journalClock;
    let times;
    if (journalClock && clock) {
      for (const slot of data?.items || []) {
        const start = journalWall(slot.starts_at, clock);
        const key = `${start.date}T${start.time}`;
        // Если сервер предложил оба вхождения, оставляем позднее; если одно — берём именно его.
        if (start.date === date && start.minutes % 5 === 0
          && (!bookingSlotInstants.has(key) || Date.parse(slot.starts_at) > Date.parse(bookingSlotInstants.get(key)))) {
          bookingSlotInstants.set(key, slot.starts_at);
        }
      }
      times = [...bookingSlotInstants.keys()].map(key => key.slice(11)).sort();
    } else {
      times = bookingSlotTimes(data?.items || [], data?.meta?.timezone || 'Europe/Moscow');
    }
    const unavailable = current && !times.includes(current);
    setOptions(times, unavailable ? `${current} · недоступно` : 'Выберите время');
    const reason = pastWithoutGrant ? pastReason : unavailable
      ? `${current} недоступно на полную длительность услуг: время занято или вне выбранной смены. ` : '';
    bkSlotsMessage(reason + (times.length ? `Свободных стартов: ${times.length} · длительность ${bookingDuration(minutes)}. Выберите время в списке выше.`
      : 'Свободных окон на полную длительность услуг нет. Выберите другую дату или мастера.'));
    checkBookingOverlap();
  }

  // Лента прокручивается, и её начало — утро. Открывая запись на вечер, админ
  // видел бы «10:00» и решил, что нужного окна нет. Подводим к текущему
  // времени: точное совпадение, иначе ближайшее окно после него.
  function scrollSlotsToCurrent() {
    const box = bkSlotsBox();
    if (!box) return;
    const current = els.bTime?.value || '';
    const slots = [...box.querySelectorAll('.bk-slot')];
    if (!slots.length) return;
    const target = slots.find((b) => b.dataset.time === current)
      || (current ? slots.find((b) => b.dataset.time > current) : null)
      || slots[0];
    // scrollIntoView прокрутил бы заодно и модалку — двигаем только ленту.
    box.scrollLeft = target.offsetLeft - (box.clientWidth - target.offsetWidth) / 2;
  }

  // Слоты пересчитывать на смену времени не нужно — меняется только подсветка.
  function markActiveSlot() {
    const current = els.bTime?.value || '';
    bkSlotsBox()?.querySelectorAll('.bk-slot').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.time === current);
    });
  }

  bkSlotsBox()?.addEventListener('click', (e) => {
    const btn = e.target.closest('.bk-slot');
    if (!btn || !els.bTime) return;
    els.bTime.value = btn.dataset.time;
    markActiveSlot();
    checkBookingOverlap();
  });

  // Колесо мыши крутит страницу по вертикали, а лента горизонтальная: без
  // этого её можно было двигать только перетаскиванием скроллбара.
  bkSlotsBox()?.addEventListener('wheel', (e) => {
    const box = e.currentTarget;
    if (box.scrollWidth <= box.clientWidth) return;
    // Трекпадом уже листают вбок — вмешиваемся только в вертикальный жест.
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    box.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });

  document.getElementById('bCity')?.addEventListener('change', () => { bookingCityExplicit = true; void loadBookingSlots(); });
  els.bDate?.addEventListener('change', () => { void refreshBookingCity(); checkBookingOverlap(); void loadBookingSlots(); });
  els.bTime?.addEventListener('change', () => {
    if (els.bTime.value) els.bTime.dataset.preferred = els.bTime.value;
    updateBookingAvailability();
    checkBookingOverlap();
    markActiveSlot();
    scrollSlotsToCurrent();
  });
  els.bMaster?.addEventListener('change', () => {
    void refreshBookingCity();
    checkBookingOverlap();
    // Перерисовываем строки услуг: у нового мастера свой набор процедур, и
    // выпадающий список обязан показать именно его. Уже выбранные услуги не
    // сбрасываем — менеджер мог сменить мастера на ту же процедуру, а молча
    // стёртая строка выглядит как потеря данных.
    renderServiceRows();
  });

  // Делегирование: кнопка «+» живёт внутри таблицы и пересоздаётся при каждой
  // перерисовке, прямой слушатель на ней потерялся бы после первой правки.
  document.getElementById('bSvcGrid')?.addEventListener('click', (e) => {
    if (e.target.closest('.bk-svc-add')) addServiceRow();
  });
  document.getElementById('bSvcAdd')?.addEventListener('click', () => addServiceRow());
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.bk-combo')) closeServiceCombos();
  });

  // ===== Выбор услуги с поиском =====
  // Нативный <select> искать не умеет, а услуг больше полусотни: без поиска
  // нужную позицию приходится прокручивать глазами.
  function renderComboList(wrap, query) {
    const list = wrap?.querySelector('.bk-combo-list');
    if (!list) return;
    const q = (query || '').trim().toLowerCase();
    const matches = activeServices().filter((s) => !q || s.name.toLowerCase().includes(q));
    list.innerHTML = matches.length
      ? matches.map((s) => `
          <button type="button" class="bk-combo-opt" data-service-id="${s.id}">
            <span class="bk-combo-name">${escapeHtml(s.name)}</span>
            <span class="bk-combo-meta">${s.duration_minutes} мин · ${formatPrice(s.price)}</span>
          </button>`).join('')
      : '<div class="bk-combo-empty">Услуги не найдены</div>';
  }

  function closeServiceCombos() {
    document.querySelectorAll('#bSvcGrid .bk-combo-panel').forEach((p) => { p.hidden = true; });
    document.querySelectorAll('#bSvcGrid .bk-combo-trigger').forEach((t) => t.setAttribute('aria-expanded', 'false'));
  }

  document.getElementById('bSvcGrid')?.addEventListener('click', (e) => {
    const trigger = e.target.closest('.bk-combo-trigger');
    if (!trigger) return;
    const wrap = trigger.closest('.bk-combo');
    const panel = wrap.querySelector('.bk-combo-panel');
    const wasOpen = !panel.hidden;
    closeServiceCombos();
    if (wasOpen) return;
    const search = panel.querySelector('.bk-combo-search');
    if (search) search.value = '';
    renderComboList(wrap, '');
    // Если до низа окна меньше высоты панели, открываем её вверх — снизу
    // список обрезался бы прокручиваемой областью модалки.
    const r = trigger.getBoundingClientRect();
    panel.classList.toggle('is-up', window.innerHeight - r.bottom < 320 && r.top > 320);
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    search?.focus();
  });

  document.getElementById('bSvcGrid')?.addEventListener('mousedown', (e) => {
    const item = e.target.closest('.bk-combo-opt');
    if (!item) return;
    e.preventDefault();
    const wrap = item.closest('.bk-combo');
    const row = svcRows[Number(wrap.dataset.idx)];
    const svc = serviceById(item.dataset.serviceId);
    if (!row || !svc) return;
    // Смена услуги подставляет её прайс и длительность: держать цену прежней
    // услуги — почти всегда ошибка ввода.
    row.service_id = svc.id;
    row.price = Number(svc.price);
    row.duration = svc.duration_minutes;
    closeServiceCombos();
    renderServiceRows();
  });


  // Менеджер позиции — select, поэтому отдельным change: перерисовывать строки
  // не нужно, значение просто оседает в модели.
  document.getElementById('bSvcGrid')?.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList.contains('bk-svc-manager')) {
      const row = svcRows[Number(t.dataset.idx)];
      if (row) row.manager_id = t.value || '';
      return;
    }
    if (t.classList.contains('bk-svc-duration')) void loadBookingSlots();
    // Правка суммы в открытой записи применяется сразу, без «Сохранить»:
    // администратор меняет цену и тут же идёт пополнять счёт клиента, а
    // раньше новая сумма жила только в форме — пополнение и продажа считались
    // по старой, пока кто-нибудь не вспомнит нажать кнопку.
    if (t.classList.contains('bk-svc-price')
      || t.classList.contains('bk-svc-disc-pct')
      || t.classList.contains('bk-svc-disc-sum')) {
      void autoSaveBookingMoney();
    }
  });

  // Автосохранения выстраиваются в очередь: правку двух цен подряд иначе
  // отправили бы двумя параллельными PATCH, и порядок применения был бы
  // случайным. Кнопки «Пополнить счёт» и «Оформить продажу» ждут эту же
  // цепочку, чтобы открыться уже с пересчитанной суммой.
  let bookingMoneySave = Promise.resolve(true);

  function autoSaveBookingMoney() {
    if (!editingBookingId || addBookingMode === 'block') return Promise.resolve(true);
    // Снимок привязан к записи: очередь не должна сохранить следующую открытую карточку.
    const id = editingBookingId;
    const snapshot = buildBookingBody();
    bookingMoneySave = bookingMoneySave.catch(() => false).then(async () => {
      if (editingBookingId !== id) return false;
      const result = snapshot.error ? { ok: false, error: snapshot.error }
        : await sendBookingForm({ id, body: snapshot.body });
      if (editingBookingId !== id) return false;
      if (!result.ok) {
        toast(`Сумма не сохранена: ${result.error}`);
        // Нельзя показывать несостоявшийся возврат как уже изменённую оплату.
        const saved = cachedBookings.find((item) => item.id === id);
        if (saved?.status === 'completed') {
          svcRows = bookingServiceRows(saved);
          renderServiceRows();
          renderPayBar(saved);
        }
        return false;
      }
      await loadBookings();
      renderPayBar(cachedBookings.find((item) => item.id === id));
      return true;
    }).catch((error) => { toast(`Сумма не сохранена: ${error.message}`); return false; });
    return bookingMoneySave;
  }

  document.getElementById('bSvcGrid')?.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('bk-combo-search')) { renderComboList(t.closest('.bk-combo'), t.value); return; }
    const idx = Number(t.dataset.idx);
    const row = svcRows[idx];
    if (!row) return;

    if (t.classList.contains('bk-svc-price')) {
      row.price = Math.max(0, Number(t.value) || 0);
    } else if (t.classList.contains('bk-svc-duration')) {
      row.duration = Math.max(5, Number(t.value) || 5);
    } else if (t.classList.contains('bk-svc-disc-pct')) {
      row.discountPct = Math.min(100, Math.max(0, Number(t.value) || 0));
    } else if (t.classList.contains('bk-svc-disc-sum')) {
      // Сумма скидки — вторая проекция процента: пересчитываем процент,
      // иначе два поля разъедутся и непонятно, какое из них главное.
      const sum = Math.min(Number(t.value) || 0, row.price);
      row.discountPct = row.price ? Math.round((sum / row.price) * 1000) / 10 : 0;
    } else {
      return;
    }
    // Перерисовываем только итоги, чтобы не терять фокус в поле ввода.
    const cells = document.getElementById('bSvcGrid').querySelectorAll('.bk-svc-cell');
    const perRow = 7;
    const totalCell = cells[idx * perRow + 5]?.querySelector('.bk-svc-total-cell');
    if (totalCell) totalCell.textContent = formatPrice(rowTotal(row));
    if (!t.classList.contains('bk-svc-disc-pct')) {
      const pctCell = cells[idx * perRow + 3]?.querySelector('.bk-svc-disc-pct');
      if (pctCell && document.activeElement !== pctCell) pctCell.value = row.discountPct;
    }
    if (!t.classList.contains('bk-svc-disc-sum')) {
      const sumCell = cells[idx * perRow + 4]?.querySelector('.bk-svc-disc-sum');
      if (sumCell && document.activeElement !== sumCell) {
        sumCell.value = Math.round(row.price - rowTotal(row));
      }
    }
    const totalEl = document.getElementById('bTotal');
    if (totalEl) totalEl.textContent = formatPrice(bookingSubtotal());
    // Итоговая строка и предупреждение о наложении зависят от длительности и
    // цен — без пересчёта они показывали прежние значения.
    updateSvcSummary();
    // И плашка «Итого к оплате»: она живёт отдельно от таблицы, и правка
    // цены её не трогала — калькулятор показывал новую сумму, а итог к
    // оплате старую. Перерисовка полей здесь намеренно не делается (теряется
    // фокус), поэтому зовём плашку адресно.
    renderPayBar(cachedBookings.find((x) => x.id === editingBookingId) || null);
    checkBookingOverlap();
  });

  // Обновляет итоговую строку под таблицей, не трогая поля ввода (иначе
  // теряется фокус и каретка при наборе).
  function updateSvcSummary() {
    const grid = document.getElementById('bSvcGrid');
    if (!grid) return;
    const cells = grid.querySelectorAll('.bk-svc-sum');
    if (cells.length < 6) return;
    const sumPrice = svcRows.reduce((a, r) => a + (Number(r.price) || 0), 0);
    const sumTotal = bookingSubtotal();
    const sumDisc = Math.round(sumPrice - sumTotal);
    const sumMin = svcRows.reduce((a, r) => a + (Number(r.duration) || 0), 0);
    const pct = sumPrice ? Math.round((sumDisc / sumPrice) * 1000) / 10 : 0;
    const hours = Math.floor(sumMin / 60);
    cells[1].textContent = bookingDuration(sumMin);
    cells[2].textContent = formatPrice(sumPrice);
    cells[3].textContent = `${pct} %`;
    cells[4].textContent = formatPrice(sumDisc);
    cells[5].innerHTML = `<b>${formatPrice(sumTotal)}</b>`;
  }

  document.getElementById('bSvcGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.bk-svc-del');
    if (!btn) return;
    svcRows.splice(Number(btn.dataset.idx), 1);
    renderServiceRows();
  });

  // ===== Автодополнение клиентов в форме записи =====
  let _clientSuggestItems = [];
  let _clientSuggestIdx = -1;
  let _clientSuggestTimer = null;
  let _clientSelectedLabel = '';

  const clientLabel = (c) => `${c.full_name || c.client_name || ''} · ${c.phone || c.client_phone || ''}`.trim();

  function closeClientSuggest() {
    ++_clientSearchRequest;
    clearTimeout(_clientSuggestTimer);
    _clientSuggestTimer = null;
    if (!els.bClientSuggest) return;
    els.bClientSuggest.hidden = true;
    els.bClientSuggest.innerHTML = '';
    els.bClientSearch?.setAttribute('aria-expanded', 'false');
    _clientSuggestItems = [];
    _clientSuggestIdx = -1;
  }

  function renderClientSuggest() {
    if (!els.bClientSuggest) return;
    if (!_clientSuggestItems.length) {
      els.bClientSuggest.innerHTML = '<div class="client-suggest-empty muted">Ничего не найдено — заполните телефон и имя вручную или создайте клиента</div>';
      els.bClientSuggest.hidden = false;
      els.bClientSearch?.setAttribute('aria-expanded', 'true');
      return;
    }
    els.bClientSuggest.innerHTML = _clientSuggestItems.map((c, i) => `
      <button type="button" class="client-suggest-item${i === _clientSuggestIdx ? ' active' : ''}"
              role="option" aria-selected="${i === _clientSuggestIdx}" data-idx="${i}">
        <span class="cs-name">${escapeHtml(c.full_name || 'Без имени')}</span>
        <span class="cs-phone">${escapeHtml(c.phone || '')}</span>
      </button>
    `).join('');
    els.bClientSuggest.hidden = false;
    els.bClientSearch?.setAttribute('aria-expanded', 'true');
  }

  function pickClientSuggest(idx) {
    const c = _clientSuggestItems[idx];
    if (!c) return;
    const phoneEl = document.getElementById('bPhone');
    if (phoneEl) phoneEl.value = c.phone || '';
    setBookingClientName(c.full_name);
    _clientSelectedLabel = clientLabel(c);
    if (els.bClientSearch) els.bClientSearch.value = _clientSelectedLabel;
    void renderSelectedClient({ client_id: c.id, client_name: c.full_name, client_phone: c.phone });
    closeClientSuggest();
  }

  // Телефон в базе хранится как +7XXXXXXXXXX. Пользователь может ввести
  // «8 900…», «+7 900…» или просто «900…» — ищем по последним 10 цифрам,
  // иначе ILIKE по «8900…» не найдёт запись с «+7900…».
  function normalizeClientQuery(q) {
    const digits = q.replace(/\D/g, '');
    const looksLikePhone = digits.length >= 3 && /^[\d\s()+-]+$/.test(q);
    if (!looksLikePhone) return q;
    return digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
  }

  async function searchClientsForBooking(q) {
    if (!q.trim()) return [];
    // Удалённые отсекаются ДО LIMIT на сервере: иначе первые 10 удалённых
    // карточек скрывали действующего клиента, хотя он подходил по имени.
    const params = new URLSearchParams({ segment: 'all', autocomplete: '1', limit: '10', offset: '0' });
    params.set('search', normalizeClientQuery(q));
    const r = await apiCall('GET', `/api/clients?${params.toString()}`);
    if (!r.ok || !r.data) return [];
    return (r.data.items || []).filter((c) => !c.is_deleted);
  }

  let _clientSearchRequest = 0;
  async function showClientSuggest(q, input) {
    const request = ++_clientSearchRequest;
    const items = await searchClientsForBooking(q);
    if (request !== _clientSearchRequest || !isAddBookingOpen()
      || document.activeElement !== input || input.value.trim() !== q) return;
    _clientSuggestItems = items;
    _clientSuggestIdx = -1;
    renderClientSuggest();
  }

  // Основной поиск выбирает существующий id; ручные поля ниже не запускают
  // автодополнение и остаются для клиента, которого действительно нет в базе.
  function attachClientAutocomplete(input) {
    if (!input || !els.bClientSuggest) return;
    const host = input.closest('.client-picker') || input.parentElement;
    if (!host) return;
    host.classList.add('client-suggest-host');

    // Выпадашка одна на форму — переносим её под то поле, где сейчас курсор.
    const moveSuggestHere = () => {
      if (els.bClientSuggest.parentElement !== host) host.appendChild(els.bClientSuggest);
    };

    input.addEventListener('focus', () => {
      closeClientSuggest();
      moveSuggestHere();
      const v = input.value.trim();
      // По клику в пустое поле список не показываем: первые 10 клиентов из
      // базы (у нас их 7454) — это случайные люди, выбрать среди них некого,
      // а выпадашка закрывает форму. Подсказки появляются с началом ввода.
      // Если в поле стоит метка уже выбранного клиента («Имя · телефон»),
      // повторный поиск по ней тоже не нужен.
      if (!v || v === _clientSelectedLabel) { closeClientSuggest(); return; }
      void showClientSuggest(v, input);
    });

    input.addEventListener('input', () => {
      // Инвалидируем ответ сразу, а не через 250 мс: старый запрос успевал
      // вернуть чужую выдачу в промежутке между вводом и новым debounce.
      closeClientSuggest();
      moveSuggestHere();
      const q = input.value.trim();
      clearBookingClientSelection(input);
      clearTimeout(_clientSuggestTimer);
      // Пустое поле — прячем список, а не показываем всех подряд.
      if (!q) { closeClientSuggest(); return; }
      // Сервер ищет префикс с первой буквы: не отсекаем существующих клиентов.
      _clientSuggestTimer = setTimeout(() => { void showClientSuggest(q, input); }, 250);
    });

    input.addEventListener('keydown', (e) => {
      if (els.bClientSuggest.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!_clientSuggestItems.length) return;
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        _clientSuggestIdx = (_clientSuggestIdx + delta + _clientSuggestItems.length) % _clientSuggestItems.length;
        renderClientSuggest();
      } else if (e.key === 'Enter') {
        if (_clientSuggestIdx >= 0) { e.preventDefault(); pickClientSuggest(_clientSuggestIdx); }
      } else if (e.key === 'Escape') {
        closeClientSuggest();
      }
    });

    input.addEventListener('blur', () => {
      ++_clientSearchRequest;
      clearTimeout(_clientSuggestTimer);
      // Даём выбрать подсказку касанием, но старый blur не закрывает список
      // после повторного фокуса в поле.
      setTimeout(() => { if (document.activeElement !== input) closeClientSuggest(); }, 150);
    });
  }

  attachClientAutocomplete(els.bClientSearch);
  ['bPhone', 'bLastName', 'bFirstName', 'bMiddleName'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      if (!_bookingSelectedClient && !_clientSelectedLabel) return;
      closeClientSuggest();
      clearBookingClientSelection(e.target);
      if (els.bClientSearch) els.bClientSearch.value = '';
    });
  });

  els.bClientSuggest?.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('.client-suggest-item');
    if (!btn) return;
    e.preventDefault();
    pickClientSuggest(Number(btn.dataset.idx));
  });

  // «Новый клиент» прямо из журнала: открываем стандартную карточку клиента,
  // а после сохранения подставляем его в форму записи.
  let _clientModalFromBooking = false;
  els.bClientNew?.addEventListener('click', () => {
    closeClientSuggest();
    _clientModalFromBooking = true;
    openClientModal(null);
    const typed = els.bClientSearch?.value.trim() || '';
    setTimeout(() => {
      if (!typed) return;
      // Цифры → телефон, иначе имя.
      const isPhone = /^[\d+][\d\s()+-]*$/.test(typed);
      if (isPhone && els.clPhone) { els.clPhone.value = typed; }
      else {
        // Набранное в поиске — это то же «Имя Фамилия», что вводят в карточке:
        // кладём в строку ФИО и раскладываем общим разбором, а не своей копией.
        const fioEl = document.getElementById('clFio');
        if (fioEl) { fioEl.value = typed; clSpreadFio(); fioEl.value = clFioLine(); }
      }
    }, 60);
  });

  function fillBookingClientAfterCreate(client) {
    if (!_clientModalFromBooking) return;
    _clientModalFromBooking = false;
    const phoneEl = document.getElementById('bPhone');
    if (phoneEl) phoneEl.value = client.phone || '';
    setBookingClientName(client.full_name);
    _clientSelectedLabel = clientLabel(client);
    if (els.bClientSearch) els.bClientSearch.value = _clientSelectedLabel;
  }

  els.journalPrevDay?.addEventListener('click', () => shiftJournalDate(-1));
  els.journalNextDay?.addEventListener('click', () => shiftJournalDate(1));
  document.getElementById('exportBookingsCsv')?.addEventListener('click', exportBookingsCsv);
  els.financeRefresh?.addEventListener('click', () => renderFinance());
  els.addSaleBtn?.addEventListener('click', () => toast('Модуль «Продажи» в разработке (Phase 1).'));

  // Booking view modal listeners
  els.bkModalClose?.addEventListener('click', closeBookingModal);
  els.bkModalClose2?.addEventListener('click', closeBookingModal);
  els.bkModalBackdrop?.addEventListener('click', closeBookingModal);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !els.bkModal?.hidden) closeBookingModal(); });
  els.bkModalRepeat?.addEventListener('click', () => { if (_bkModalCurrent) repeatBooking(_bkModalCurrent); });
  document.getElementById('bkModalEdit')?.addEventListener('click', () => {
    if (_bkModalCurrent) openEditBooking(_bkModalCurrent);
  });

  // ===== История изменений записи =====
  const AUDIT_ACTION_RU = {
    created: 'создана', updated: 'изменена', canceled: 'отменена',
    completed: 'завершена', no_show: 'клиент не пришёл',
  };
  const AUDIT_FIELD_RU = {
    notes: 'примечание', city: 'город', status: 'статус', master_id: 'сотрудник',
    starts_at: 'начало', ends_at: 'окончание', client_phone: 'телефон',
    client_name: 'имя клиента', manager_id: 'менеджер', services: 'услуги',
    total_price: 'стоимость', discount_pct: 'скидка %', discount_amount: 'скидка ₽',
  };

  function formatAuditValue(field, v) {
    if (v === null || v === undefined || v === '') return '—';
    if (field === 'starts_at' || field === 'ends_at') {
      const d = new Date(v);
      return `${d.toLocaleDateString('ru-RU')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    if (field === 'master_id' || field === 'manager_id') {
      return cachedMasters.find((m) => m.id === v)?.display_name || String(v).slice(0, 8);
    }
    if (field === 'total_price' || field === 'discount_amount') return formatPrice(Number(v));
    return String(v);
  }

  document.getElementById('bkModalHistory')?.addEventListener('click', async () => {
    if (_bkModalCurrent) await renderBookingHistory(_bkModalCurrent.id, document.getElementById('bkModalBody'));
  });
  async function renderBookingHistory(id, body) {
    if (!body) return;
    body.innerHTML = '<div class="muted">Загрузка истории…</div>';
    const r = await apiCall('GET', `/api/bookings/${id}/history`, null);
    if (!r.ok) { body.innerHTML = '<div class="muted">Не удалось загрузить историю</div>'; return; }
    const items = r.data?.items || [];
    if (!items.length) {
      body.innerHTML = '<div class="muted">Запись ещё не редактировали</div>';
      return;
    }
    body.innerHTML = `<div class="audit-list">${items.map((it) => {
      const when = new Date(it.created_at);
      const changes = Object.entries(it.changes || {}).map(([field, ch]) => `
        <li><span class="audit-field">${escapeHtml(AUDIT_FIELD_RU[field] || field)}</span>:
          <s>${escapeHtml(formatAuditValue(field, ch.from))}</s> →
          <b>${escapeHtml(formatAuditValue(field, ch.to))}</b></li>
      `).join('');
      return `
        <div class="audit-item">
          <div class="audit-head">
            <b>${escapeHtml(it.actor_name || 'Система')}</b>
            <span class="muted">${escapeHtml(it.actor_role || '')}</span>
            <span class="audit-time">${when.toLocaleDateString('ru-RU')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}</span>
          </div>
          <div class="audit-action">${escapeHtml(AUDIT_ACTION_RU[it.action] || it.action)}</div>
          ${changes ? `<ul class="audit-changes">${changes}</ul>` : ''}
        </div>`;
    }).join('')}</div>`;
  }

  document.getElementById('bkModalConfirm')?.addEventListener('click', async () => {
    if (!_bkModalCurrent) return;
    const btn = document.getElementById('bkModalConfirm');
    btn.disabled = true; btn.textContent = 'Подтверждаем…';
    const { ok } = await apiCall('PATCH', `/api/bookings/${_bkModalCurrent.id}`, { status: 'confirmed' });
    btn.disabled = false; btn.textContent = 'Подтвердить';
    if (ok) { closeBookingModal(); void loadBookings(); }
  });

  document.getElementById('bkModalCancel2')?.addEventListener('click', async (e) => {
    if (!_bkModalCurrent) return;
    const r = await cancelBookingFlow(_bkModalCurrent.id, e.currentTarget);
    if (r.ok) { closeBookingModal(); void loadBookings(); }
  });

  // «Не пришёл» — статус no_show (клиент не явился). В расчёт зарплаты/выручки не попадает.
  document.getElementById('bkModalNoShow')?.addEventListener('click', async () => {
    if (!_bkModalCurrent) return;
    if (!await confirmInline(document.getElementById('bkModalNoShow'), 'Отметить, что клиент не пришёл? Начислений и оплаты по записи не будет.')) return;
    const { ok } = await apiCall('POST', `/api/bookings/${_bkModalCurrent.id}/cancel`, { no_show: true });
    if (ok) { toast('Отмечено: клиент не пришёл'); closeBookingModal(); void loadBookings(); }
    else toast('Не удалось отметить');
  });

  // ===== Пополнение лицевого счёта клиента прямо из записи =====
  let _bkTopupClientId = null;
  let _bkTopupRequest = 0;
  function closeBkTopup() {
    ++_bkTopupRequest;
    const bd = document.getElementById('bkTopupBackdrop');
    const md = document.getElementById('bkTopupModal');
    if (bd) bd.hidden = true;
    if (md) md.hidden = true;
    if (md?.classList.contains('booking-inline-topup')) {
      els.addBookingForm.hidden = false;
      els.addBookingBlock.querySelector(':scope > .modal-foot').hidden = false;
      document.getElementById('bFootTopup')?.focus();
    }
    _bkTopupClientId = null;
  }
  document.getElementById('bkModalTopup')?.addEventListener('click', () => void openTopupFor(_bkModalCurrent));

  // Форма пополнения открывается напрямую из любой точки: раньше из правки
  // записи мы сначала показывали карточку просмотра, и пользователь видел
  // «старое окно» вместо ожидаемой формы пополнения.
  async function openTopupFor(b) {
    if (!b || !b.client_id) { toast('Запись не привязана к клиенту'); return; }
    const request = ++_bkTopupRequest;
    const inline = isAddBookingOpen();
    const bookingId = editingBookingId;
    const clientRequest = _bookingClientRenderRequest;
    const modalBooking = _bkModalCurrent;
    // Никаких изменений общей формы до ответа: поздний A не трогает новый B.
    const ra = await apiCall('GET', '/api/finance/accounts');
    if (request !== _bkTopupRequest) return;
    if (inline ? (!isAddBookingOpen() || editingBookingId !== bookingId
      || clientRequest !== _bookingClientRenderRequest || _bookingSelectedClient?.client_id !== b.client_id)
      : (_bkModalCurrent !== modalBooking || modalBooking?.client_id !== b.client_id)) return;
    _bkTopupClientId = b.client_id;
    // Счёт пополняют, чтобы оплатить эту запись, поэтому подставляем её сумму
    // за вычетом скидки: набирать её руками после правки цены — лишний шаг и
    // лишний способ ошибиться. Поле остаётся редактируемым.
    const due = Math.max(0, Math.round(Number(b.total_price || 0) - Number(b.discount_amount || 0)));
    const nameEl = document.getElementById('bkTopupClient');
    if (nameEl) {
      nameEl.textContent = 'Клиент: ' + (b.client_name || b.client_phone || '—')
        + (due ? ' · к оплате по записи: ' + formatPrice(due) : '');
    }
    const amtEl = document.getElementById('bkTopupAmount');
    if (amtEl) amtEl.value = due ? String(due) : '';
    const noteEl = document.getElementById('bkTopupNote');
    if (noteEl) noteEl.value = '';
    const errEl = document.getElementById('bkTopupError');
    if (errEl) errEl.hidden = true;
    // Список счетов (нал/безнал) из финансов
    const sel = document.getElementById('bkTopupAccount');
    if (sel) {
      const accs = ra.ok ? (ra.data?.items || []) : [];
      sel.innerHTML = '<option value="">— счёт (нал/безнал) —</option>'
        + accs.filter((a) => a.is_active !== false)
            .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${a.type === 'cash' ? 'нал' : 'безнал'})</option>`).join('');
    }
    const bd = document.getElementById('bkTopupBackdrop');
    const md = document.getElementById('bkTopupModal');
    if (isAddBookingOpen() && md) {
      md.classList.add('booking-inline-topup');
      els.addBookingBlock.insertBefore(md, els.addBookingBlock.querySelector(':scope > .modal-foot'));
      els.addBookingForm.hidden = true;
      els.addBookingBlock.querySelector(':scope > .modal-foot').hidden = true;
      if (bd) bd.hidden = true;
    } else {
      if (md) document.body.appendChild(md);
      md?.classList.remove('booking-inline-topup');
      if (bd) bd.hidden = false;
    }
    if (md) md.hidden = false;
    document.getElementById('bkTopupAmount')?.focus();
  }

  document.getElementById('bkTopupClose')?.addEventListener('click', closeBkTopup);
  document.getElementById('bkTopupCancel')?.addEventListener('click', closeBkTopup);
  document.getElementById('bkTopupBackdrop')?.addEventListener('click', closeBkTopup);
  document.getElementById('bkTopupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = _bkTopupClientId;
    if (!id) return;
    const amount = Number(document.getElementById('bkTopupAmount')?.value);
    const account_id = document.getElementById('bkTopupAccount')?.value || null;
    const note = document.getElementById('bkTopupNote')?.value?.trim() || undefined;
    const errEl = document.getElementById('bkTopupError');
    const btn = document.getElementById('bkTopupSubmit');
    if (!amount || amount <= 0) {
      if (errEl) { errEl.textContent = 'Введите сумму пополнения'; errEl.hidden = false; }
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Пополняем…'; }
    const r = await apiCall('POST', `/api/clients/${id}/balance/topup`, { amount, account_id, note });
    if (btn) { btn.disabled = false; btn.textContent = 'Пополнить'; }
    if (!r.ok) {
      if (errEl) { errEl.textContent = 'Ошибка: ' + (r.data?.message || r.data?.error || r.status); errEl.hidden = false; }
      return;
    }
    toast('Счёт пополнен на ' + formatPrice(amount));
    closeBkTopup();
    // Обновим кэш клиента, если он загружен
    const c = clientsState?.items?.find?.((x) => x.id === id);
    if (c && r.data?.balance != null) c.balance = r.data.balance;
    if (_bookingSelectedClient?.client_id === id) await renderSelectedClient(_bookingSelectedClient);
  });

  els.journalPeriodBtns?.forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.period;
      if (p === 'today') setJournalPeriod('day', journalToday(), 0);
      else if (p === 'tomorrow') setJournalPeriod('day', addJournalDays(journalToday(), 1), 1);
      else if (p === 'week') setJournalPeriod('week');
      else if (p === 'month') setJournalPeriod('month');
    });
  });

  // Filters in list mode
  function onFilterChange() {
    journalFilters.master_id = els.filterMaster?.value || '';
    journalFilters.status = els.filterStatus?.value || '';
    journalFilters.source = els.filterSource?.value || '';
    journalFilters.client = els.filterClient?.value.trim() || '';
    journalFilters.anon = !!els.filterAnon?.checked;
    renderJournal();
  }
  els.filterMaster?.addEventListener('change', onFilterChange);
  els.filterStatus?.addEventListener('change', onFilterChange);
  els.filterSource?.addEventListener('change', onFilterChange);
  els.filterAnon?.addEventListener('change', onFilterChange);
  let _filterClientTimer = null;
  els.filterClient?.addEventListener('input', () => {
    clearTimeout(_filterClientTimer);
    _filterClientTimer = setTimeout(onFilterChange, 250);
  });
  els.filterReset?.addEventListener('click', () => {
    journalFilters.master_id = '';
    journalFilters.status = '';
    journalFilters.source = '';
    journalFilters.client = '';
    journalFilters.anon = false;
    if (els.filterMaster) els.filterMaster.value = '';
    if (els.filterStatus) els.filterStatus.value = '';
    if (els.filterSource) els.filterSource.value = '';
    if (els.filterClient) els.filterClient.value = '';
    if (els.filterAnon) els.filterAnon.checked = false;
    renderJournal();
  });

  els.calToggleBtns?.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode || 'calendar';
      // 'masters' пока не реализуем отдельно — показываем как calendar (мастера в колонках)
      journalMode = mode === 'masters' ? 'calendar' : mode;
      localStorage.setItem('journalMode', journalMode);
      renderJournal();
      // подсветить нажатую (включая masters)
      els.calToggleBtns.forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  els.addBookingToggle?.addEventListener('click', () => {
    if (isAddBookingOpen()) { closeAddBookingModal(); return; }
    resetBookingForm();
    openAddBookingModal();
    if (svcRows.length === 0) addServiceRow();
    els.bDate.value = els.journalDate.value || journalToday();
    void refreshBookingCity();
    setTimeout(() => els.bClientSearch?.focus(), 50);
  });
  els.addBookingCancel?.addEventListener('click', () => {
    closeAddBookingModal();
    resetBookingForm();
  });
  els.addBookingClose?.addEventListener('click', () => {
    closeAddBookingModal();
    resetBookingForm();
  });
  els.addBookingBackdrop?.addEventListener('click', () => {
    closeAddBookingModal();
    resetBookingForm();
  });
  document.addEventListener('keydown', (e) => {
    // Escape закрывает модалку, но только если подсказки клиентов уже скрыты —
    // иначе первый Escape должен закрывать именно выпадающий список.
    if (e.key !== 'Escape' || !isAddBookingOpen()) return;
    if (els.bClientSuggest && !els.bClientSuggest.hidden) return;
    closeAddBookingModal();
  });

  async function submitTimeBlock() {
    const master_id = document.getElementById('bMaster')?.value || '';
    const startLocal = bookingStartLocal();
    const minutes = Number(document.getElementById('bBlockDuration')?.value || 60);
    const reason = document.getElementById('bBlockReason')?.value.trim() || '';
    if (!master_id || !startLocal) {
      toast('Заполни сотрудника и время начала');
      return;
    }
    const starts_at = bookingStartTimestamp(startLocal);
    if (!starts_at) { toast('Такого времени нет в часовом поясе клиники'); return; }
    const end = Date.parse(starts_at) + minutes * 60_000;
    const ends_at = bookingTimestampAt(end, journalClock || makeJournalClock('+03:00'));
    const body = {
      master_id,
      starts_at,
      ends_at,
      color: selectedBlockColor,
      city: document.getElementById('bCity').value || null,
    };
    if (reason) body.reason = reason;
    const { ok, data, status } = await apiCall('POST', '/api/bookings/blocks', body);
    if (!ok) {
      toast(`Ошибка: ${data?.error || status}`);
      return;
    }
    toast('Время занято — записаться на него нельзя');
    resetBookingForm();
    closeAddBookingModal();
    if (!els.journalDate.value) els.journalDate.value = todayLocalISO();
    await loadBookings();
  }

  function resetBookingForm() {
    document.getElementById('bInlineHistory')?.remove();
    els.addBookingForm.reset();
    if (els.bTime) delete els.bTime.dataset.preferred;
    ++_slotsReq;
    ++_bookingCityReq;
    document.getElementById('bCityWarning')?.remove();
    bookingCityExplicit = Boolean(journalCity);
    document.getElementById('bCity').value = journalCity || '';
    // Иначе следующая «Новая запись» молча перезапишет ту, что правили до этого.
    editingBookingId = null;
    editingBookingStart = null;
    bookingSlotInstants = new Map();
    clearBookingClientSelection();
    bookingMoneySave = Promise.resolve(true);
    document.getElementById('bFootTopup').hidden = true;
    document.querySelectorAll('#addBookingBlock .edit-only').forEach((el) => { el.hidden = true; });
    const selClient = document.getElementById('bClientSelected');
    if (selClient) selClient.hidden = true;
    toggleClientManualFields(true);
    // Снимаем блокировку — иначе следующая новая запись откроется нередактируемой.
    applyBookingReadOnly(false, {});
    const submitBtn = document.getElementById('addBookingSubmit');
    if (submitBtn) submitBtn.hidden = false;
    const tabs = document.getElementById('addBookingTabs');
    if (tabs) tabs.hidden = false;
    const title = document.getElementById('addBookingTitle');
    if (title) title.textContent = 'Новая запись';
    const submit = document.getElementById('addBookingSubmit');
    if (submit) submit.textContent = 'Создать';
    setAddBookingMode('booking');
    if (els.bClientSearch) els.bClientSearch.value = '';
    _clientSelectedLabel = '';
    closeClientSuggest();
    svcRows = [];
    renderServiceRows();
    selectedBookingColor = null;
    renderBookingColors();
  }
  // Дата и время — раздельные поля (как в референсе), а сервер ждёт один
  // локальный момент вида «2026-04-25T11:00».
  function bookingStartLocal() {
    const d = els.bDate?.value || '';
    const t = els.bTime?.value || '';
    return d && t ? `${d}T${t}` : '';
  }

  function bookingTimestampAt(ms, clock = journalClock) {
    const { date, time, offset } = journalWall(ms, clock);
    if (!date) return null;
    return `${date}T${time}:00${offset < 0 ? '-' : '+'}${minutesToHHMM(Math.round(Math.abs(offset) / 60_000))}`;
  }

  function bookingStartTimestamp(local) {
    if (!journalClock) return `${local}:00+03:00`;
    if (editingBookingStart) {
      const { date, time } = journalWall(editingBookingStart);
      // Часы совпадают в двух вхождениях DST: правка заметки не должна переносить запись.
      if (`${date}T${time}` === local) return editingBookingStart;
    }
    const slot = bookingSlotInstants.get(local);
    return bookingTimestampAt(slot ? Date.parse(slot) : journalWallInstant(local));
  }

  // Тело запроса собирается отдельно от submit: ровно его же отправляет
  // автосохранение суммы, и разъехаться эти две сборки не должны.
  // Возвращает { body } либо { error } с текстом для тоста.
  function buildBookingBody() {
    const fd = new FormData(els.addBookingForm);
    const master_id = String(fd.get('master_id') || '');
    const startsLocal = bookingStartLocal();  // "2026-04-25T11:00"
    const client_phone = String(fd.get('client_phone') || '').trim();
    const client_name = getBookingClientName();
    const notes = String(fd.get('notes') || '').trim();
    if (svcRows.some((r) => !r.service_id)) {
      return { error: 'Выберите услугу в каждой строке' };
    }
    const service_ids = svcRows.map((r) => r.service_id);
    if (!master_id || !startsLocal || !client_phone || service_ids.length === 0) {
      return { error: 'Заполни сотрудника, время, телефон и хотя бы одну услугу' };
    }
    const manager_id = String(fd.get('manager_id') || '').trim() || null;
    const starts_at = bookingStartTimestamp(startsLocal);
    if (!starts_at) return { error: 'Такого времени нет в часовом поясе клиники' };
    const body = { master_id, service_ids, starts_at, client_phone, city: document.getElementById('bCity').value || null };
    // Цена позиции = цена из строки; на сервер уходит только то, что реально
    // отличается от прайса, иначе запись навсегда зафиксирует текущие цены.
    const overrides = {};
    svcRows.forEach((r) => {
      const svc = cachedServices.find((s) => s.id === r.service_id);
      if (svc && Number(r.price) !== Number(svc.price)) overrides[r.service_id] = Number(r.price);
    });
    if (Object.keys(overrides).length) body.price_overrides = overrides;
    // Длительность тоже уходит на сервер: без неё запись занимала прайсовое
    // время, и «10 минут» превращались в час — с ложным конфликтом слота.
    const durations = {};
    svcRows.forEach((r) => {
      const svc = cachedServices.find((s) => s.id === r.service_id);
      if (svc && Number(r.duration) !== Number(svc.duration_minutes)) {
        durations[r.service_id] = Number(r.duration);
      }
    });
    if (Object.keys(durations).length) body.duration_overrides = durations;
    // Менеджер позиции. При правке шлём и снятые (null), иначе прежний выбор
    // остался бы в базе — сервер пересобирает состав услуг целиком.
    const svcManagers = {};
    svcRows.forEach((r) => {
      if (r.manager_id) svcManagers[r.service_id] = r.manager_id;
      else if (editingBookingId) svcManagers[r.service_id] = null;
    });
    if (Object.keys(svcManagers).length) body.service_managers = svcManagers;
    // Скидки заданы построчно — на запись уходит их сумма: в bookings скидка
    // хранится одним полем, и именно её вычитают выручка и зарплата.
    const discountAmount = Math.round(bookingDiscountSum());
    if (discountAmount > 0 || editingBookingId) body.discount_amount = discountAmount;
    // При правке шлём и null — так снимается ранее выбранный цвет.
    if (selectedBookingColor || editingBookingId) body.color = selectedBookingColor;
    if (client_name) body.client_name = client_name;
    if (notes) body.notes = notes;
    if (manager_id) body.manager_id = manager_id;
    return { body };
  }

  // Отправка формы без побочных эффектов интерфейса: закрывать модалку и
  // перезагружать журнал решает вызывающий — автосохранение оставляет форму
  // открытой, а «Сохранить» её закрывает.
  async function sendBookingForm(options = {}) {
    const id = options.id ?? editingBookingId;
    const { body, error } = options.body ? { body: options.body } : buildBookingBody();
    if (error) return { ok: false, error };
    let result = id
      ? await apiCall('PATCH', `/api/bookings/${id}`, body)
      : await apiCall('POST', '/api/bookings', body);
    if (!result.ok && result.data?.code === 'PAID_NEEDS_REFUND' && id) {
      const agree = await confirmInline(document.getElementById('bPayBar'),
        'Изменить сумму оплаченной записи? Остаток будет возвращён на баланс клиента. Бонусы и зарплата могут требовать отмены продажи.', 'Изменить с возвратом');
      if (!agree) return { ok: false, error: 'Изменение суммы отменено' };
      if (editingBookingId !== id) return { ok: false, error: 'Карточка закрыта' };
      result = await apiCall('PATCH', `/api/bookings/${id}`, { ...body, refund_to_balance: true });
    }
    const { ok, data, status } = result;
    if (!ok) {
      return { ok: false, error: `${data?.message || data?.error || status}${data?.code ? ' · ' + data.code : ''}` };
    }
    return { ok: true, data };
  }

  els.addBookingForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (addBookingMode === 'block') { await submitTimeBlock(); return; }
    const wasEditing = !!editingBookingId;
    if (wasEditing && !await bookingMoneySave) { toast('Предыдущее автосохранение не выполнено. Проверьте сумму и сохраните ещё раз.'); bookingMoneySave = Promise.resolve(true); return; }
    const { ok, error } = await sendBookingForm();
    if (!ok) { toast(`Ошибка: ${error}`); return; }
    toast(wasEditing ? 'Запись изменена' : 'Запись создана');
    resetBookingForm();
    closeAddBookingModal();
    if (!els.journalDate.value) els.journalDate.value = todayLocalISO();
    await loadBookings();
  });

  // ===== Schedule (master work hours) =====
  function addDaysISO(dateStr, days) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }



  // ===== Schedule (DIKIDI-style horizontal grid) =====
  // Структура: scheduleByMaster: Map<masterId, Map<work_date, {start,end,off,dirty,saved}>>
  let scheduleByMaster = new Map();
  let scheduleLoadErrors = new Set();
  let schHistoryRequest = 0;

  function schCityMasters() {
    return cachedMasters.filter(master => {
      if (!master.is_active) return false;
      if (!scheduleCity) return true;
      if (master.work_cities?.length) return master.work_cities.includes(scheduleCity);
      // У старой карточки без городов учитываем только подтверждённую рабочую смену этого месяца.
      return Array.from(scheduleByMaster.get(master.id)?.values() || []).some(row =>
        row.saved && row.expected?.city === scheduleCity && !row.expected.is_day_off && row.expected.start_time && row.expected.end_time);
    });
  }

  function schDayEditable(mid, iso) {
    const days = scheduleByMaster.get(mid);
    if (!days || scheduleLoadErrors.has(mid)) return false;
    const row = days.get(iso);
    return !scheduleCity || !row || row.city === scheduleCity;
  }

  function refreshSchHistoryStaff() {
    const select = document.getElementById('schHistoryMaster');
    const previous = select.value;
    select.replaceChildren(new Option('Выберите сотрудника', ''));
    cachedMasters.forEach(m => select.add(new Option(m.display_name || m.id, m.id)));
    if ([...select.options].some(o => o.value === previous)) select.value = previous;
  }

  async function loadSchHistory() {
    const request = ++schHistoryRequest;
    const panel = document.getElementById('schHistory');
    const root = document.getElementById('schHistoryResults');
    const masterId = document.getElementById('schHistoryMaster').value;
    root.replaceChildren();
    if (!panel.open || !scheduleMonth || !store.access || !canViewBookingSchedule()) return;
    const { from, to } = monthRange(scheduleMonth);
    if (!masterId) { root.textContent = 'Выберите сотрудника. История показана за открытый месяц по всем городам.'; return; }
    root.textContent = `История за ${from} — ${to}, все города. Загрузка…`;
    const result = await apiCall('GET', `/api/salons/schedule/${encodeURIComponent(masterId)}/history?from=${from}&to=${to}`);
    if (request !== schHistoryRequest || !panel.open) return;
    root.textContent = `История за ${from} — ${to}, все города.`;
    if (!result.ok || !Array.isArray(result.data?.items)) {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn-secondary btn-xs';
      retry.textContent = 'Повторить'; retry.onclick = () => void loadSchHistory();
      root.append(' Не удалось загрузить историю.', retry);
      return;
    }
    if (!result.data.items.length) { root.append(' Зарегистрированных изменений нет.'); return; }
    const list = document.createElement('ul');
    list.className = 'schedule-audit-list';
    for (const event of result.data.items) {
      const li = document.createElement('li');
      const change = document.createElement('div');
      const author = document.createElement('small');
      change.textContent = `${event.date}: ${shiftSummary(event.before)} → ${shiftSummary(event.after)}`;
      const changed = new Date(event.changed_at);
      const actor = cachedMasters.find(m => event.actor_id && m.user_id === event.actor_id);
      author.textContent = `${Number.isFinite(+changed) ? changed.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) + ' МСК' : 'Время не указано'} · ${actor?.display_name || (event.actor_id ? 'Автор: ' + event.actor_id : 'Системное изменение')}`;
      li.append(change, author);
      list.appendChild(li);
    }
    root.appendChild(list);
  }

  document.getElementById('schHistory')?.addEventListener('toggle', () => void loadSchHistory());
  document.getElementById('schHistoryMaster')?.addEventListener('change', () => void loadSchHistory());

  function renderSchAuditNotice() {
    const root = document.getElementById('schAuditNotice');
    let unknown = 0;
    for (const days of scheduleByMaster.values()) for (const row of days.values()) {
      if (row.saved && !hasKnownCity(row.expected || row)) unknown++;
    }
    renderCityAuditNotice(root, unknown, document.getElementById('schCity'), 'смены и выходные');
    if (scheduleLoadErrors.size) {
      root.hidden = false;
      const error = document.createElement('div');
      error.textContent = `Не удалось загрузить график сотрудников: ${[...scheduleLoadErrors].map(id => cachedMasters.find(m => m.id === id)?.display_name || id).join(', ')}. Обновите страницу перед правкой этих дней.`;
      root.appendChild(error);
    }
  }
  // Выделенные ячейки графика: ключ `${masterId}|${iso}`. Правка идёт пачкой
  // через правую панель — как в DIKIDI, вместо системных prompt() по клику.
  const schSelected = new Set();
  let schLastPick = null;   // для ⇧+клика: продолжение диапазона в той же строке
  const schKey = (mid, iso) => `${mid}|${iso}`;


  document.getElementById('schCity')?.addEventListener('change', async (event) => {
    if (schHasDraft()) {
      toast('Сначала сохраните несохранённые изменения графика'); event.target.value = scheduleCity; renderSchAuditNotice(); return;
    }
    scheduleCity = event.target.value;
    document.getElementById('schEditCity').value = 'keep';
    schSelected.clear(); schLastPick = null;
    await loadAllSchedules();
  });

  function schHasDraft() {
    return schSaving || [...scheduleByMaster.values()].some(days => [...days.values()].some(row => row.dirty));
  }

  async function initScheduleView() {
    if (!cachedMasters.length) await loadMasters();
    if (cachedMasters.length === 0) {
      els.schGrid.innerHTML = '<div class="empty">Сначала добавь хотя бы одного сотрудника в разделе «Сотрудники».</div>';
      return;
    }
    if (!scheduleMonth) scheduleMonth = todayLocalISO().slice(0, 7);
    refreshSchHistoryStaff();
    updateScheduleMonthLabels();
    void loadSchHistory();
    if (els.schMastersCount) els.schMastersCount.textContent = String(cachedMasters.filter((m) => m.is_active).length);
    if (!schHasDraft()) await loadAllSchedules();
  }

  function updateScheduleMonthLabels() {
    if (!els.schMonthLabel) return;
    const [y, m] = scheduleMonth.split('-').map(Number);
    els.schMonthLabel.textContent = `${MONTHS_RU[m - 1]} ${y}`;
    const prevM = m === 1 ? 12 : m - 1;
    const nextM = m === 12 ? 1 : m + 1;
    if (els.schPrevMonthLabel) els.schPrevMonthLabel.textContent = MONTHS_RU[prevM - 1];
    if (els.schNextMonthLabel) els.schNextMonthLabel.textContent = MONTHS_RU[nextM - 1];
  }

  async function loadAllSchedules() {
    const masters = cachedMasters.filter(m => m.is_active);
    const { from, to } = monthRange(scheduleMonth);
    scheduleByMaster = new Map();
    scheduleLoadErrors = new Set();
    const loading = scheduleByMaster;
    // Город — фильтр отображения. Отфильтрованный запрос сделал бы дни другого
    // города и старые дни без города похожими на отсутствующие строки.
    const results = await Promise.all(masters.map(async m => {
      const { ok, data } = await apiCall('GET', `/api/salons/schedule/${encodeURIComponent(m.id)}?from=${from}&to=${to}`);
      return [m.id, ok && Array.isArray(data?.items) ? data.items : null];
    }));
    if (loading !== scheduleByMaster) return;
    for (const [id, rows] of results) {
      if (!rows) { scheduleLoadErrors.add(id); continue; }
      const dayMap = new Map();
      for (const it of rows) {
        dayMap.set(it.work_date, {
          work_date: it.work_date,
          expected: { city: it.city ?? null, is_day_off: !!it.is_day_off,
            start_time: it.start_time || null, end_time: it.end_time || null },
          city: it.city ?? null,
          start_time: it.start_time ? it.start_time.slice(0, 5) : '',
          end_time: it.end_time ? it.end_time.slice(0, 5) : '',
          is_day_off: !!it.is_day_off,
          saved: true,
          dirty: false,
        });
      }
      scheduleByMaster.set(id, dayMap);
    }
    await loadAssistantAssignments(from, to, loading);
    if (loading !== scheduleByMaster) return;
    renderSchedule();
  }

  // ===== Ассистенты: кто к кому прикреплён в конкретный день =====
  // Ключ `${assistantId}|${iso}` → masterId врача. Ассистент выходит не «в
  // клинику», а к конкретному врачу, и завтра это может быть другой врач.
  let assistantByDay = new Map();

  const assistKey = (assistantId, iso) => `${assistantId}|${iso}`;

  async function loadAssistantAssignments(from, to, loading) {
    const { ok, data } = await apiCall('GET', `/api/salons/schedule/assistants/all?from=${from}&to=${to}${scheduleCity ? `&city=${encodeURIComponent(scheduleCity)}` : ''}`);
    if (loading !== scheduleByMaster) return;
    assistantByDay = new Map();
    if (!ok) return;
    (data?.items || []).forEach((it) => {
      assistantByDay.set(assistKey(it.assistant_id, it.work_date), it.master_id);
    });
  }

  // Врачи, к которым имеет смысл прикреплять: те, кто реально ведёт приём.
  function assistTargets(excludeId) {
    return cachedMasters.filter((m) => m.is_active && m.provides_services !== false && m.id !== excludeId);
  }

  // Обратная сторона: кто ассистирует этому врачу в этот день. Хранение идёт
  // по ассистенту (у него в день один врач), а спрашивают чаще наоборот.
  function assistantsOf(masterId, iso) {
    const out = [];
    assistantByDay.forEach((doctorId, key) => {
      if (doctorId !== masterId) return;
      const [aid, day] = key.split('|');
      if (day === iso) out.push(aid);
    });
    return out;
  }

  // Кандидаты в ассистенты врача: все активные, кроме него самого. Тех, кто не
  // оказывает услуги, показываем первыми — обычно ассистируют именно они.
  function assistCandidates(doctorId) {
    return cachedMasters
      .filter((m) => m.is_active && m.id !== doctorId)
      .sort((a, b) => (a.provides_services === false ? 0 : 1) - (b.provides_services === false ? 0 : 1)
        || (a.display_name || '').localeCompare(b.display_name || '', 'ru'));
  }

  function masterShortName(id) {
    const m = cachedMasters.find((x) => x.id === id);
    if (!m) return '';
    // В ячейке графика помещается только фамилия — имя обрезаем.
    return (m.display_name || '').trim().split(/\s+/)[0] || '';
  }

  function renderSchedule() {
    renderSchAuditNotice();
    schRenderMasterFilter();
    const masters = schCityMasters().filter(m => schIsMasterSelected(m.id));
    if (masters.length === 0) {
      els.schGrid.innerHTML = `<div class="empty">${scheduleCity ? 'Нет выбранных сотрудников для этого города.' : 'Нет выбранных активных сотрудников.'}</div>`;
      renderSchEditPanel();
      renderSchedulePreview();
      return;
    }
    const { y, m, days } = monthRange(scheduleMonth);
    const today = todayLocalISO();

    const dayCellW = 76;
    const masterCellW = 64;

    const grid = document.createElement('div');
    grid.className = 'sch-hgrid';
    grid.style.gridTemplateColumns = `${masterCellW}px repeat(${days}, ${dayCellW}px)`;
    grid.style.gridTemplateRows = `56px repeat(${masters.length}, 64px)`;

    // Top-left corner
    const corner = document.createElement('div');
    corner.className = 'sch-corner-cell';
    corner.style.gridRow = '1'; corner.style.gridColumn = '1';
    corner.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9h17M8 3.5v3M16 3.5v3"/></svg>`;
    grid.appendChild(corner);

    // Day headers
    for (let d = 1; d <= days; d++) {
      const dt = new Date(y, m - 1, d);
      const dow = dt.getDay();
      const isWk = dow === 0 || dow === 6;
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const isToday = iso === today;
      const head = document.createElement('div');
      head.className = `sch-day-head ${isWk ? 'weekend' : ''} ${isToday ? 'today' : ''}`;
      head.style.gridRow = '1';
      head.style.gridColumn = String(d + 1);
      head.innerHTML = `<div class="sch-day-num">${d}</div><div class="sch-day-dow">${WEEKDAYS_RU[dow].toLowerCase()}</div>`;
      head.title = 'Выделить весь день у всех сотрудников';
      head.addEventListener('click', () => {
        const rows = masters.filter(mm => schDayEditable(mm.id, iso));
        const allOn = rows.every((mm) => schSelected.has(schKey(mm.id, iso)));
        rows.forEach((mm) => {
          if (allOn) schSelected.delete(schKey(mm.id, iso));
          else schSelected.add(schKey(mm.id, iso));
        });
        renderSchedule();
      });
      grid.appendChild(head);
    }

    // Master rows
    masters.forEach((mst, rowIdx) => {
      // master cell (left col)
      const mc = document.createElement('div');
      mc.className = 'sch-master-cell';
      mc.style.gridRow = String(rowIdx + 2);
      mc.style.gridColumn = '1';
      const initials = (mst.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
      mc.innerHTML = mst.avatar_url
        ? `<div class="sch-master-avatar" style="background-image:url('${mst.avatar_url}');background-size:cover;background-position:center"></div>`
        : `<div class="sch-master-avatar" style="background:${stringToColor(mst.id)}">${escapeHtml(initials || '?')}</div>`;
      mc.title = `${mst.display_name || ''} — выделить весь месяц сотрудника`;
      mc.addEventListener('click', () => {
        const { days: dCount } = monthRange(scheduleMonth);
        const isoOf = (dd) => `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        const eligible = Array.from({ length: dCount }, (_, i) => i + 1).filter(dd => schDayEditable(mst.id, isoOf(dd)));
        const allOn = eligible.every(dd => schSelected.has(schKey(mst.id, isoOf(dd))));
        for (const dd of eligible) {
          if (allOn) schSelected.delete(schKey(mst.id, isoOf(dd)));
          else schSelected.add(schKey(mst.id, isoOf(dd)));
        }
        renderSchedule();
      });
      grid.appendChild(mc);

      const dayMap = scheduleByMaster.get(mst.id) || new Map();
      for (let d = 1; d <= days; d++) {
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const dt = new Date(y, m - 1, d);
        const dow = dt.getDay();
        const isWk = dow === 0 || dow === 6;
        const isToday = iso === today;
        const it = dayMap.get(iso);

        const cell = document.createElement('div');
        cell.dataset.iso = iso;
        cell.dataset.masterId = mst.id;
        const editable = schDayEditable(mst.id, iso);
        const status = !scheduleByMaster.has(mst.id) ? 'Не загружено'
          : !editable ? hasKnownCity(it) ? 'Другой город' : 'Без города' : shiftSummary(it);
        cell.dataset.city = editable ? it?.city || '' : '';
        cell.title = status;
        if (!editable) cell.setAttribute('aria-disabled', 'true');
        const cls = ['sch-cell'];
        if (isWk) cls.push('weekend');
        if (isToday) cls.push('today');
        if (it && it.dirty) cls.push('dirty');
        if (it && it.is_day_off) cls.push('is-off');
        if (!it || (!it.is_day_off && !it.start_time)) cls.push('empty');
        cell.className = cls.join(' ');
        cell.style.gridRow = String(rowIdx + 2);
        cell.style.gridColumn = String(d + 1);
        if (schSelected.has(schKey(mst.id, iso))) cell.classList.add('is-selected');

        if (editable && it?.is_day_off) {
          cell.innerHTML = '<span class="sch-off-mark" aria-hidden="true">—</span>';
        } else if (editable && it && shiftTime(it.start_time) && shiftTime(it.end_time) && it.start_time < it.end_time) {
          cell.innerHTML = `<div>${escapeHtml(it.start_time)}</div><div>${escapeHtml(it.end_time)}</div>`;
        }

        // Подробности оставляем в подсказке и редакторе, чтобы часы не терялись в ячейке.
        const details = [status];
        if (editable && !it?.is_day_off) {
          const doctor = cachedMasters.find(m => m.id === assistantByDay.get(assistKey(mst.id, iso)));
          const helpers = assistantsOf(mst.id, iso).map(id => cachedMasters.find(m => m.id === id)?.display_name).filter(Boolean);
          if (doctor?.display_name) details.push(`Ассистирует: ${doctor.display_name}`);
          if (helpers.length) details.push(`Ассистируют: ${helpers.join(', ')}`);
        }
        cell.title = details.join(' · ');
        cell.setAttribute('aria-label', cell.title);

        cell.addEventListener('click', (e) => {
          if (!schDayEditable(mst.id, iso)) return;
          const key = schKey(mst.id, iso);
          if (e.shiftKey && schLastPick && schLastPick.mid === mst.id) {
            // диапазон дней внутри строки сотрудника
            const [a, b] = [schLastPick.day, d].sort((x, y) => x - y);
            for (let dd = a; dd <= b; dd++) {
              const day = `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
              if (schDayEditable(mst.id, day)) schSelected.add(schKey(mst.id, day));
            }
          } else if (schSelected.has(key)) {
            schSelected.delete(key);
          } else {
            schSelected.add(key);
          }
          schLastPick = { mid: mst.id, day: d };
          renderSchedule();
        });

        grid.appendChild(cell);
      }
    });

    // Перерисовка идёт на каждый клик по ячейке, и сетка при этом создаётся
    // заново — вместе с ней терялась прокрутка: при выборе 13–14 числа экран
    // отбрасывало к началу месяца. Снимаем позицию со старой сетки и ставим
    // на новую. Прокрутка живёт на самой сетке, а не на обёртке, потому что от
    // неё же считаются sticky у шапки и у колонки сотрудников.
    const prevGrid = els.schGrid.querySelector('.sch-hgrid');
    const keepLeft = prevGrid ? prevGrid.scrollLeft : 0;
    const keepTop = prevGrid ? prevGrid.scrollTop : 0;
    els.schGrid.innerHTML = '';
    els.schGrid.appendChild(grid);
    grid.scrollLeft = keepLeft;
    grid.scrollTop = keepTop;
    updateSaveBtn();
    renderSchEditPanel();
    renderSchedulePreview();
  }

  // DIKIDI-style mini-preview: следующие 6 дней × все мастера
  function renderSchedulePreview() {
    const root = document.getElementById('schPreview');
    if (!root) return;
    const masters = schCityMasters().filter(m => schIsMasterSelected(m.id)).slice(0, 6);
    if (masters.length === 0) { root.innerHTML = ''; return; }

    // Берём ближайшие 6 дней начиная с завтра
    const today = new Date(todayLocalISO() + 'T00:00:00');
    const days = [];
    for (let i = 1; i <= 6; i++) {
      const d = new Date(today); d.setDate(d.getDate() + i);
      days.push({
        iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        num: d.getDate(),
        dow: d.getDay(),
        weekend: d.getDay() === 0 || d.getDay() === 6,
      });
    }

    let html = '<div class="sch-preview-grid">';
    // header row
    html += '<div class="spc-corner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9h17M8 3.5v3M16 3.5v3"/></svg></div>';
    days.forEach((d) => {
      html += `<div class="spc${d.weekend ? ' weekend' : ''}"><div class="spc-num">${d.num}</div><div class="spc-dow">${WEEKDAYS_RU[d.dow].toLowerCase()}</div></div>`;
    });
    // master rows
    masters.forEach((m) => {
      const initials = (m.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
      html += `<div class="spm"><div class="spm-avatar" style="background:${stringToColor(m.id)}">${escapeHtml(initials || '?')}</div></div>`;
      const dayMap = scheduleByMaster.get(m.id) || new Map();
      days.forEach((d) => {
        const it = dayMap.get(d.iso);
        const cls = ['spcell'];
        if (d.weekend) cls.push('weekend');
        if (it && it.is_day_off) cls.push('is-off');
        if (!it || (!it.is_day_off && !it.start_time)) cls.push('empty');
        let inner = '';
        if (!schDayEditable(m.id, d.iso)) inner = '';
        else if (it && it.is_day_off) {
          inner = '<span class="sch-off-mark">—</span>';
        } else if (it && it.start_time && it.end_time) {
          inner = `<div>${escapeHtml(it.start_time)}</div><div>${escapeHtml(it.end_time)}</div>`;
        }
        html += `<div class="${cls.join(' ')}">${inner}</div>`;
      });
    });
    html += '</div>';
    root.innerHTML = html;
  }

  function updateSaveBtn() {
    if (!els.schSave) return;
    let dirtyCount = 0;
    scheduleByMaster.forEach((dayMap) => {
      dayMap.forEach((it) => { if (it.dirty) dirtyCount++; });
    });
    els.schSave.textContent = dirtyCount > 0 ? `Сохранить (${dirtyCount})` : 'Сохранено';
    els.schSave.disabled = dirtyCount === 0;
    els.schSave.title = dirtyCount > 0
      ? 'Эти дни не записались — повторить отправку'
      : 'Изменения сохраняются сразу при применении';
  }

  function defaultShiftCity(mid) {
    const cities = cachedMasters.find(m => m.id === mid)?.work_cities;
    return scheduleCity || (cities?.length === 1 ? cities[0] : null);
  }

  async function applyTemplate() {
    const { y, m, days } = monthRange(scheduleMonth);
    const masters = schCityMasters();
    const isoOf = (d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isEmpty = (mid, iso) => scheduleByMaster.has(mid) && !scheduleLoadErrors.has(mid) && !scheduleByMaster.get(mid).has(iso);

    // Считаем до правки: шаблон бьёт по всем активным сотрудникам за месяц и
    // теперь уходит на сервер сразу, без отдельного «Сохранить», — поэтому
    // спрашиваем, а не молча пишем месяц графика на всю команду.
    let touched = 0;
    masters.forEach((mst) => {
      for (let d = 1; d <= days; d++) if (isEmpty(mst.id, isoOf(d))) touched++;
    });
    if (touched === 0) {
      toast('Нет пустых дней для шаблона.');
      return;
    }
    if (schSaving) return;
    const source = scheduleByMaster;
    const defaults = new Map(masters.map(mst => [mst.id, defaultShiftCity(mst.id)]));
    if (masters.some(mst => !defaults.get(mst.id) && Array.from({ length: days }, (_, i) => isoOf(i+1))
      .some(iso => isEmpty(mst.id, iso)))) {
      toast('Выберите город графика: не у всех сотрудников указан один город работы.');
      return;
    }
    const ok = await confirmInline(els.schApplyTemplate,
      `Поставить 10:00–20:00 на ${touched} пустых дней у активных сотрудников ${scheduleCity ? `города ${scheduleCity} ` : ''}`
      + `(${masters.length}) за ${MONTHS_RU[m - 1].toLowerCase()}?\n\nИзменения сохранятся сразу.`,
    );
    if (!ok || source !== scheduleByMaster || schSaving) return;

    masters.forEach((mst) => {
      const dayMap = scheduleByMaster.get(mst.id) || new Map();
      for (let d = 1; d <= days; d++) {
        const iso = isoOf(d);
        if (!isEmpty(mst.id, iso)) continue;
        dayMap.set(iso, { work_date: iso, city: defaults.get(mst.id), cityChanged: true, start_time: '10:00', end_time: '20:00', is_day_off: false, saved: false, dirty: true });
      }
      if (scheduleByMaster.has(mst.id)) scheduleByMaster.set(mst.id, dayMap);
    });
    renderSchedule();
    void saveSchedule();
  }

  // Сохраняет все несохранённые (dirty) дни. Вызывается сразу после
  // «Применить изменения» / «Сделать дни нерабочими» / «Шаблон 10–20» —
  // отдельного шага «не забудь нажать Сохранить» больше нет. Кнопка в тулбаре
  // остаётся только для повтора того, что не ушло с первого раза.
  //
  // Два «Применить» подряд теперь обычное дело, поэтому запуски не
  // накладываются: пока идёт сохранение, следующий вызов не стартует второй
  // круг PUT-ов с той же пачкой, а ставится в очередь — иначе правка, сделанная
  // во время запроса, осталась бы висеть несохранённой.
  let schSaving = false;
  let schSaveQueued = false;

  async function saveSchedule() {
    if (schSaving) { schSaveQueued = true; return; }
    schSaving = true;
    try {
      do {
        schSaveQueued = false;
        await saveScheduleOnce();
      } while (schSaveQueued);
    } finally {
      schSaving = false;
    }
  }

  function showSchSaveError(message) {
    const root = document.getElementById('schSaveErrors');
    const line = document.createElement('div');
    line.textContent = message;
    root.hidden = false;
    root.appendChild(line);
  }

  async function saveScheduleOnce() {
    const errorBox = document.getElementById('schSaveErrors');
    errorBox.replaceChildren();
    errorBox.hidden = true;
    let savedDays = 0;
    // Правки, которые сервер не принял: их надо вернуть на экран после
    // перезагрузки, иначе loadAllSchedules перетрёт их серверным состоянием
    // и работа человека молча исчезнет.
    const failedMasters = new Map();
    const source = scheduleByMaster;
    const month = scheduleMonth;

    for (const [masterId, dayMap] of scheduleByMaster.entries()) {
      if (source !== scheduleByMaster || month !== scheduleMonth) return;
      const items = [];
      const pending = [];
      dayMap.forEach((it, iso) => {
        if (!it.dirty) return;
        const obj = { work_date: it.work_date, expected: it.expected ?? null, is_day_off: it.is_day_off, ...(it.cityChanged ? { city: it.city ?? null } : {}) };
        if (!it.is_day_off) {
          obj.start_time = it.start_time;
          obj.end_time = it.end_time;
        }
        if (obj.is_day_off || (obj.start_time && obj.end_time)) {
          items.push(obj);
          pending.push([iso, it]);
        }
      });
      if (items.length === 0) continue;
      const { ok, data, status } = await apiCall('PUT', `/api/salons/schedule/${masterId}`, { items });
      if (source !== scheduleByMaster || month !== scheduleMonth) return;
      if (!ok) {
        const who = cachedMasters.find((x) => x.id === masterId)?.display_name || masterId;
        const conflict = data?.code === 'SCHEDULE_BOOKING_CONFLICT';
        const serverDetail = conflict ? (data?.error || data?.message || '') : '';
        const explanation = conflict ? 'Проверьте записи в журнале на указанные даты. Согласуйте перенос или закройте прошедшие записи вручную, затем повторите.'
          : data?.code === 'SCHEDULE_CHANGED' ? 'График изменился. Сверьте его с актуальными данными и заново внесите правки.'
          : status === 403 ? 'Нет права менять график. Обратитесь к администратору.'
          : !status || status >= 500 ? 'Нет ответа о сохранении. Сверьте график перед повтором.'
          : 'Проверьте город и время смены, затем повторите.';
        showSchSaveError(`${who} — ${serverDetail || items.map(item => item.work_date).join(', ')}. ${explanation}`);
        failedMasters.set(masterId, new Map(pending));
        continue;
      }
      const dates = items.map(it => it.work_date).sort();
      const verified = await apiCall('GET', `/api/salons/schedule/${masterId}?from=${dates[0]}&to=${dates.at(-1)}`);
      if (source !== scheduleByMaster || month !== scheduleMonth) return;
      if (!verified.ok || !Array.isArray(verified.data?.items) || !items.every(item => {
        const row = verified.data.items.find(it => it.work_date === item.work_date);
        return row && row.city === item.city && row.is_day_off === item.is_day_off
          && (row.start_time || '').slice(0, 5) === (item.start_time || '')
          && (row.end_time || '').slice(0, 5) === (item.end_time || '');
      })) {
        showSchSaveError('Не удалось подтвердить смену. Проверьте график перед повтором.');
        failedMasters.set(masterId, new Map(pending));
        continue;
      }
      savedDays += items.length;
    }

    // Ничего не ушло — перезагружать нечего, а несохранённое пусть остаётся
    // на экране красным: человек увидит, что именно не записалось.
    if (savedDays === 0 || source !== scheduleByMaster || month !== scheduleMonth) return;

    await loadAllSchedules();
    failedMasters.forEach((entries, mid) => {
      const dayMap = scheduleByMaster.get(mid) || new Map();
      entries.forEach((it, iso) => dayMap.set(iso, { ...it, dirty: true }));
      scheduleByMaster.set(mid, dayMap);
    });
    if (failedMasters.size) renderSchedule();
    toast(`Сохранено дней: ${savedDays}`);
  }

  // Панель правки выделенных дней (правый столбец раздела)
  function renderSchEditPanel() {
    const panel = document.getElementById('schEditPanel');
    const hint = document.getElementById('schHint');
    const cnt = document.getElementById('schSelCount');
    if (!panel || !hint) return;
    const n = schSelected.size;
    panel.hidden = n === 0;
    hint.hidden = n > 0;
    if (cnt) cnt.textContent = String(n);
    renderSchAssistBlock();
  }

  // Прикрепление работает только для одного сотрудника за раз: «ассистирует
  // такому-то» — свойство пары, и на выделении из нескольких строк непонятно,
  // кого к кому цеплять.
  function schSelectedStaffId() {
    const ids = new Set([...schSelected].map((k) => k.split('|')[0]));
    return ids.size === 1 ? [...ids][0] : null;
  }

  // Сторону пары определяет тот, чьи дни выделили. Врач сам не ассистирует —
  // у его строки спрашиваем обратное: кто помогает ему в эти дни.
  function schSelectionIsDoctor() {
    const id = schSelectedStaffId();
    const m = cachedMasters.find((x) => x.id === id);
    return !!m && m.provides_services !== false;
  }

  function renderSchAssistBlock() {
    const box = document.getElementById('schAssistBlock');
    if (!box) return;
    const staffId = schSelectedStaffId();
    if (!staffId || !schSelected.size) { box.hidden = true; return; }
    box.hidden = false;

    const dates = [...schSelected].map((k) => k.split('|')[1]).sort();
    const isDoctor = schSelectionIsDoctor();
    const sel = document.getElementById('schAssistMaster');
    const labelEl = document.getElementById('schAssistLabel');
    const nameEl = document.getElementById('schAssistWho');
    const who = cachedMasters.find((m) => m.id === staffId);
    if (nameEl) nameEl.textContent = who?.display_name || '';

    // Текущее значение показываем, только если на всех выбранных днях оно одно
    // и то же: иначе селект соврал бы про часть дней.
    let current;
    if (isDoctor) {
      const perDay = dates.map((iso) => assistantsOf(staffId, iso).sort().join(','));
      current = new Set(perDay).size === 1 ? (perDay[0].split(',')[0] || '') : '';
    } else {
      const perDay = dates.map((iso) => assistantByDay.get(assistKey(staffId, iso)) || '');
      current = new Set(perDay).size === 1 ? perDay[0] : '';
    }

    if (labelEl) labelEl.textContent = isDoctor ? 'Кто ассистирует' : 'Кому ассистирует';
    const options = isDoctor ? assistCandidates(staffId) : assistTargets(staffId);
    sel.innerHTML = `<option value="">${isDoctor ? '— никого —' : '— не прикреплён —'}</option>`
      + options
        .map((m) => `<option value="${escapeHtml(m.id)}"${m.id === current ? ' selected' : ''}>${escapeHtml(m.display_name)}</option>`)
        .join('');
  }

  document.getElementById('schAssistApply')?.addEventListener('click', async () => {
    const staffId = schSelectedStaffId();
    if (!staffId) { toast('Выделите дни одного сотрудника'); return; }
    const pairId = document.getElementById('schAssistMaster').value || null;
    const isDoctor = schSelectionIsDoctor();
    const assistantId = isDoctor ? pairId : staffId;
    const masterId = isDoctor ? staffId : pairId;
    if ([...schSelected].some(key => !schDayEditable(...key.split('|')))) return;
    const items = [...schSelected].map((k) => ({
      work_date: k.split('|')[1],
      ...(scheduleCity ? { city: scheduleCity } : {}),
      assistant_id: assistantId,
      master_id: masterId,
    }));
    const { ok, data, status } = await apiCall('PUT', '/api/salons/schedule/assistants/all', { items });
    if (!ok) { toast(`Не удалось сохранить: ${data?.error || status}`); return; }
    toast(pairId
      ? `Прикреплён на ${items.length} дн. — дни отмечены рабочими`
      : `Открепление на ${items.length} дн.`);
    schSelected.clear();
    schLastPick = null;
    // Прикрепление ставит ассистенту смену на сервере, поэтому перечитываем
    // график целиком: локальным патчем ячейки остались бы пустыми.
    await loadAllSchedules();
  });

  // Применить к выделенным дням: либо рабочее время, либо выходной.
  function schApplyToSelection(patch) {
    if (!schSelected.size) return;
    if (schSaving) { toast('Дождитесь сохранения графика.'); return; }
    const selectedCity = document.getElementById('schEditCity').value;
    const planned = [];
    for (const key of schSelected) {
      const [mid, iso] = key.split('|');
      if (!schDayEditable(mid, iso)) return;
      const dayMap = scheduleByMaster.get(mid) || new Map();
      const prev = dayMap.get(iso) || { work_date: iso, saved: false };
      const savedWorkday = prev.saved && prev.expected?.is_day_off === false && !prev.is_day_off;
      const keepUnknown = selectedCity === 'keep' && savedWorkday && prev.expected.city === null && prev.city === null;
      const city = selectedCity === 'keep'
        ? prev.city || (patch.is_day_off || keepUnknown ? null : defaultShiftCity(mid))
        : selectedCity || null;
      if (!patch.is_day_off && !city && !keepUnknown && !(savedWorkday && prev.city && selectedCity === '')) {
        toast('Выберите город смены: Москва или Каспийск.');
        document.getElementById('schEditCity').focus();
        return;
      }
      if (city && scheduleCity && city !== scheduleCity) {
        toast('Город смены отличается от фильтра. Выберите «Все города».');
        return;
      }
      if (city && prev.city && prev.city !== city) {
        toast('У смены уже другой город. Чтобы заменить его, сначала выберите «Очистить город».');
        return;
      }
      planned.push({ mid, iso, item: { ...prev, ...patch, city, cityChanged: true, dirty: true } });
    }
    // Не применяем даже часть выделения до проверки всех дней.
    for (const { mid, iso, item } of planned) {
      if (!scheduleByMaster.has(mid)) scheduleByMaster.set(mid, new Map());
      scheduleByMaster.get(mid).set(iso, item);
    }
    schSelected.clear();
    schLastPick = null;
    renderSchedule();
    void saveSchedule();
  }

  document.getElementById('schSelClear')?.addEventListener('click', () => {
    schSelected.clear(); schLastPick = null; renderSchedule();
  });
  document.getElementById('schApplyTime')?.addEventListener('click', () => {
    const from = document.getElementById('schTimeFrom').value;
    const to = document.getElementById('schTimeTo').value;
    if (!from || !to) { toast('Укажите время начала и конца'); return; }
    if (from >= to) { toast('Время конца должно быть позже начала'); return; }
    schApplyToSelection({ start_time: from, end_time: to, is_day_off: false });
  });
  document.getElementById('schMarkOff')?.addEventListener('click', () => {
    schApplyToSelection({ start_time: '', end_time: '', is_day_off: true });
  });

  els.schApplyTemplate?.addEventListener('click', applyTemplate);
  els.schSave?.addEventListener('click', saveSchedule);
  els.schPrevMonth?.addEventListener('click', () => {
    if (schHasDraft()) {
      toast('Сначала сохраните изменения графика или обновите страницу, чтобы их отбросить.'); return;
    }
    const [y, m] = scheduleMonth.split('-').map(Number);
    const nm = m === 1 ? 12 : m - 1;
    const ny = m === 1 ? y - 1 : y;
    scheduleMonth = `${ny}-${String(nm).padStart(2, '0')}`;
    updateScheduleMonthLabels();
    schSelected.clear(); schLastPick = null;
    document.getElementById('schSaveErrors').hidden = true;
    void loadSchHistory();
    void loadAllSchedules();
  });
  els.schNextMonth?.addEventListener('click', () => {
    if (schHasDraft()) {
      toast('Сначала сохраните изменения графика или обновите страницу, чтобы их отбросить.'); return;
    }
    const [y, m] = scheduleMonth.split('-').map(Number);
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? y + 1 : y;
    scheduleMonth = `${ny}-${String(nm).padStart(2, '0')}`;
    updateScheduleMonthLabels();
    schSelected.clear(); schLastPick = null;
    document.getElementById('schSaveErrors').hidden = true;
    void loadSchHistory();
    void loadAllSchedules();
  });
  els.schAddMaster?.addEventListener('click', () => toast('Добавь сотрудника в разделе «Сотрудники».'));

  // ===== Телефония =====
  // Журнал зеркалится в нашей базе, поэтому фильтры и листание идут к своему
  // сервису, а не в ВАТС: список открывается и когда АТС недоступна.
  const telState = { period: 'week', offset: 0, limit: 50, items: [], loading: false };

  const telPad = (n) => String(n).padStart(2, '0');

  function telFmtWhen(iso) {
    const d = new Date(iso);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    const time = `${telPad(d.getHours())}:${telPad(d.getMinutes())}`;
    return sameDay ? time : `${d.getDate()} ${MONTHS_RU_SHORT[d.getMonth()]}, ${time}`;
  }

  function telFmtDur(sec) {
    const s = Math.max(0, Number(sec) || 0);
    return `${Math.floor(s / 60)}:${telPad(s % 60)}`;
  }

  // Границы периода. Готовые периоды — от полуночи по локальному времени,
  // а не «минус 24 часа»: «Сегодня» в 9 утра должно показывать утро, а не
  // вчерашний вечер. Свой период — включительно по обе даты.
  function telRange() {
    const now = new Date();
    const midnight = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
    let from = midnight(now);
    let to = now;
    switch (telState.period) {
      case 'today': break;
      case 'yesterday':
        from.setDate(from.getDate() - 1);
        to = midnight(now);
        break;
      case 'week': from.setDate(from.getDate() - 6); break;
      case 'month': from.setDate(from.getDate() - 29); break;
      case 'thismonth': from.setDate(1); break;
      case 'custom': {
        const f = telState.customFrom ? new Date(telState.customFrom + 'T00:00:00') : midnight(now);
        const t = telState.customTo ? new Date(telState.customTo + 'T00:00:00') : midnight(now);
        t.setDate(t.getDate() + 1);
        from = f; to = t;
        break;
      }
      default: from.setDate(from.getDate() - 6);
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }

  function telPeriodLabel() {
    const { from, to } = telRange();
    const f = new Date(from);
    const t = new Date(new Date(to).getTime() - 1);
    const fmt = (d) => `${d.getDate()} ${MONTHS_RU_GENITIVE[d.getMonth()]}`;
    return f.toDateString() === t.toDateString() ? fmt(f) : `${fmt(f)} – ${fmt(t)}`;
  }

  function telQuery() {
    const { from, to } = telRange();
    const p = new URLSearchParams({ from, to, limit: String(telState.limit), offset: String(telState.offset) });
    const dir = document.getElementById('telDirection')?.value;
    const status = document.getElementById('telStatus')?.value;
    const master = document.getElementById('telMaster')?.value;
    const number = document.getElementById('telNumber')?.value?.trim();
    if (dir) p.set('direction', dir);
    if (status) p.set('status', status);
    if (master) p.set('master_id', master);
    if (number) p.set('number', number);
    return p.toString();
  }

  async function loadTelCalls({ reset = false } = {}) {
    if (telState.loading) return;
    telState.loading = true;
    if (reset) { telState.offset = 0; telState.items = []; }
    const { ok, data } = await apiCall('GET', `/api/telephony/calls?${telQuery()}`);
    telState.loading = false;
    if (!ok) { renderTelCalls({ error: true }); return; }
    telState.items = telState.items.concat(data?.items || []);
    telState.totals = data?.totals || null;
    renderTelCalls();
  }

  // Дата строкой-разделителем, а не в каждой строке: за день набегает несколько
  // десятков звонков, и повторять «12 сен» в каждом — шум, за которым теряется
  // время разговора.
  function telDayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    const yest = new Date(); yest.setDate(yest.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Сегодня';
    if (d.toDateString() === yest.toDateString()) return 'Вчера';
    return `${d.getDate()} ${MONTHS_RU_GENITIVE[d.getMonth()]}`;
  }

  function renderTelCalls({ error = false } = {}) {
    const tbody = document.querySelector('#telCallsTable tbody');
    const counter = document.getElementById('telCallsCounter');
    const summary = document.getElementById('telSummary');
    const more = document.getElementById('telMoreBtn');
    if (!tbody) return;

    if (error) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Не удалось загрузить журнал</td></tr>';
      return;
    }
    if (!telState.items.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">За период звонков нет</td></tr>';
      if (more) more.hidden = true;
      if (counter) counter.textContent = '0';
      if (summary) summary.innerHTML = '';
      return;
    }

    const t = telState.totals;
    if (counter) counter.textContent = String(t?.total ?? telState.items.length);
    if (summary && t) {
      const share = t.total ? Math.round((t.missed / t.total) * 100) : 0;
      summary.innerHTML = `
        <div class="tel-metric"><span class="tel-metric-val">${t.total}</span><span class="tel-metric-cap">всего</span></div>
        <div class="tel-metric is-ok"><span class="tel-metric-val">${t.answered}</span><span class="tel-metric-cap">отвечено</span></div>
        <div class="tel-metric ${t.missed ? 'is-miss' : ''}"><span class="tel-metric-val">${t.missed}</span><span class="tel-metric-cap">пропущено${t.missed ? ` · ${share}%` : ''}</span></div>`;
    }

    let lastDay = '';
    const rows = [];
    telState.items.forEach((c) => {
      const day = telDayLabel(c.started_at);
      if (day !== lastDay) {
        lastDay = day;
        rows.push(`<tr class="tel-day"><td colspan="7">${escapeHtml(day)}</td></tr>`);
      }
      const inbound = c.direction === 'inbound';
      const d = new Date(c.started_at);
      const time = `${telPad(d.getHours())}:${telPad(d.getMinutes())}`;
      const missed = c.status === 'missed';

      const name = c.client_name || c.client_name_vats;
      // Отметка администратора «звонил сотрудник» — чтобы звонок с личного
      // телефона мастера не читался как пропущенный клиент.
      const staffTag = c.caller_kind === 'staff' ? '<span class="tel-tag is-staff">сотрудник</span>' : '';
      const clientCell = `${name || staffTag ? `<div class="tel-client-name">${escapeHtml(name || '')}${staffTag}</div>` : ''}`
        + `<div class="tel-client-num">${escapeHtml(c.client_number || '—')}</div>`
        // Линия интересна только у входящих и только как уточнение, куда звонили.
        + (inbound && c.line ? `<div class="tel-client-line">${escapeHtml(c.line)}</div>` : '');

      // Прочерк в «Принял» выглядел как сбой. Объясняем причину прямо в ячейке:
      // у входящих ВАТС не сообщает ответившего, у исходящих номер может быть
      // ещё не привязан к сотруднику.
      let whoCell;
      if (c.handled_by === 'ai') {
        whoCell = '<span class="tel-who is-ai" data-tel-ai title="Разговор вёл AI-оператор — открыть резюме и расшифровку">AI-оператор</span>';
      } else if (c.master_name) {
        whoCell = `<span class="tel-who">${escapeHtml(c.master_name)}</span>`;
      } else if (c.extension) {
        whoCell = `<span class="tel-who is-raw" title="Номер ${escapeHtml(c.extension)} не привязан к сотруднику — вкладка «Номера сотрудников»">номер ${escapeHtml(c.extension)}</span>`;
      } else if (missed) {
        whoCell = '<span class="tel-who is-none">никто не ответил</span>';
      } else {
        whoCell = '<span class="tel-who is-none" title="ВАТС пока не сообщает, кто поднял трубку на входящем">не определён</span>';
      }

      rows.push(`<tr data-tel-call="${escapeHtml(c.id)}" class="${missed ? 'is-missed' : ''}">
        <td class="tel-col-dir"><span class="tel-dir ${inbound ? 'is-in' : 'is-out'}" title="${inbound ? 'Входящий' : 'Исходящий'}">${inbound ? '↙' : '↗'}</span></td>
        <td class="tel-col-time">${time}</td>
        <td>${clientCell}</td>
        <td>${whoCell}</td>
        <td class="text-right tel-dur">${missed ? '<span class="tel-missed-mark">пропущен</span>' : telFmtDur(c.duration_sec)}</td>
        <td>${telOutcome(c)}</td>
        <td class="tel-col-play">${c.has_recording ? '<button type="button" class="tel-play" data-tel-play title="Прослушать запись" aria-label="Прослушать запись">▶</button>' : ''}</td>
      </tr>`);
    });
    tbody.innerHTML = rows.join('');

    if (more) more.hidden = telState.items.length >= (t?.total ?? 0);
  }

  // Итог звонка одной меткой: чем закончилось обращение — записью, заявкой
  // AI-оператора, перезвоном или ничем. Без неё журнал отвечал только на
  // «кто и сколько говорил», а администратору нужно «что с клиентом дальше».
  function telOutcome(c) {
    if (c.booked) return '<span class="tel-out is-booked">записан</span>';
    if (c.handled_by === 'ai') return '<span class="tel-out is-ai">AI-заявка</span>';
    if (c.status === 'missed' && c.direction === 'inbound') {
      if (c.caller_kind === 'staff') return '<span class="tel-out">сотрудник</span>';
      if (c.called_back_at) {
        const min = Math.max(1, Math.round((new Date(c.called_back_at) - new Date(c.started_at)) / 60000));
        const after = min < 60 ? `${min} мин` : (min < 1440 ? `${Math.round(min / 60)} ч` : `${Math.round(min / 1440)} д`);
        return `<span class="tel-out is-late">перезвонили через ${after}</span>`;
      }
      if (c.processed_at) return '<span class="tel-out">обработан</span>';
      return '<span class="tel-out is-miss">не перезвонили</span>';
    }
    return '';
  }

  function telDelta(cur, prev, { lowerIsBetter = false, pct = true } = {}) {
    if (prev == null || !Number.isFinite(prev)) return '';
    const diff = cur - prev;
    if (!diff) return '<span class="tel-kpi-delta">как раньше</span>';
    const good = lowerIsBetter ? diff < 0 : diff > 0;
    const val = pct && prev ? `${diff > 0 ? '+' : '−'}${Math.abs(Math.round(diff / prev * 100))}%`
      : `${diff > 0 ? '+' : '−'}${Math.abs(diff)}`;
    return `<span class="tel-kpi-delta ${good ? 'is-good' : 'is-bad'}" title="к прошлому периоду той же длины">${val}</span>`;
  }

  function telAgo(iso) {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 60) return `${Math.max(1, min)} мин`;
    if (min < 1440) return `${Math.floor(min / 60)} ч ${telPad(min % 60)} мин`;
    return `${Math.floor(min / 1440)} д`;
  }

  let telStatsSeq = 0;
  async function loadTelStats() {
    const kpis = document.getElementById('telKpis');
    if (!kpis) return;
    const seq = ++telStatsSeq;
    const { from, to } = telRange();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
    const r = await apiCall('GET', `/api/telephony/stats?${new URLSearchParams({ from, to, tz })}`);
    if (seq !== telStatsSeq) return; // пока грузили, выбрали другой период
    if (!r.ok) {
      kpis.innerHTML = '<div class="hint">Сводка недоступна — журнал ниже работает.</div>';
      return;
    }
    renderTelStats(r.data || {});
  }

  function renderTelStats(d) {
    const t = d.totals || {};
    const p = d.prev || {};
    const missShare = t.total ? Math.round(t.missed / t.total * 100) : 0;
    const waiting = (d.callbacks || []).length;
    const overHour = (d.callbacks || []).filter((c) => Date.now() - new Date(c.last_at) > 3600e3).length;
    const conv = t.total ? Math.round(t.booked / t.total * 100) : 0;
    const prevConv = p.total ? Math.round(p.booked / p.total * 100) : null;
    const kpi = (label, value, delta, note, cls = '') => `
      <div class="tel-kpi ${cls}">
        <div class="tel-kpi-label">${label}</div>
        <div class="tel-kpi-row"><span class="tel-kpi-val">${value}</span>${delta}</div>
        <div class="tel-kpi-note">${note}</div>
      </div>`;
    document.getElementById('telKpis').innerHTML = [
      kpi('Всего звонков', t.total ?? 0, telDelta(t.total, p.total), `${t.inbound ?? 0} входящих · ${t.outbound ?? 0} исходящих`),
      kpi('Пропущено', t.missed ?? 0, `<span class="tel-kpi-delta ${missShare > 10 ? 'is-bad' : ''}">${missShare}%</span>`,
        `из них перезвонили ${t.called_back ?? 0}`, t.missed ? 'is-miss' : ''),
      kpi('Ждут перезвона', waiting, overHour ? `<span class="tel-kpi-delta is-bad">дольше часа: ${overHour}</span>` : '',
        waiting ? 'список ниже' : 'всем перезвонили', waiting ? 'is-miss' : ''),
      kpi('Средний разговор', telFmtDur(t.avg_talk_sec), telDelta(t.avg_talk_sec, p.avg_talk_sec, { pct: false }).replace(/([+−])(\d+)/, '$1$2 с'),
        'по отвеченным звонкам'),
      kpi('AI-оператор', t.ai ?? 0, telDelta(t.ai, p.ai), 'принял, когда линия занята'),
      kpi('Звонок → запись', `${conv}%`, prevConv == null ? '' : telDelta(conv, prevConv, { pct: false }).replace(/([+−]\d+)/, '$1 п.'),
        `${t.booked ?? 0} записей в течение суток`),
    ].join('');

    // Кому перезвонить
    const cbBox = document.getElementById('telCallbacks');
    const cbCounter = document.getElementById('telCallbacksCounter');
    if (cbCounter) cbCounter.textContent = String(waiting);
    if (cbBox) {
      cbBox.innerHTML = waiting ? d.callbacks.map((c) => {
        const longWait = Date.now() - new Date(c.last_at) > 3600e3;
        const name = c.client_name || 'Новый номер';
        const info = [
          c.attempts > 1 ? `звонил ${c.attempts} раза` : 'звонил 1 раз',
          c.handled_by === 'ai' ? 'говорил с AI-оператором' : '',
          `последний — ${telFmtWhen(c.last_at)}`,
        ].filter(Boolean).join(' · ');
        return `<div class="tel-cb" data-call="${escapeHtml(c.call_id)}">
          <span class="tel-cb-ico" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/><path d="M16 3l5 5M21 3l-5 5"/></svg>
          </span>
          <div class="tel-cb-main">
            <div class="tel-cb-name">${escapeHtml(name)} <span>${escapeHtml(c.client_number || '')}</span></div>
            <div class="tel-cb-info">${escapeHtml(info)}</div>
          </div>
          <div class="tel-cb-wait ${longWait ? 'is-long' : ''}">ждёт ${escapeHtml(telAgo(c.last_at))}</div>
          <a class="btn-primary btn-sm" href="tel:${escapeHtml(c.client_number || '')}">Позвонить</a>
          <button type="button" class="btn-ghost btn-sm" data-tel-cb-done title="Убрать из списка: вопрос решён другим путём">Готово</button>
        </div>`;
      }).join('') : '<div class="empty">Всем перезвонили — пропущенных без ответа нет.</div>';
    }

    // Нагрузка по часам: только рабочие часы, где были звонки, плюс
    // соседние, чтобы график не прыгал от периода к периоду.
    const hoursBox = document.getElementById('telHours');
    const note = document.getElementById('telHoursNote');
    const hours = d.hours || [];
    if (hoursBox) {
      if (!hours.length) {
        hoursBox.innerHTML = '<div class="empty">За период входящих нет</div>';
        if (note) note.hidden = true;
      } else {
        const lo = Math.min(9, ...hours.map((h) => h.hour));
        const hi = Math.max(20, ...hours.map((h) => h.hour));
        const by = new Map(hours.map((h) => [h.hour, h]));
        const max = Math.max(1, ...hours.map((h) => h.answered + h.missed));
        const bars = [];
        for (let h = lo; h <= hi; h++) {
          const v = by.get(h) || { answered: 0, missed: 0 };
          const okH = Math.round(v.answered / max * 100);
          const missH = Math.round(v.missed / max * 100);
          bars.push(`<div class="tel-hour" title="${h}:00–${h + 1}:00 · отвечено ${v.answered}, пропущено ${v.missed}">
            <div class="tel-hour-bar"><span class="is-miss" style="height:${missH}%"></span><span class="is-ok" style="height:${okH}%"></span></div>
            <div class="tel-hour-lbl">${h}</div></div>`);
        }
        hoursBox.innerHTML = bars.join('');
        // Вывод словами: график показывает «когда», подпись — «что с этим делать».
        const worst = hours.slice().sort((a, b) => b.missed - a.missed)[0];
        if (note) {
          if (worst && worst.missed >= 2) {
            note.hidden = false;
            note.textContent = `Больше всего пропусков в ${worst.hour}:00–${worst.hour + 1}:00 — ${worst.missed} из ${worst.answered + worst.missed} входящих.`
              + (worst.ai ? ` AI-оператор принял ${worst.ai}.` : '');
          } else note.hidden = true;
        }
      }
    }

    // Сотрудники
    const staffBox = document.getElementById('telStaff');
    if (staffBox) {
      const staff = d.staff || [];
      staffBox.innerHTML = staff.length ? staff.map((s) => {
        const name = s.is_ai ? 'AI-оператор' : (s.name || `Номер ${s.extension}`);
        const sub = s.is_ai ? 'автоответ' : (s.name ? `доб. ${s.extension || '—'}` : 'не привязан к сотруднику');
        return `<div class="tel-staff-card ${s.name || s.is_ai ? '' : 'is-raw'}">
          <div class="tel-staff-head">
            <span class="tel-staff-ava" style="background:${s.is_ai ? '#2b201e' : stringToColor(s.key || name)}">${escapeHtml(s.is_ai ? 'ИИ' : name.charAt(0).toUpperCase())}</span>
            <div><div class="tel-staff-name">${escapeHtml(name)}</div><div class="tel-staff-sub">${escapeHtml(sub)}</div></div>
          </div>
          <div class="tel-staff-nums"><span><b>${s.calls}</b> звонков</span><span><b>${telFmtDur(s.avg_sec)}</b> в среднем</span><span><b>${s.booked}</b> записей</span></div>
        </div>`;
      }).join('') : '<div class="empty">За период отвеченных звонков нет</div>';
    }
  }

  document.getElementById('telCallbacks')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tel-cb-done]');
    if (!btn) return;
    const row = btn.closest('[data-call]');
    btn.disabled = true;
    const r = await apiCall('POST', `/api/telephony/calls/${row.dataset.call}/mark`, { processed: true });
    if (!r.ok) { btn.disabled = false; toast('Не удалось отметить'); return; }
    void loadTelStats();
  });

  async function loadTelStatus() {
    const el = document.getElementById('telSyncState');
    if (!el) return;
    const { ok, data } = await apiCall('GET', '/api/telephony/status');
    if (!ok) { el.textContent = ''; return; }
    if (data?.last_error) {
      el.className = 'tel-sync is-error';
      el.textContent = `ВАТС: ${data.last_error.slice(0, 60)}`;
      return;
    }
    el.className = 'tel-sync';
    el.textContent = data?.last_ok_at ? `обновлено ${telFmtWhen(data.last_ok_at)}` : 'синхронизация ещё не проходила';
  }

  function telFillMasters() {
    const sel = document.getElementById('telMaster');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">Все сотрудники</option>'
      + cachedMasters.filter((m) => m.is_active)
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.display_name)}</option>`).join('');
    sel.value = cur;
  }

  async function activateTelephonyView() {
    if (!cachedMasters.length) await loadMasters();
    telFillMasters();
    await Promise.all([telReloadAll(), loadTelStatus(), loadTelTickets()]);
  }

  // Запись тянем фетчем с токеном и отдаём плееру blob-ссылкой: тег <audio> не
  // умеет слать заголовок авторизации, а ключ ВАТС в адресе — это ключ в
  // истории браузера и в логах прокси.
  async function telPlayRecording(call) {
    const backdrop = document.getElementById('telPlayerBackdrop');
    const modal = document.getElementById('telPlayerModal');
    const audio = document.getElementById('telPlayerAudio');
    const info = document.getElementById('telPlayerInfo');
    const err = document.getElementById('telPlayerError');
    if (!modal || !audio) return;

    backdrop.hidden = false; modal.hidden = false; err.hidden = true;
    info.innerHTML = `${escapeHtml(call.client_name || call.client_number || '')}`
      + ` · ${escapeHtml(telFmtWhen(call.started_at))} · ${telFmtDur(call.duration_sec)}`
      + (call.master_name ? ` · ${escapeHtml(call.master_name)}` : '');
    audio.removeAttribute('src');
    // Разговор с AI-оператором показываем под плеером — там же, где запись.
    void telLoadAi(call.handled_by === 'ai' || call.ai ? call.id : null);

    try {
      const res = await fetch(`/api/telephony/calls/${encodeURIComponent(call.id)}/recording`, {
        headers: { Authorization: `Bearer ${store.access}` },
      });
      if (!res.ok) throw new Error(res.status === 403 ? 'нет права на прослушивание' : `ошибка ${res.status}`);
      const blob = await res.blob();
      if (audio.dataset.url) URL.revokeObjectURL(audio.dataset.url);
      const url = URL.createObjectURL(blob);
      audio.dataset.url = url;
      audio.src = url;
      void audio.play().catch(() => { /* автовоспроизведение может быть запрещено */ });
    } catch (e) {
      err.textContent = `Запись недоступна: ${e.message}`;
      err.hidden = false;
    }
  }

  function telClosePlayer() {
    const audio = document.getElementById('telPlayerAudio');
    if (audio) {
      audio.pause();
      if (audio.dataset.url) { URL.revokeObjectURL(audio.dataset.url); delete audio.dataset.url; }
      audio.removeAttribute('src');
    }
    document.getElementById('telPlayerBackdrop').hidden = true;
    document.getElementById('telPlayerModal').hidden = true;
  }

  async function loadTelExtensions() {
    const box = document.getElementById('telExtList');
    if (!box) return;
    if (!cachedMasters.length) await loadMasters();
    const { ok, data } = await apiCall('GET', '/api/telephony/extensions');
    if (!ok) { box.innerHTML = '<div class="empty">Не удалось получить номера</div>'; return; }
    const items = data?.items || [];
    document.getElementById('telExtCounter').textContent = String(items.length);
    if (!items.length) {
      box.innerHTML = '<div class="empty">В ВАТС нет внутренних номеров для этой организации</div>';
      return;
    }
    const options = cachedMasters.filter((m) => m.is_active);
    box.innerHTML = items.map((e) => `
      <div class="tel-ext-row${e.auto ? ' is-auto' : ''}" data-tel-ext="${escapeHtml(e.extension)}">
        <span class="tel-ext-num">${escapeHtml(e.extension)}</span>
        <span class="tel-ext-vats">${escapeHtml(e.vats_name || '—')}</span>
        <label class="tel-ext-auto" title="Номер достаётся тому, кто вышел в смену: первый по времени начала получает меньший номер">
          <input type="checkbox" data-tel-ext-auto${e.auto ? ' checked' : ''}> по смене
        </label>
        <select data-tel-ext-master${e.auto ? ' disabled' : ''}>
          <option value="">— не привязан —</option>
          ${options.map((m) => `<option value="${escapeHtml(m.id)}"${m.id === e.master_id ? ' selected' : ''}>${escapeHtml(m.display_name)}</option>`).join('')}
        </select>
        <span class="tel-ext-calls">${e.calls_count} ${plural(e.calls_count, ['звонок', 'звонка', 'звонков'])}</span>
      </div>`).join('');
  }

  // Переключение режима номера. Список перерисовываем целиком: раздача могла
  // передвинуть и соседние номера — сотрудники сдвигаются по порядку.
  document.getElementById('telExtList')?.addEventListener('change', async (ev) => {
    const cb = ev.target.closest('[data-tel-ext-auto]');
    if (!cb) return;
    const ext = cb.closest('[data-tel-ext]')?.dataset.telExt;
    if (!ext) return;
    cb.disabled = true;
    const { ok, data } = await apiCall('PUT', `/api/telephony/extensions/${encodeURIComponent(ext)}/auto`, { auto: cb.checked });
    cb.disabled = false;
    if (!ok) { toast('Не удалось переключить режим'); cb.checked = !cb.checked; return; }
    const a = data?.assignment;
    if (a) {
      const names = (a.assigned || []).map((x) => `${x.extension} — ${x.name}`).join(', ');
      toast(names ? `Раздано по смене: ${names}` : 'На сегодня смен нет — номер свободен');
      if (a.vats_errors?.length) toast('ВАТС не приняла часть имён — привязка сохранена только в CRM');
    }
    await renderTelExtensions();
  });

  document.getElementById('telSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tel-tab]');
    if (!btn) return;
    document.querySelectorAll('#telSubnav .subnav-item').forEach((b) => b.classList.toggle('active', b === btn));
    const tab = btn.dataset.telTab;
    document.getElementById('telTabCalls').hidden = tab !== 'calls';
    document.getElementById('telTabTickets').hidden = tab !== 'tickets';
    document.getElementById('telTabExtensions').hidden = tab !== 'extensions';
    if (tab === 'extensions') void loadTelExtensions();
    if (tab === 'tickets') void loadTelTickets();
  });

  function telReloadAll() {
    const lbl = document.getElementById('telPeriodLabel');
    if (lbl) lbl.textContent = telPeriodLabel();
    return Promise.all([loadTelCalls({ reset: true }), loadTelStats()]);
  }

  document.getElementById('telPeriod')?.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-tel-period]');
    if (!pill) return;
    document.querySelectorAll('#telPeriod .period-pill').forEach((p) => p.classList.toggle('active', p === pill));
    const range = document.getElementById('telRange');
    if (pill.dataset.telPeriod === 'custom') {
      // Свой период: сначала даты, загрузка — по «Показать». Подставляем
      // текущий выбранный период, чтобы не вбивать обе даты с нуля.
      if (range) range.hidden = false;
      const { from, to } = telRange();
      const iso = (d) => `${d.getFullYear()}-${telPad(d.getMonth() + 1)}-${telPad(d.getDate())}`;
      const fEl = document.getElementById('telFrom');
      const tEl = document.getElementById('telTo');
      if (fEl && !fEl.value) fEl.value = iso(new Date(from));
      if (tEl && !tEl.value) tEl.value = iso(new Date(new Date(to).getTime() - 1));
      if (tEl) tEl.max = iso(new Date());
      if (fEl) fEl.max = iso(new Date());
      fEl?.focus();
      return;
    }
    if (range) range.hidden = true;
    telState.period = pill.dataset.telPeriod;
    void telReloadAll();
  });

  document.getElementById('telRange')?.addEventListener('submit', (e) => {
    e.preventDefault();
    let f = document.getElementById('telFrom')?.value;
    let t = document.getElementById('telTo')?.value;
    if (!f || !t) return;
    if (f > t) [f, t] = [t, f]; // перепутали местами — не ругаемся, а меняем
    telState.period = 'custom';
    telState.customFrom = f;
    telState.customTo = t;
    void telReloadAll();
  });

  ['telDirection', 'telStatus', 'telMaster'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => void loadTelCalls({ reset: true }));
  });
  let telNumberTimer = null;
  document.getElementById('telNumber')?.addEventListener('input', () => {
    clearTimeout(telNumberTimer);
    telNumberTimer = setTimeout(() => void loadTelCalls({ reset: true }), 400);
  });

  document.getElementById('telMoreBtn')?.addEventListener('click', () => {
    telState.offset += telState.limit;
    void loadTelCalls();
  });

  // «Обновить» гоняет синхронизацию сразу: ждать очередной цикл, когда звонок
  // только что закончился, — не вариант.
  document.getElementById('telSyncBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Обновляем…';
    await apiCall('POST', '/api/telephony/sync', {});
    btn.disabled = false;
    btn.textContent = prev;
    await Promise.all([telReloadAll(), loadTelStatus(), loadTelTickets()]);
  });

  document.querySelector('#telCallsTable')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tel-play], [data-tel-ai]');
    if (!btn) return;
    const id = btn.closest('[data-tel-call]')?.dataset.telCall;
    const call = telState.items.find((c) => c.id === id);
    if (call) void telPlayRecording(call);
  });

  document.getElementById('telPlayerClose')?.addEventListener('click', telClosePlayer);
  document.getElementById('telPlayerBackdrop')?.addEventListener('click', telClosePlayer);

  document.getElementById('telExtList')?.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-tel-ext-master]');
    if (!sel) return;
    const ext = sel.closest('[data-tel-ext]')?.dataset.telExt;
    const { ok, data, status } = await apiCall('PUT', `/api/telephony/extensions/${encodeURIComponent(ext)}`, {
      master_id: sel.value || null,
    });
    if (!ok) { toast(`Не удалось привязать: ${data?.error || status}`); void loadTelExtensions(); return; }
    toast(data?.calls_relinked
      ? `Номер ${ext} привязан · пересчитано звонков: ${data.calls_relinked}`
      : `Номер ${ext} привязан`);
    void loadTelExtensions();
  });

  // ===== AI-оператор: заявки и разговор =====
  // Заявка — то, что AI понял из разговора, пока никто не взял трубку.
  // Список — зеркало из ВАТС через наш сервис; статус общий с Telegram-группой.
  const telTicketsState = { status: 'new', items: [] };

  const TEL_TICKET_KIND = {
    booking: 'Запись', order: 'Заказ', callback: 'Перезвонить', question: 'Вопрос', request: 'Обращение',
  };

  function telTicketWant(t) {
    const parts = [];
    if (t.service) parts.push(t.service);
    if (t.specialist) parts.push(t.specialist);
    if (t.when_text) parts.push(t.when_text);
    if (t.comment) parts.push(t.comment);
    return parts.join(' · ');
  }

  async function loadTelTickets() {
    const params = new URLSearchParams({ days: '30' });
    if (telTicketsState.status) params.set('status', telTicketsState.status);
    const { ok, data } = await apiCall('GET', `/api/telephony/tickets?${params.toString()}`);
    telTicketsState.items = ok && data ? (data.items || []) : [];
    telSetTicketsBadge(ok && data ? data.open : 0);
    renderTelTickets({ error: !ok });
  }

  function telSetTicketsBadge(open) {
    const badge = document.getElementById('telTicketsBadge');
    if (!badge) return;
    badge.textContent = String(open || 0);
    badge.hidden = !open;
  }

  function renderTelTickets({ error = false } = {}) {
    const tbody = document.querySelector('#telTicketsTable tbody');
    const counter = document.getElementById('telTicketsCounter');
    if (!tbody) return;
    if (error) { tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Не удалось загрузить заявки</td></tr>'; return; }
    if (counter) counter.textContent = String(telTicketsState.items.length);
    if (!telTicketsState.items.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="table-empty">${telTicketsState.status === 'new' ? 'Новых заявок нет' : 'Заявок нет'}</td></tr>`;
      return;
    }
    let lastDay = '';
    const rows = [];
    telTicketsState.items.forEach((t) => {
      const day = telDayLabel(t.created_at);
      if (day !== lastDay) { lastDay = day; rows.push(`<tr class="tel-day"><td colspan="5">${escapeHtml(day)}</td></tr>`); }
      const d = new Date(t.created_at);
      const time = `${telPad(d.getHours())}:${telPad(d.getMinutes())}`;
      const name = t.client_full_name || t.client_name;
      const clientCell = `${name ? `<div class="tel-client-name">${escapeHtml(name)}</div>` : ''}`
        + `<div class="tel-client-num">${escapeHtml(t.client_number || '—')}</div>`;
      const want = telTicketWant(t);
      const wantCell = `<div class="tel-ticket-kind">${escapeHtml(TEL_TICKET_KIND[t.kind] || t.kind)}</div>`
        + (want ? `<div class="tel-ticket-want">${escapeHtml(want)}</div>` : '')
        + (t.summary ? `<div class="tel-ticket-sum">${escapeHtml(t.summary)}</div>` : '');
      const open = t.status === 'new' || t.status === 'confirmed';
      const actions = open
        ? `<button type="button" class="btn-secondary btn-sm" data-tel-ticket-act="book">Записать</button>
           <button type="button" class="btn-primary btn-sm" data-tel-ticket-act="done">Обработано</button>`
        : `<span class="tel-ticket-done">${t.status === 'cancelled' ? 'отменена' : 'обработана'}</span>`;
      rows.push(`<tr data-tel-ticket="${escapeHtml(t.id)}" data-tel-call="${escapeHtml(t.call_id || '')}">
        <td class="tel-col-time">${time}</td>
        <td>${clientCell}</td>
        <td>${wantCell}</td>
        <td class="tel-col-play">${t.call_has_recording || t.has_recording ? '<button type="button" class="tel-play" data-tel-play title="Прослушать разговор с AI" aria-label="Прослушать">▶</button>' : ''}</td>
        <td class="text-right" style="white-space:nowrap">${actions}</td>
      </tr>`);
    });
    tbody.innerHTML = rows.join('');
  }

  async function telTicketSetStatus(id, status) {
    const { ok, data } = await apiCall('POST', `/api/telephony/tickets/${encodeURIComponent(id)}/status`, { status });
    if (!ok) { toast(`Не удалось: ${data?.error || 'ошибка'}`); return; }
    toast(status === 'done' ? 'Заявка обработана' : 'Статус изменён', 'success');
    void loadTelTickets();
  }

  document.getElementById('telTicketsStatus')?.addEventListener('change', (e) => {
    telTicketsState.status = e.target.value;
    void loadTelTickets();
  });

  document.querySelector('#telTicketsTable')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-tel-ticket]');
    if (!row) return;
    const t = telTicketsState.items.find((x) => x.id === row.dataset.telTicket);
    if (!t) return;
    if (e.target.closest('[data-tel-play]')) {
      void telPlayRecording({ id: t.call_id, client_name: t.client_full_name || t.client_name, client_number: t.client_number, started_at: t.created_at, duration_sec: 0, ai: true });
      return;
    }
    const act = e.target.closest('[data-tel-ticket-act]')?.dataset.telTicketAct;
    if (act === 'done') void telTicketSetStatus(t.id, 'done');
    if (act === 'book') {
      void callPopAction({ ev: { client_number: t.client_number }, client_id: t.client_id, client_known_name: t.client_full_name || t.client_name }, 'book');
    }
  });

  // Резюме и расшифровка разговора с AI под плеером.
  async function telLoadAi(callId) {
    const box = document.getElementById('telPlayerAi');
    if (!box) return;
    box.hidden = true; box.innerHTML = '';
    if (!callId) return;
    const { ok, data } = await apiCall('GET', `/api/telephony/calls/${encodeURIComponent(callId)}/ai`);
    if (!ok || !data) return;
    const who = { user: 'Клиент', assistant: 'AI-оператор' };
    box.innerHTML = `${data.summary ? `<div class="tel-ai-sum"><b>Итог:</b> ${escapeHtml(data.summary)}</div>` : ''}
      <div class="tel-ai-log">${(data.transcript || []).map((m) =>
        `<div class="tel-ai-msg ${m.role === 'user' ? 'is-user' : ''}"><b>${who[m.role] || escapeHtml(m.role)}</b>${escapeHtml(m.text)}</div>`).join('')}</div>`;
    box.hidden = false;
  }

  // ===== Всплывающая карточка входящего =====
  // Поток событий идёт из telephony-service по SSE (он сам подписан на ВАТС).
  // Через fetch с Bearer, а не EventSource: тому нельзя передать заголовок
  // авторизации. Карточка появляется на «звонит», обновляется на «ответили»
  // и «завершён» и остаётся ещё немного после отбоя — оформить клиента часто
  // успевают только после разговора.
  // dismissed — звонки, чьи карточки закрыли или обработали: их дальнейшие события
  // («звонит» у следующего сотрудника, «ответили», повтор идущих звонков при
  // переподключении потока) карточку не поднимают.
  const callPop = { abort: null, cards: new Map(), backoff: 1000, stopped: true, stack: null, dismissed: new Set() };

  const CALLPOP_STATE = {
    incoming: 'Входящий звонок', ringing: 'Входящий звонок', accepted: 'Входящий звонок',
    answered: 'Разговор', ended: 'Завершён', missed: 'Пропущен', ticket: 'AI-оператор принял заявку',
  };

  function callPopStack() {
    if (callPop.stack) return callPop.stack;
    const el = document.createElement('div');
    el.className = 'callpop-stack';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
    callPop.stack = el;
    return el;
  }

  function callPopWho(ev) {
    if (!ev.employee) return '';
    return `→ ${escapeHtml(ev.master_name || '')}${ev.master_name ? ' · ' : ''}${escapeHtml(ev.employee)}`;
  }

  function renderCallPop(card) {
    const ev = card.ev;
    const state = card.state;
    const known = card.client_id;
    const kind = card.kind; // 'client' | 'staff' | null — кто звонил, по отметке администратора
    const title = card.client_known_name || ev.client_name || (kind === 'staff' ? 'Сотрудник' : 'Новый номер');
    const t = ev.ticket;
    // Заявка AI — заведомо клиент, отметка там не нужна. У обычного звонка
    // «Новый клиент» на незнакомом номере сразу заводит клиента.
    const kindRow = t ? '' : `
      <div class="callpop-kind">
        <span class="callpop-kind-cap">Кто звонил:</span>
        <button type="button" class="callpop-chip ${kind === 'client' ? 'is-on' : ''}" data-kind="client">${known ? 'Клиент' : 'Новый клиент'}</button>
        <button type="button" class="callpop-chip ${kind === 'staff' ? 'is-on' : ''}" data-kind="staff">Сотрудник</button>
      </div>`;
    const want = t ? [TEL_TICKET_KIND[t.kind] || t.kind, t.service, t.specialist, t.when_text].filter(Boolean).join(' · ') : '';
    card.el.className = `callpop callpop--${state}`;
    card.el.innerHTML = `
      <div class="callpop-head">
        <span class="callpop-state">${CALLPOP_STATE[state] || state}</span>
        <span class="callpop-who">${callPopWho(ev)}</span>
        <button type="button" class="callpop-close" aria-label="Закрыть">×</button>
      </div>
      <div class="callpop-name">${escapeHtml(title)}</div>
      <div class="callpop-phone">${escapeHtml(formatPhonePretty(ev.client_number || ''))}${ev.line ? ` <span class="callpop-line">· ${escapeHtml(ev.line)}</span>` : ''}</div>
      ${t ? `<div class="callpop-phone">${escapeHtml(want)}</div>${t.summary ? `<div class="callpop-sum">${escapeHtml(t.summary)}</div>` : ''}` : ''}
      ${kindRow}
      <div class="callpop-actions">
        ${known
          ? '<button type="button" class="btn btn-sm" data-act="client">Карточка</button>'
          : (kind === 'staff' ? '' : '<button type="button" class="btn btn-sm" data-act="create">Создать клиента</button>')}
        <button type="button" class="btn btn-sm btn-primary" data-act="book">Записать</button>
        <button type="button" class="btn btn-sm" data-act="done">Обработано</button>
      </div>`;
  }

  // remember — больше не показывать карточку этого звонка (закрыли или обработали).
  function closeCallPop(callId, { remember = false } = {}) {
    if (remember) callPop.dismissed.add(callId);
    const card = callPop.cards.get(callId);
    if (!card) return;
    clearTimeout(card.timer);
    card.el.remove();
    callPop.cards.delete(callId);
  }

  async function callPopMark(card, mark) {
    const ev = card.ev;
    if (!ev.call_id) return false;
    const { ok, data } = await apiCall('POST', `/api/telephony/calls/${encodeURIComponent(ev.call_id)}/mark`,
      { ...mark, client_number: ev.client_number || null });
    if (!ok) toast(`Не удалось отметить звонок: ${data?.error || 'ошибка'}`);
    return ok;
  }

  // Отметка «кто звонил». «Клиент» на незнакомом номере заводит клиента сразу —
  // имя берём из подписи номера в ВАТС, если она есть; поправить можно в карточке.
  async function callPopSetKind(card, kind) {
    const ev = card.ev;
    if (kind === 'client' && !card.client_id && ev.client_number) {
      const body = { full_name: (ev.client_name || '').trim() || 'Без имени', phone: ev.client_number };
      const res = await apiCall('POST', '/api/clients', body);
      if (res.ok) {
        card.client_id = res.data.id;
        card.client_known_name = body.full_name;
        toast('Клиент создан', 'success');
        void loadClientsAll();
      } else if (res.data?.code === 'phone_exists') {
        // Номер уже в базе (завели параллельно) — просто подхватываем клиента.
        const r = await apiCall('GET', `/api/clients?search=${encodeURIComponent(ev.client_number)}&limit=1`);
        const found = r.ok && r.data?.items?.[0];
        if (found) { card.client_id = found.id; card.client_known_name = found.full_name; }
      } else {
        toast(`Не удалось создать клиента: ${res.data?.error || 'ошибка'}`);
        return;
      }
    }
    if (!(await callPopMark(card, { caller_kind: kind }))) return;
    card.kind = kind;
    renderCallPop(card);
  }

  async function callPopAction(card, act) {
    const ev = card.ev;
    if (act === 'done' && ev.ticket) {
      await telTicketSetStatus(ev.ticket.id, 'done');
      closeCallPop(ev.call_id || ev.ticket.id, { remember: true });
      return;
    }
    if (act === 'done') {
      // Сервер гасит карточку у всех и не повторит звонок при переподключении.
      if (!(await callPopMark(card, { processed: true }))) return;
      closeCallPop(ev.call_id, { remember: true });
      toast('Звонок обработан', 'success');
      return;
    }
    if (act === 'client' && card.client_id) {
      setView('clients');
      await openClientModal(card.client_id);
      return;
    }
    if (act === 'create') {
      setView('clients');
      await openClientModal(null);
      if (els.clPhone) els.clPhone.value = ev.client_number || '';
      return;
    }
    if (act === 'book') {
      // Форма записи живёт внутри раздела «Журнал» — из другого раздела она
      // открылась бы в скрытой секции, и нажатие выглядело бы как пустое.
      setView('journal');
      resetBookingForm();
      openAddBookingModal();
      if (svcRows.length === 0) addServiceRow();
      // Поля заполняем после populateBookingForm — она перерисовывает форму.
      setTimeout(() => {
        const phoneEl = document.getElementById('bPhone');
        if (phoneEl) phoneEl.value = ev.client_number || '';
        if (card.client_known_name) {
          setBookingClientName(card.client_known_name);
          if (els.bClientSearch) els.bClientSearch.value = card.client_known_name;
          if (card.client_id) {
            void renderSelectedClient({ client_id: card.client_id, client_name: card.client_known_name, client_phone: ev.client_number });
          }
        } else if (els.bClientSearch) {
          // клиента в базе нет — подставляем номер в поиск, дальше как при ручном вводе
          els.bClientSearch.value = ev.client_number || '';
          els.bClientSearch.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, 0);
    }
  }

  function onCallEvent(ev) {
    if (!ev) return;
    // «Обработано» у коллеги (или у нас в другой вкладке) — закрываем и забываем.
    if (ev.type === 'handled') {
      if (ev.call_id) closeCallPop(ev.call_id, { remember: true });
      return;
    }
    // Заявка AI-оператора: своя карточка, ключ — заявка (звонка у неё может и не быть).
    if (ev.type === 'ai_ticket' && ev.ticket) {
      const key = ev.call_id || ev.ticket.id;
      closeCallPop(key);
      // Заявка — новая работа, даже если сам звонок уже обработали.
      callPop.dismissed.delete(key);
      const el = document.createElement('div');
      const card = { el, ev: { ...ev, call_id: key }, state: 'ticket', client_id: ev.client_id, client_known_name: ev.client_known_name, kind: 'client', timer: null };
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act], .callpop-close');
        if (!btn) return;
        if (btn.classList.contains('callpop-close')) { closeCallPop(key, { remember: true }); return; }
        void callPopAction(card, btn.dataset.act);
      });
      callPop.cards.set(key, card);
      callPopStack().prepend(el);
      renderCallPop(card);
      card.timer = setTimeout(() => closeCallPop(key), 30 * 60_000);
      telSetTicketsBadge((parseInt(document.getElementById('telTicketsBadge')?.textContent || '0', 10) || 0) + 1);
      return;
    }
    if (!ev.call_id) return;
    if (callPop.dismissed.has(ev.call_id)) return;
    let card = callPop.cards.get(ev.call_id);
    // Карточка заявки живёт своей жизнью: «завершён» по тому же звонку не должен
    // превращать её в «Пропущен».
    if (card && card.state === 'ticket') return;
    const isStart = ev.type === 'incoming' || ev.type === 'ringing' || ev.type === 'accepted';

    if (!card) {
      // Карточку заводим только на начало звонка: «завершён» без карточки —
      // звонок, который нам не показывали.
      if (!isStart) return;
      const el = document.createElement('div');
      card = { el, ev, state: 'ringing', client_id: ev.client_id, client_known_name: ev.client_known_name, kind: ev.caller_kind || null, timer: null };
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act], [data-kind], .callpop-close');
        if (!btn) return;
        if (btn.classList.contains('callpop-close')) { closeCallPop(ev.call_id, { remember: true }); return; }
        if (btn.dataset.kind) { void callPopSetKind(card, btn.dataset.kind); return; }
        void callPopAction(card, btn.dataset.act);
      });
      callPop.cards.set(ev.call_id, card);
      callPopStack().prepend(el);
    }

    // «Звонит» приходит на каждого сотрудника по очереди — обновляем, у кого
    // сейчас, но не сбрасываем состояние разговора.
    if (isStart) {
      if (card.state === 'ringing') card.ev = { ...card.ev, ...ev, employee: ev.employee || card.ev.employee };
    } else if (ev.type === 'answered') {
      card.state = 'answered';
      card.ev = { ...card.ev, ...ev };
    } else if (ev.type === 'ended') {
      card.state = card.state === 'answered' ? 'ended' : 'missed';
      card.ev = { ...card.ev, ...ev, employee: card.ev.employee };
    } else {
      return; // employee_ended и прочее на карточку не влияют
    }
    if (ev.client_id) { card.client_id = ev.client_id; card.client_known_name = ev.client_known_name; }
    if (ev.caller_kind && !card.kind) card.kind = ev.caller_kind;
    renderCallPop(card);

    clearTimeout(card.timer);
    // Незавершившийся звонок не должен висеть вечно (потеряли «завершён»).
    const ttl = card.state === 'ringing' ? 120_000 : card.state === 'answered' ? 30 * 60_000 : 90_000;
    card.timer = setTimeout(() => closeCallPop(ev.call_id), ttl);
  }

  async function readCallStream(res) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = 'message';
        const data = [];
        chunk.split('\n').forEach((line) => {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trim());
        });
        if (!data.length) continue; // комментарий-пинг
        let payload = null;
        try { payload = JSON.parse(data.join('\n')); } catch { continue; }
        if (event === 'call') onCallEvent(payload);
      }
    }
  }

  async function runCallStream() {
    while (!callPop.stopped) {
      const ctrl = new AbortController();
      callPop.abort = ctrl;
      try {
        const res = await fetch('/api/telephony/stream', {
          headers: { Authorization: `Bearer ${store.access}`, Accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        if (res.status === 401) {
          if (!(await refreshTokens())) { callPop.stopped = true; return; }
          continue;
        }
        // 403 — нет права на телефонию или номера: карточка этому пользователю не нужна
        if (res.status === 403) { callPop.stopped = true; return; }
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        callPop.backoff = 1000;
        await readCallStream(res);
      } catch (e) {
        if (ctrl.signal.aborted) return;
      }
      if (callPop.stopped) return;
      await new Promise((r) => setTimeout(r, callPop.backoff));
      callPop.backoff = Math.min(callPop.backoff * 2, 30_000);
    }
  }

  function startCallStream() {
    if (!callPop.stopped) return;
    callPop.stopped = false;
    void runCallStream();
  }

  function stopCallStream() {
    callPop.stopped = true;
    if (callPop.abort) { callPop.abort.abort(); callPop.abort = null; }
    [...callPop.cards.keys()].forEach(closeCallPop);
  }

  // ===== Journal master filter (DIKIDI-style dropdown с группировкой) =====
  function jrnGroupMasters() {
    const groups = new Map();
    cachedMasters.filter(isJournalCityMaster).forEach((m) => {
      // Группируем по должности из справочника: specialization заполняют
      // редко, и весь список сваливался в одну кучу «Другие».
      const role = (m.position || '').trim() || (m.specialization || '').trim() || 'Без должности';
      if (!groups.has(role)) groups.set(role, []);
      groups.get(role).push(m);
    });
    return groups;
  }
  function jrnRenderMasterFilter() {
    const root = document.getElementById('jrnMfGroups');
    const allCb = document.getElementById('jrnMfAll');
    const allCount = document.getElementById('jrnMfAllCount');
    const trigger = document.getElementById('jrnMasterFilterLabel');
    const triggerCount = document.getElementById('jrnMastersCount');
    if (!root) return;
    const groups = jrnGroupMasters();
    const total = cachedMasters.filter(isJournalCityMaster).length;
    const selectedCount = jrnSelectedMasters ? jrnSelectedMasters.size : total;

    if (allCb) allCb.checked = !jrnSelectedMasters || jrnSelectedMasters.size === total;
    if (allCount) allCount.textContent = String(total);

    if (selectedCount === total) {
      if (trigger) trigger.textContent = 'Все сотрудники';
      if (triggerCount) { triggerCount.textContent = String(total); triggerCount.hidden = false; }
    } else if (selectedCount === 1) {
      const id = [...jrnSelectedMasters][0];
      const m = cachedMasters.find((x) => x.id === id);
      if (trigger) trigger.textContent = m ? (m.display_name || '—') : '—';
      if (triggerCount) triggerCount.hidden = true;
    } else {
      if (trigger) trigger.textContent = 'Выбрано';
      if (triggerCount) { triggerCount.textContent = `${selectedCount} из ${total}`; triggerCount.hidden = false; }
    }

    let html = '';
    groups.forEach((arr, role) => {
      const selectedInGroup = arr.filter((m) => !jrnSelectedMasters || jrnSelectedMasters.has(m.id)).length;
      const allChecked = selectedInGroup === arr.length;
      html += `
        <label class="sch-mf-row sch-mf-group" data-group="${escapeHtml(role)}">
          <span class="sch-mf-name">${escapeHtml(role)}</span>
          <span class="sch-mf-count">${arr.length}</span>
          <input type="checkbox" data-jgrp-cb="${escapeHtml(role)}" ${allChecked ? 'checked' : ''} />
        </label>
      `;
      arr.forEach((m) => {
        const initials = (m.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
        html += `
          <label class="sch-mf-row sch-mf-master" data-master-id="${m.id}">
            <span class="sch-mf-avatar" style="background:${stringToColor(m.id)}">${escapeHtml(initials || '?')}</span>
            <span class="sch-mf-name">${escapeHtml(m.display_name || '—')}</span>
            <span></span>
            <input type="checkbox" data-jmaster-cb="${m.id}" ${!jrnSelectedMasters || jrnSelectedMasters.has(m.id) ? 'checked' : ''} />
          </label>
        `;
      });
    });
    root.innerHTML = html;

    root.querySelectorAll('[data-jmaster-cb]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.jmasterCb;
        const all = cachedMasters.filter(isJournalCityMaster);
        if (jrnSelectedMasters === null) jrnSelectedMasters = new Set(all.map((m) => m.id));
        if (cb.checked) jrnSelectedMasters.add(id); else jrnSelectedMasters.delete(id);
        if (jrnSelectedMasters.size === all.length) jrnSelectedMasters = null;
        jrnRenderMasterFilter();
        renderJournal();
      });
    });
    root.querySelectorAll('[data-jgrp-cb]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const role = cb.dataset.jgrpCb;
        const groupMasters = (jrnGroupMasters().get(role) || []).map((m) => m.id);
        const all = cachedMasters.filter(isJournalCityMaster);
        if (jrnSelectedMasters === null) jrnSelectedMasters = new Set(all.map((m) => m.id));
        if (cb.checked) groupMasters.forEach((id) => jrnSelectedMasters.add(id));
        else groupMasters.forEach((id) => jrnSelectedMasters.delete(id));
        if (jrnSelectedMasters.size === all.length) jrnSelectedMasters = null;
        jrnRenderMasterFilter();
        renderJournal();
      });
    });
  }

  document.getElementById('jrnMasterFilterTrigger')?.addEventListener('click', () => {
    const root = document.getElementById('jrnMasterFilter');
    const panel = document.getElementById('jrnMasterFilterPanel');
    if (!root || !panel) return;
    const open = !panel.hidden;
    panel.hidden = open;
    root.classList.toggle('open', !open);
    if (!open) jrnRenderMasterFilter();
  });
  document.addEventListener('click', (e) => {
    const root = document.getElementById('jrnMasterFilter');
    if (!root) return;
    if (!root.contains(e.target)) {
      const panel = document.getElementById('jrnMasterFilterPanel');
      if (panel) panel.hidden = true;
      root.classList.remove('open');
    }
  });
  document.getElementById('jrnMfAll')?.addEventListener('change', (e) => {
    jrnSelectedMasters = e.target.checked ? null : new Set();
    jrnRenderMasterFilter();
    renderJournal();
  });

  // ===== Schedule master filter (DIKIDI-style dropdown с группировкой) =====
  let schSelectedMasters = null; // Set<id> — null означает «все»
  function schGroupMasters() {
    const groups = new Map();
    schCityMasters().forEach((m) => {
      // Группируем по должности из справочника: specialization заполняют
      // редко, и весь список сваливался в одну кучу «Другие».
      const role = (m.position || '').trim() || (m.specialization || '').trim() || 'Без должности';
      if (!groups.has(role)) groups.set(role, []);
      groups.get(role).push(m);
    });
    return groups;
  }
  function schIsMasterSelected(id) {
    return !schSelectedMasters || schSelectedMasters.has(id);
  }
  function schRenderMasterFilter() {
    const root = document.getElementById('schMfGroups');
    const allCb = document.getElementById('schMfAll');
    const allCount = document.getElementById('schMfAllCount');
    const trigger = document.getElementById('schMasterFilterLabel');
    const triggerCount = document.getElementById('schMastersCount');
    if (!root) return;
    const groups = schGroupMasters();
    const eligible = schCityMasters();
    const total = eligible.length;
    const selected = eligible.filter(m => schIsMasterSelected(m.id));
    const selectedCount = selected.length;

    if (allCb) allCb.checked = total > 0 && selectedCount === total;
    if (allCount) allCount.textContent = String(total);

    // trigger label
    if (selectedCount === total) {
      trigger.textContent = 'Все сотрудники';
      triggerCount.textContent = String(total);
      triggerCount.hidden = false;
    } else if (selectedCount === 1) {
      const m = selected[0];
      trigger.textContent = m ? (m.display_name || '—') : '—';
      triggerCount.hidden = true;
    } else {
      trigger.textContent = 'Выбрано';
      triggerCount.textContent = `${selectedCount} из ${total}`;
      triggerCount.hidden = false;
    }

    let html = '';
    groups.forEach((arr, role) => {
      const selectedInGroup = arr.filter((m) => schIsMasterSelected(m.id)).length;
      const allChecked = selectedInGroup === arr.length;
      html += `
        <div class="sch-mf-row sch-mf-group" data-group="${escapeHtml(role)}">
          <span class="sch-mf-name">${escapeHtml(role)}</span>
          <span class="sch-mf-count">${arr.length}</span>
          <input type="checkbox" data-grp-cb="${escapeHtml(role)}" ${allChecked ? 'checked' : ''} />
        </div>
      `;
      arr.forEach((m) => {
        const initials = (m.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
        html += `
          <div class="sch-mf-row sch-mf-master" data-master-id="${m.id}">
            <div class="sch-mf-avatar" style="background:${stringToColor(m.id)}">${escapeHtml(initials || '?')}</div>
            <span class="sch-mf-name">${escapeHtml(m.display_name || '—')}</span>
            <span></span>
            <input type="checkbox" data-master-cb="${m.id}" ${schIsMasterSelected(m.id) ? 'checked' : ''} />
          </div>
        `;
      });
    });
    root.innerHTML = html;

    // wire handlers
    root.querySelectorAll('[data-master-cb]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.masterCb;
        if (schSelectedMasters === null) {
          schSelectedMasters = new Set(cachedMasters.filter((m) => m.is_active).map((m) => m.id));
        }
        if (cb.checked) schSelectedMasters.add(id); else schSelectedMasters.delete(id);
        const t = cachedMasters.filter((m) => m.is_active).length;
        if (schSelectedMasters.size === t) schSelectedMasters = null;
        schRenderMasterFilter();
        renderSchedule();
      });
    });
    root.querySelectorAll('[data-grp-cb]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const role = cb.dataset.grpCb;
        const groupMasters = (schGroupMasters().get(role) || []).map((m) => m.id);
        if (schSelectedMasters === null) {
          schSelectedMasters = new Set(cachedMasters.filter((m) => m.is_active).map((m) => m.id));
        }
        if (cb.checked) groupMasters.forEach((id) => schSelectedMasters.add(id));
        else groupMasters.forEach((id) => schSelectedMasters.delete(id));
        const t = cachedMasters.filter((m) => m.is_active).length;
        if (schSelectedMasters.size === t) schSelectedMasters = null;
        schRenderMasterFilter();
        renderSchedule();
      });
    });
  }
  // wire trigger + outside click + all checkbox
  document.getElementById('schMasterFilterTrigger')?.addEventListener('click', () => {
    const root = document.getElementById('schMasterFilter');
    const panel = document.getElementById('schMasterFilterPanel');
    if (!root || !panel) return;
    const open = !panel.hidden;
    panel.hidden = open;
    root.classList.toggle('open', !open);
    if (!open) schRenderMasterFilter();
  });
  document.addEventListener('click', (e) => {
    const root = document.getElementById('schMasterFilter');
    if (!root) return;
    if (!root.contains(e.target)) {
      document.getElementById('schMasterFilterPanel').hidden = true;
      root.classList.remove('open');
    }
  });
  document.getElementById('schMfAll')?.addEventListener('change', (e) => {
    schSelectedMasters = e.target.checked ? null : new Set();
    schRenderMasterFilter();
    renderSchedule();
  });

  // hook in renderSchedule — фильтрует мастеров через schSelectedMasters
  const _origRenderSchedule = renderSchedule;
  renderSchedule = function() {
    const all = cachedMasters.filter((m) => m.is_active);
    const visible = schSelectedMasters ? all.filter((m) => schSelectedMasters.has(m.id)) : all;
    // временно подменим cachedMasters для рендера
    const backup = cachedMasters;
    cachedMasters = backup.map((m) => ({ ...m, is_active: m.is_active && (schSelectedMasters ? schSelectedMasters.has(m.id) : true) }));
    _origRenderSchedule();
    cachedMasters = backup;
  };

  // ===== Inventory =====
  async function loadInventoryAll() {
    if (!store.access) return;
    await Promise.all([loadProducts(), loadSuppliers(), loadTechCards(), loadMovements(), loadReceipts()]);
  }

  async function loadProducts() {
    const { ok, data } = await apiCall('GET', '/api/inventory/products', null);
    if (!ok) return;
    cachedProducts = data?.items || [];
    renderProducts();
  }

  async function loadSuppliers() {
    const { ok, data } = await apiCall('GET', '/api/inventory/suppliers', null);
    if (!ok) return;
    cachedSuppliers = data?.items || [];
    populateSupplierDropdown();
  }

  async function loadTechCards() {
    const { ok, data } = await apiCall('GET', '/api/inventory/tech-cards', null);
    if (!ok) return;
    cachedTechCards = data?.items || [];
    renderTechCards();
  }

  function receiptNumberLabel(invoice) {
    return `${invoice.invoice_number_kind === 'internal' ? 'Внутренний учётный №' : 'Накладная №'} ${invoice.invoice_number || 'не указан'}`;
  }
  async function loadReceipts() {
    const { ok, data } = await apiCall('GET', '/api/inventory/receipts', null);
    if (!ok) return;
    document.getElementById('receiptsList').innerHTML = (data?.items || []).map((invoice) =>
      `<div class="row-item"><div class="row-main"><div class="row-name">${escapeHtml(receiptNumberLabel(invoice))}</div><div class="row-meta">${escapeHtml(invoice.invoice_date)} · ${escapeHtml(invoice.supplier_name || 'без поставщика')}</div></div></div>`,
    ).join('') || '<div class="empty">Поступлений пока нет.</div>';
  }

  async function loadMovements() {
    const { ok, data } = await apiCall('GET', '/api/inventory/stock/movements', null);
    if (!ok) return;
    renderMovements(data?.items || []);
  }

  function renderProducts() {
    if (!els.productsCounter) return;
    els.productsCounter.textContent = String(cachedProducts.length);
    if (cachedProducts.length === 0) {
      els.productsList.innerHTML = '<div class="empty">Расходников пока нет.</div>';
      return;
    }
    const TRACKING_LABEL = {
      auto: { label: '✅ авто', title: 'Автосписание по техкарте при завершении услуги' },
      manual: { label: '✋ вручную', title: 'Списание вручную мастером в конце смены' },
      periodic: { label: '🔄 инвентаризация', title: 'Только при инвентаризации (разница факт/учёт)' },
      expense_only: { label: '💸 в расход', title: 'Не на складе, сразу в Финансы как расход' },
    };
    els.productsList.innerHTML = cachedProducts.map((p) => {
      const stock = Number(p.stock_qty || 0);
      const min = Number(p.min_stock || 0);
      const low = min > 0 && stock < min;
      const stockClass = stock <= 0 ? 'stock-empty' : low ? 'stock-low' : 'stock-ok';
      const tm = TRACKING_LABEL[p.tracking_mode || 'auto'] || TRACKING_LABEL.auto;
      return `
        <div class="row-item ${p.is_active ? '' : 'inactive'}">
          <div class="row-main">
            <div class="row-name">${escapeHtml(p.name)}</div>
            <div class="row-meta">${escapeHtml(p.category || 'без категории')} · мин. ${min} ${escapeHtml(p.unit)}</div>
          </div>
          <span class="tracking-badge tracking-${p.tracking_mode || 'auto'}" title="${escapeHtml(tm.title)}">${tm.label}</span>
          <div class="row-stat ${stockClass}">${stock} ${escapeHtml(p.unit)}</div>
        </div>
      `;
    }).join('');
  }

  function renderTechCards() {
    if (!els.techCardsCounter) return;
    const withCard = cachedTechCards.filter((t) => t.tech_card_id);
    els.techCardsCounter.textContent = `${withCard.length}/${cachedTechCards.length}`;
    if (cachedTechCards.length === 0) {
      els.techCardsList.innerHTML = '<div class="empty">Сначала добавь хотя бы одну услугу.</div>';
      return;
    }
    els.techCardsList.innerHTML = cachedTechCards.map((t) => {
      const has = !!t.tech_card_id;
      const items = (t.items || []).map((it) =>
        `<span class="badge">${escapeHtml(it.product_name)} · ${it.qty_per_service} ${escapeHtml(it.product_unit || '')}</span>`,
      ).join('');
      return `
        <div class="row-item ${has ? '' : 'inactive'}">
          <div class="row-main">
            <div class="row-name">${escapeHtml(t.service_name)}</div>
            <div class="row-meta">${has ? `техкарта v${t.version} · ${(t.items || []).length} позиций` : 'нет техкарты'}</div>
            ${has && items ? `<div class="badges">${items}</div>` : ''}
          </div>
          <button class="btn-ghost btn-xs" data-edit-tc="${t.service_id}">${has ? 'Изменить' : 'Создать'}</button>
        </div>
      `;
    }).join('');
    els.techCardsList.querySelectorAll('button[data-edit-tc]').forEach((btn) => {
      btn.addEventListener('click', () => openTechCardEditor(btn.getAttribute('data-edit-tc')));
    });
  }

  function renderMovements(items) {
    if (!els.movementsCounter) return;
    els.movementsCounter.textContent = String(items.length);
    if (items.length === 0) {
      els.movementsList.innerHTML = '<div class="empty">Движений пока нет.</div>';
      return;
    }
    els.movementsList.innerHTML = items.slice(0, 50).map((m) => {
      const isOut = Number(m.qty) < 0;
      const sourceLabel = m.source_type === 'booking' ? 'запись' :
                          m.source_type === 'supplier_invoice' ? receiptNumberLabel(m) :
                          m.source_type || 'ручная';
      return `
        <div class="row-item movement-row">
          <div class="row-main">
            <div class="row-name">${escapeHtml(m.product_name || '?')}</div>
            <div class="row-meta">${new Date(m.created_at).toLocaleString('ru-RU')} · ${escapeHtml(MOVEMENT_LABEL[m.movement_type] || m.movement_type)} · ${escapeHtml(sourceLabel)}</div>
          </div>
          <div class="row-stat ${isOut ? 'mov-out' : 'mov-in'}">${isOut ? '' : '+'}${m.qty} ${escapeHtml(m.product_unit || '')}</div>
        </div>
      `;
    }).join('');
  }

  function populateSupplierDropdown() {
    if (!els.rSupplier) return;
    els.rSupplier.innerHTML = '<option value="">— без поставщика —</option>' +
      cachedSuppliers.filter((s) => s.is_active).map((s) =>
        `<option value="${s.id}">${escapeHtml(s.name)}</option>`,
      ).join('');
  }

  // ----- Inline add supplier (в форме прихода) -----
  function toggleSupplierAdd(show) {
    if (!els.rSupplierAddInline) return;
    els.rSupplierAddInline.hidden = !show;
    if (show) { els.rSupplierNewName.value = ''; els.rSupplierNewName.focus(); }
  }
  els.rSupplierAddToggle?.addEventListener('click', () => toggleSupplierAdd(els.rSupplierAddInline.hidden));
  els.rSupplierAddCancel?.addEventListener('click', () => toggleSupplierAdd(false));
  async function saveNewSupplier() {
    const name = (els.rSupplierNewName?.value || '').trim();
    if (!name) { toast('Введите название поставщика'); els.rSupplierNewName?.focus(); return; }
    els.rSupplierAddSave.disabled = true;
    const { ok, data, status } = await apiCall('POST', '/api/inventory/suppliers', { name });
    els.rSupplierAddSave.disabled = false;
    if (!ok) {
      toast(status === 409 ? 'Поставщик с таким названием уже есть' : `Ошибка: ${data?.error || status}`);
      return;
    }
    await loadSuppliers();
    if (els.rSupplier && data?.id) els.rSupplier.value = data.id;
    toggleSupplierAdd(false);
    toast('Поставщик добавлен');
  }
  els.rSupplierAddSave?.addEventListener('click', saveNewSupplier);
  els.rSupplierNewName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveNewSupplier(); }
  });

  // ----- Add product -----
  els.addProductToggle?.addEventListener('click', () => {
    els.addProductBlock.open = !els.addProductBlock.open;
    if (els.addReceiptBlock) els.addReceiptBlock.open = false;
  });
  els.addProductCancel?.addEventListener('click', () => {
    els.addProductBlock.open = false;
    els.addProductForm.reset();
  });
  els.addProductForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.addProductForm);
    const body = {
      name: String(fd.get('name') || '').trim(),
      unit: String(fd.get('unit') || '').trim() || 'шт',
    };
    const cat = String(fd.get('category') || '').trim();
    if (cat) body.category = cat;
    const min = Number(fd.get('min_stock'));
    if (isFinite(min) && min >= 0) body.min_stock = min;
    const tm = String(fd.get('tracking_mode') || 'auto');
    if (['auto', 'manual', 'periodic', 'expense_only'].includes(tm)) body.tracking_mode = tm;
    const { ok, data, status } = await apiCall('POST', '/api/inventory/products', body);
    if (!ok) { toast(`Ошибка: ${data?.error || status}`); return; }
    els.addProductForm.reset();
    els.addProductBlock.open = false;
    await loadProducts();
  });

  // ----- Receipt -----
  function addReceiptItemRow(prefilled) {
    const row = document.createElement('div');
    row.className = 'recipe-row';
    row.innerHTML = `
      <select class="r-product" required>
        ${cachedProducts.filter((p) => p.is_active).map((p) =>
          `<option value="${p.id}" data-unit="${escapeHtml(p.unit)}">${escapeHtml(p.name)}</option>`,
        ).join('')}
      </select>
      <input type="number" class="r-qty" step="0.001" min="0.001" required placeholder="кол-во" aria-describedby="rPrecisionHint" />
      <input type="number" class="r-cost" step="0.01" min="0" placeholder="цена за ед." aria-describedby="rPrecisionHint" />
      <button type="button" class="r-del" aria-label="удалить">×</button>
    `;
    els.receiptItems.appendChild(row);
    row.querySelector('.r-del').addEventListener('click', () => row.remove());
  }

  const receiptNumberInput = document.getElementById('rInvoice');
  const generateInternal = document.getElementById('rGenerateInternal');
  const manualNumber = document.getElementById('rManualNumber');
  const numberHint = document.getElementById('rNumberHint');
  const receiptStatus = document.getElementById('receiptStatus');
  const receiptRecovery = document.getElementById('receiptRecovery');
  let internalReceipt = false, receiptBusy = false, receiptKey = null, pendingReceipt = null;
  let receiptUncertain = false;
  // Идентичность определяется после входа и меняется без переноса чужого pending.
  function currentReceiptIdentity() {
    try {
      const p = JSON.parse(atob(store.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return p.company_id && p.sub ? `${p.company_id}:${p.sub}` : null;
    } catch { return null; }
  }
  let receiptIdentity, receiptStorageKey = null, receiptEpoch = 0;
  function syncReceiptIdentity() {
    const identity = currentReceiptIdentity();
    if (identity === receiptIdentity) return;
    receiptIdentity = identity; receiptEpoch++;
    receiptStorageKey = identity ? `inventory-receipt:${identity}` : null;
    pendingReceipt = null; receiptKey = null; receiptBusy = false; internalReceipt = false;
    receiptUncertain = false;
    els.addReceiptForm.reset(); els.receiptItems.innerHTML = ''; els.addReceiptBlock.open = false;
    receiptStatus.textContent = '';
    if (receiptStorageKey) {
      try { pendingReceipt = JSON.parse(sessionStorage.getItem(receiptStorageKey) || 'null'); } catch { /* Не трактуем ошибку как подтверждение. */ }
    }
    if (pendingReceipt) {
      // После reload нельзя доказать, что сохранённый до POST запрос не успел COMMIT.
      receiptUncertain = true;
      receiptKey = pendingReceipt.request_key;
      receiptStatus.textContent = 'Есть неподтверждённое поступление. Сначала проверьте приёмку; повторная отправка — только с прежним ключом.';
    }
    fenceReceipt();
  }
  window.addEventListener('inventory-auth-change', syncReceiptIdentity);
  window.addEventListener('storage', (e) => { if (e.key === 'access_token' || e.key === null) syncReceiptIdentity(); });
  function receiptContext() { syncReceiptIdentity(); return { identity: receiptIdentity, epoch: receiptEpoch, payload: pendingReceipt }; }
  function sameReceiptContext(ctx) {
    syncReceiptIdentity();
    return !!ctx.identity && ctx.identity === receiptIdentity && ctx.epoch === receiptEpoch && ctx.payload === pendingReceipt;
  }
  async function receiptCall(method, path, body, ctx) {
    if (!sameReceiptContext(ctx)) throw new Error('Сессия поступления изменилась');
    const refresh = store.refresh;
    let result = await call(method, path, body, store.access);
    if (!sameReceiptContext(ctx)) throw new Error('Сессия поступления изменилась');
    if (result.status === 401 && refresh) {
      const renewed = await call('POST', '/api/auth/refresh', { refresh_token: refresh });
      if (!sameReceiptContext(ctx) || store.refresh !== refresh) throw new Error('Сессия поступления изменилась');
      if (renewed.ok && renewed.data?.access_token) {
        // Нельзя повторить старый payload под новым пользователем даже после refresh.
        const token = renewed.data.access_token;
        let p; try { p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw new Error('Некорректная сессия'); }
        if (`${p.company_id}:${p.sub}` !== ctx.identity) throw new Error('Сессия поступления изменилась');
        store.access = token;
        if (renewed.data.refresh_token) store.refresh = renewed.data.refresh_token;
        result = await call(method, path, body, token);
      }
    }
    if (!sameReceiptContext(ctx)) throw new Error('Сессия поступления изменилась');
    return result;
  }
  function updateReceiptMode() {
    receiptNumberInput.disabled = internalReceipt || !!pendingReceipt || receiptBusy;
    receiptNumberInput.placeholder = internalReceipt ? 'При приёмке' : 'AB-001';
    generateInternal.hidden = internalReceipt;
    manualNumber.hidden = !internalReceipt;
    generateInternal.disabled = !!receiptNumberInput.value.trim() || !!pendingReceipt || receiptBusy;
    numberHint.textContent = internalReceipt
      ? 'Внутренний номер будет присвоен при приёмке. Это внутренний учётный номер, не номер поставщика. Дата — по Москве.'
      : receiptNumberInput.value.trim()
        ? 'Сохранится номер поставщика. Для внутреннего номера сначала очистите это поле.'
        : 'Нет накладной? Можно присвоить внутренний учётный номер — это не номер поставщика.';
  }
  function fenceReceipt() {
    const locked = !receiptIdentity || receiptBusy || !!pendingReceipt;
    els.addReceiptForm.querySelectorAll('input, select, button').forEach((el) => { el.disabled = locked; });
    els.addReceiptToggle.disabled = locked;
    receiptRecovery.hidden = !pendingReceipt || receiptBusy;
    updateReceiptMode();
  }
  receiptNumberInput?.addEventListener('input', updateReceiptMode);
  generateInternal?.addEventListener('click', () => {
    if (receiptNumberInput.value.trim() || pendingReceipt || receiptBusy) return;
    internalReceipt = true; updateReceiptMode();
  });
  manualNumber?.addEventListener('click', () => { if (!pendingReceipt && !receiptBusy) { internalReceipt = false; updateReceiptMode(); } });
  function resetReceipt() {
    pendingReceipt = null; receiptKey = null; internalReceipt = false;
    receiptUncertain = false;
    sessionStorage.removeItem(receiptStorageKey);
    els.addReceiptForm.reset(); els.receiptItems.innerHTML = ''; els.addReceiptBlock.open = false;
    fenceReceipt();
  }
  els.addReceiptToggle?.addEventListener('click', () => {
    syncReceiptIdentity();
    if (!receiptIdentity || receiptBusy || pendingReceipt) return;
    els.addReceiptBlock.open = !els.addReceiptBlock.open;
    if (els.addProductBlock) els.addProductBlock.open = false;
    if (els.addReceiptBlock.open && !receiptKey) {
      receiptKey = crypto.randomUUID();
      addReceiptItemRow(); updateReceiptMode();
    }
  });
  els.addReceiptCancel?.addEventListener('click', () => { if (!receiptBusy && !pendingReceipt) resetReceipt(); });
  els.addReceiptItem?.addEventListener('click', () => addReceiptItemRow());

  async function confirmReceipt(response, ctx) {
    const proof = await boundReceiptProof(response, ctx.payload, ctx.identity);
    if (!sameReceiptContext(ctx)) throw new Error('Сессия поступления изменилась');
    const invoice = response?.invoice;
    receiptStatus.textContent = `Принято: ${receiptNumberLabel(invoice)}. Проверяем сохранение…`;
    const journal = await receiptCall('GET', `/api/inventory/receipts/by-request/${ctx.payload.request_key}`, null, ctx);
    if (!journal.ok || await boundReceiptProof(journal.data, ctx.payload, ctx.identity) !== proof) throw new Error('Журнал не подтверждает запрос');
    const readback = await receiptCall('GET', `/api/inventory/receipts/${encodeURIComponent(invoice.id)}`, null, ctx);
    if (!readback.ok || savedReceiptProof(readback.data, ctx.payload, ctx.identity) !== proof) {
      throw new Error('Не удалось подтвердить сохранение по id');
    }
    receiptStatus.textContent = `Подтверждено: ${receiptNumberLabel(readback.data.invoice)} · ${readback.data.invoice.invoice_date}`;
    resetReceipt();
    await Promise.all([loadProducts(), loadMovements(), loadReceipts()]);
  }
  async function sendReceipt() {
    const ctx = receiptContext();
    if (receiptBusy || !pendingReceipt) return;
    const wasUncertain = receiptUncertain;
    // Уже начатый POST переживает logout/reload как uncertain: последующий 4xx — не доказательство отката первого.
    receiptUncertain = true;
    receiptBusy = true; fenceReceipt();
    receiptStatus.textContent = 'Принимаем поступление… Не закрывайте форму.';
    try {
      const result = await receiptCall('POST', '/api/inventory/receipts', ctx.payload, ctx);
      if (!result.ok) {
        if (!wasUncertain && result.status >= 400 && result.status < 500 && result.status !== 409) {
          pendingReceipt = null; sessionStorage.removeItem(receiptStorageKey);
          receiptUncertain = false;
          receiptStatus.textContent = `Не принято: ${result.data?.error || result.status}. Исправьте данные.`;
          return;
        }
        throw new Error('Ответ не подтверждён');
      }
      await confirmReceipt(result.data, ctx);
    } catch {
      if (!sameReceiptContext(ctx)) return;
      receiptStatus.textContent += ' Результат не подтверждён. Не создавайте новое поступление: проверьте приёмку или явно повторите тот же запрос с прежним ключом.';
    } finally { if (ctx.epoch === receiptEpoch) { receiptBusy = false; fenceReceipt(); } }
  }
  document.getElementById('rCheckReceipt')?.addEventListener('click', async () => {
    const ctx = receiptContext();
    if (!pendingReceipt || receiptBusy) return;
    receiptBusy = true; fenceReceipt();
    try {
      const result = await receiptCall('GET', `/api/inventory/receipts/by-request/${ctx.payload.request_key}`, null, ctx);
      if (result.ok) await confirmReceipt(result.data, ctx);
      else receiptStatus.textContent = 'Приёмка пока не подтверждена. Проверка не создаёт поступление. Можно повторить тот же запрос с прежним ключом.';
    } catch { if (sameReceiptContext(ctx)) receiptStatus.textContent = 'Проверка недоступна. Новый приём заблокирован до подтверждения.'; }
    finally { if (ctx.epoch === receiptEpoch) { receiptBusy = false; fenceReceipt(); } }
  });
  document.getElementById('rRetryReceipt')?.addEventListener('click', sendReceipt);
  els.addReceiptForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncReceiptIdentity();
    if (!receiptIdentity || receiptBusy || pendingReceipt) return;
    const fd = new FormData(els.addReceiptForm);
    const supplier_id = String(fd.get('supplier_id') || '');
    const invoice_number = receiptNumberInput.value.trim();
    const items = Array.from(els.receiptItems.querySelectorAll('.recipe-row')).map((row) => ({
      product_id: row.querySelector('.r-product').value,
      qty: Number(row.querySelector('.r-qty').value),
      unit_cost: Number(row.querySelector('.r-cost').value) || 0,
    }));
    if (!items.length || items.some((it) => !it.product_id || !(it.qty > 0) || it.unit_cost < 0)) { toast('Проверьте позиции и количество'); return; }
    if (!receiptPrecisionValid(items)) { receiptStatus.textContent = 'Количество: не более 3 знаков после запятой; цена: не более 2. Исправьте данные — округление не выполняется.'; return; }
    receiptKey ||= crypto.randomUUID();
    pendingReceipt = { items, request_key: receiptKey, invoice_number_kind: internalReceipt ? 'internal' : 'manual' };
    // Дата — часть исходной редакции; retry на следующий день не меняет смысл поступления.
    pendingReceipt.invoice_date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
    if (supplier_id) pendingReceipt.supplier_id = supplier_id;
    if (invoice_number && !internalReceipt) pendingReceipt.invoice_number = invoice_number;
    // Если браузер не сохраняет ключ, не отправляем POST с риском потерять защиту после reload.
    try { sessionStorage.setItem(receiptStorageKey, JSON.stringify(pendingReceipt)); }
    catch { pendingReceipt = null; receiptStatus.textContent = 'Для безопасной приёмки разрешите хранилище вкладки.'; return; }
    await sendReceipt();
  });
  syncReceiptIdentity();

  // ----- Tech cards -----
  function addTechCardItemRow(prefilled) {
    const row = document.createElement('div');
    row.className = 'recipe-row';
    row.innerHTML = `
      <select class="tc-product" required>
        ${cachedProducts.filter((p) => p.is_active).map((p) =>
          `<option value="${p.id}" data-unit="${escapeHtml(p.unit)}">${escapeHtml(p.name)} (${escapeHtml(p.unit)})</option>`,
        ).join('')}
      </select>
      <input type="number" class="tc-qty" step="any" min="0.001" required placeholder="кол-во на 1 услугу" />
      <span class="tc-empty"></span>
      <button type="button" class="tc-del" aria-label="удалить">×</button>
    `;
    if (prefilled) {
      row.querySelector('.tc-product').value = prefilled.product_id;
      row.querySelector('.tc-qty').value = prefilled.qty_per_service;
    }
    els.techCardItems.appendChild(row);
    row.querySelector('.tc-del').addEventListener('click', () => row.remove());
  }

  function openTechCardEditor(serviceId) {
    if (cachedProducts.length === 0) {
      toast('Сначала создай хотя бы один расходник.');
      return;
    }
    els.editTechCardBlock.open = true;
    els.tcService.innerHTML = cachedTechCards.map((t) =>
      `<option value="${t.service_id}">${escapeHtml(t.service_name)}</option>`,
    ).join('');
    els.tcService.value = serviceId;
    const tc = cachedTechCards.find((t) => t.service_id === serviceId);
    els.techCardItems.innerHTML = '';
    if (tc?.items?.length) {
      tc.items.forEach((it) => addTechCardItemRow(it));
    } else {
      addTechCardItemRow();
    }
  }

  els.editTechCardToggle?.addEventListener('click', () => {
    if (cachedTechCards.length === 0) { toast('Сначала добавь услугу в "Услуги"'); return; }
    openTechCardEditor(cachedTechCards[0].service_id);
  });
  els.editTechCardCancel?.addEventListener('click', () => {
    els.editTechCardBlock.open = false;
    els.editTechCardForm.reset();
    els.techCardItems.innerHTML = '';
  });
  els.addTechCardItem?.addEventListener('click', () => addTechCardItemRow());

  els.editTechCardForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const service_id = els.tcService.value;
    const items = Array.from(els.techCardItems.querySelectorAll('.recipe-row')).map((row) => {
      const product_id = row.querySelector('.tc-product').value;
      const qty_per_service = Number(row.querySelector('.tc-qty').value);
      return { product_id, qty_per_service };
    }).filter((it) => it.product_id && it.qty_per_service > 0);
    if (items.length === 0) { toast('Добавь хотя бы одну позицию'); return; }
    const { ok, data, status } = await call('PUT', '/api/inventory/tech-cards',
      { service_id, items }, store.access);
    if (!ok) { toast(`Ошибка: ${data?.error || status}`); return; }
    els.editTechCardForm.reset();
    els.editTechCardBlock.open = false;
    els.techCardItems.innerHTML = '';
    await loadTechCards();
  });

  // ===== API log drawer =====
  // Кнопки «API лог» в шапке больше нет — панель открывается сочетанием
  // Ctrl+Shift+L. Инструмент отладочный: нужен разработчику при разборе
  // запросов, а в рабочем интерфейсе администратора только мешал.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
      e.preventDefault();
      if (els.apilogDrawer) els.apilogDrawer.hidden = !els.apilogDrawer.hidden;
    }
  });
  els.apilogClose?.addEventListener('click', () => {
    if (els.apilogDrawer) els.apilogDrawer.hidden = true;
  });

  // ===== Backend probe =====
  // Используем public /api/salons/public/services?company=DEFAULT — он 200 OK без auth,
  // не засоряет DevTools console 401-ками.
  async function probeBackend() {
    // Блок виден только когда связь с сервером потеряна: «Backend OK» —
    // техническая подробность, которая администратору ничего не даёт, а вот
    // «нет связи» объясняет, почему не сохраняются записи.
    const host = els.statusLabel?.closest('.status-mini');
    const show = (text, cls) => {
      if (els.dotBackend) els.dotBackend.className = `dot ${cls}`;
      if (els.statusLabel) els.statusLabel.textContent = text;
      if (host) host.hidden = false;
    };
    const hide = () => { if (host) host.hidden = true; };

    let res;
    try {
      // Простой OPTIONS на /api/auth — Kong отвечает на CORS preflight 200/204 без передачи в сервис.
      res = await fetch('/api/auth/login', { method: 'OPTIONS' });
    } catch {
      show('Нет связи с сервером', 'dot-down');
      return;
    }
    if (res.status >= 200 && res.status < 500) {
      hide();
    } else {
      show(`Сервер отвечает с ошибкой (${res.status})`, 'dot-down');
    }
  }

  // ===== Clients =====
  let clientsState = {
    segment: 'all',
    search: '',
    page: 0,
    pageSize: 50,
    items: [],
    total: 0,
    counts: { all: 0, regular: 0, sleeping: 0, missing: 0, never: 0, new: 0, blocked: 0, deleted: 0 },
    loading: false,
    searchTimer: null,
  };




  function priceOrZero(v) {
    const n = Number(v) || 0;
    if (n === 0) return `<span class="ct-num-zero">0</span>`;
    return escapeHtml(n.toLocaleString('ru-RU'));
  }

  // Single-flight refresh: при параллельных запросах, поймавших 401, ротируемый
  // refresh-токен обменивается ровно один раз. Иначе второй параллельный refresh
  // уходит с уже инвалидированным токеном → ложный разлогин.
  let _refreshInFlight = null;
  function refreshTokens(session = store.session) {
    const refresh = store.refresh;
    if (!refresh || session !== store.session) return Promise.resolve(false);
    if (_refreshInFlight?.session === session && _refreshInFlight.refresh === refresh) return _refreshInFlight.promise;
    const flight = { session, refresh };
    flight.promise = call('POST', '/api/auth/refresh', { refresh_token: refresh })
      .then((res) => {
        if (session !== store.session) return false;
        if (store.refresh !== refresh) return !!store.access;
        if (!res.ok || !res.data?.access_token) return false;
        if (res.data.refresh_token) store.refresh = res.data.refresh_token;
        store.access = res.data.access_token;
        return true;
      })
      .catch(() => false)
      .finally(() => { if (_refreshInFlight === flight) _refreshInFlight = null; });
    _refreshInFlight = flight;
    return flight.promise;
  }

  const sessionChangedResult = () => ({ ok: false, status: 0, data: { error: 'Сессия изменилась. Повторите действие.' } });

  async function apiCall(method, path, body, session = store.session) {
    const access = store.access;
    // Снимок передан формой: не отправляем запрос, если вкладка уже получила токен другого входа.
    if (session !== store.session) return sessionChangedResult();
    const r = await call(method, path, body, access);
    if (session !== store.session) return sessionChangedResult();
    if (r.status === 401 && store.refresh) {
      // Запоздалый 401 может прийти уже после штатной ротации в том же сеансе.
      const ok = (store.access && store.access !== access) || await refreshTokens(session);
      if (session !== store.session) return sessionChangedResult();
      if (ok) {
        const retryAccess = store.access;
        if (session !== store.session) return sessionChangedResult();
        const retry = await call(method, path, body, retryAccess);
        return session === store.session ? retry : sessionChangedResult();
      }
      // Refresh тоже умер → сессия мертва, очищаем токены и редиректим на профиль.
      store.clear();
      try {
        renderAuth();
        setView('profile');
      } catch { /* noop */ }
    }
    return r;
  }

  // Загрузка файла: тело — сам файл, а не JSON (base64 раздувает видео на
  // треть). Отдельная функция, потому что call() жёстко ставит
  // Content-Type: application/json, и подмешать сюда File нельзя.
  async function apiUpload(path, file) {
    const send = async (token) => {
      try {
        const res = await fetch(path, {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: file,
        });
        let data = null;
        try { data = await res.json(); } catch { /* no body */ }
        logCall('POST', path, res.status);
        return { ok: res.ok, status: res.status, data };
      } catch {
        logCall('POST', path, 'NETWORK_ERROR');
        return { ok: false, status: 0, data: { error: 'network error' } };
      }
    };
    const session = store.session;
    const access = store.access;
    let r = await send(access);
    if (session !== store.session) return sessionChangedResult();
    if (r.status === 401 && store.refresh) {
      const ok = (store.access && store.access !== access) || await refreshTokens(session);
      if (session !== store.session) return sessionChangedResult();
      if (ok) r = await send(store.access);
    }
    return session === store.session ? r : sessionChangedResult();
  }

  async function loadClientsAll() {
    await Promise.all([loadClientsSegments(), loadClientsList()]);
  }

  async function loadClientsSegments() {
    const r = await apiCall('GET', '/api/clients/segments');
    if (r.ok && r.data) {
      clientsState.counts = { ...clientsState.counts, ...r.data };
    }
    renderClientsSegments();
  }

  async function loadClientsList() {
    if (clientsState.loading) return;
    clientsState.loading = true;
    const limit = clientsState.pageSize;
    const offset = clientsState.page * limit;
    const params = new URLSearchParams({
      segment: clientsState.segment,
      limit: String(limit),
      offset: String(offset),
    });
    if (clientsState.search) params.set('search', clientsState.search);
    const r = await apiCall('GET', `/api/clients?${params.toString()}`);
    clientsState.loading = false;
    if (r.ok && r.data) {
      clientsState.items = r.data.items || [];
      clientsState.total = r.data.total || 0;
    } else {
      clientsState.items = [];
      clientsState.total = 0;
    }
    renderClientsList();
  }

  function renderClientsSegments() {
    const total = clientsState.counts.all || 0;
    const html = CLIENT_SEGMENTS.map((s) => {
      const cnt = s.key === 'all' ? total : (clientsState.counts[s.key] ?? 0);
      const cls = clientsState.segment === s.key ? 'client-seg active' : 'client-seg';
      const colCls = s.key === 'all' ? '' : `col-${s.key}`;
      return `
        <li class="${cls}" data-seg="${s.key}">
          <span class="client-seg-label">${escapeHtml(s.label)}</span>
          <span class="client-seg-count ${colCls}">${cnt}</span>
        </li>
        ${s.hint ? `<li class="client-seg-hint">${escapeHtml(s.hint)}</li>` : ''}
      `;
    }).join('');
    els.clientsSegments.innerHTML = html;
    els.clientsSegments.querySelectorAll('.client-seg').forEach((el) => {
      el.addEventListener('click', () => {
        const seg = el.dataset.seg;
        if (seg && seg !== clientsState.segment) {
          clientsState.segment = seg;
          clientsState.page = 0;
          renderClientsSegments();
          void loadClientsList();
        }
      });
    });
  }

  // Подписи статусов в строке клиента. Отдельно от SEGMENT_LABELS рассылки:
  // там формулировки во множественном числе и с пояснением срока («Спящие
  // (3+ мес.)»), а в строке нужен короткий ярлык про одного человека.
  const CLIENT_SEG_PILL = {
    regular: 'Постоянная',
    sleeping: 'Спящая',
    missing: 'Потерянная',
    new: 'Новая',
    never: 'Ни разу',
    blocked: 'Заблокирована',
  };

  function renderClientsList() {
    if (clientsState.loading && clientsState.items.length === 0) {
      els.clientsList.innerHTML = `<div class="clients-empty">Загрузка…</div>`;
      return;
    }
    if (clientsState.items.length === 0) {
      els.clientsList.innerHTML = `<div class="clients-empty">Клиентов в этой категории нет</div>`;
      els.clientsPagination.hidden = true;
      return;
    }
    const html = clientsState.items.map((c) => {
      const seg = c.segment || 'all';
      const initial = clientInitial(c.full_name);
      const tildeCls = c.full_name && c.full_name.startsWith('~') ? 'tilde' : '';
      const nameClean = c.full_name && c.full_name.startsWith('~')
        ? c.full_name.slice(1).trim() : (c.full_name || '');
      // Статус выводим словом, а не точкой на аватаре: цветная точка ничего не
      // говорит, пока не наведёшь курсор, а администратору нужно видеть
      // «спящая»/«потерянная» сразу при просмотре списка.
      const segLabel = CLIENT_SEG_PILL[seg] || '';
      const segPill = segLabel
        ? `<span class="client-seg-pill seg-${escapeHtml(seg)}">${escapeHtml(segLabel)}</span>`
        : '';
      return `
        <div class="clients-row" data-id="${escapeHtml(c.id)}">
          <div class="ct-col ct-col-check"><input type="checkbox" /></div>
          <div class="ct-col ct-col-name">
            <span class="client-avatar" style="background:${escapeHtml(c.avatar_color || '#94a3b8')}">
              ${escapeHtml(initial)}
            </span>
            <span class="client-name-text">
              <span class="client-name ${tildeCls}">${escapeHtml(nameClean)}</span>
              <span class="client-phone-row">${escapeHtml(formatPhonePretty(c.phone))}</span>
              ${segPill}
            </span>
          </div>
          <div class="ct-col ct-col-visits" data-label="Визиты">${c.total_visits || 0}</div>
          <div class="ct-col ct-col-last" data-label="Последний визит">${c.last_visit_at ? escapeHtml(formatRuDate(c.last_visit_at)) : '—'}</div>
          <div class="ct-col ct-col-bonus" data-label="Бонусы">${priceOrZero(c.bonus_balance)}</div>
          <div class="ct-col ct-col-avg" data-label="Средний чек">${priceOrZero(c.avg_check)}</div>
          <div class="ct-col ct-col-total" data-label="Итого">${priceOrZero(c.total_paid)}</div>
        </div>
      `;
    }).join('');
    els.clientsList.innerHTML = html;
    els.clientsList.querySelectorAll('.clients-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        // Чекбокс не открывает модалку
        const target = e.target;
        if (target instanceof HTMLInputElement && target.type === 'checkbox') return;
        const id = row.dataset.id;
        if (id) openClientModal(id);
      });
    });
    renderClientsPagination();
  }

  function renderClientsPagination() {
    const total = clientsState.total;
    const size = clientsState.pageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (pages <= 1) {
      els.clientsPagination.hidden = true;
      els.clientsPagination.innerHTML = '';
      return;
    }
    els.clientsPagination.hidden = false;
    const cur = clientsState.page;
    const btns = [];
    btns.push(`<button class="clients-page-btn" data-page="${Math.max(0, cur - 1)}" ${cur === 0 ? 'disabled' : ''}>‹</button>`);
    for (let i = 0; i < pages; i++) {
      const cls = i === cur ? 'clients-page-btn active' : 'clients-page-btn';
      btns.push(`<button class="${cls}" data-page="${i}">${i + 1}</button>`);
    }
    btns.push(`<button class="clients-page-btn" data-page="${Math.min(pages - 1, cur + 1)}" ${cur >= pages - 1 ? 'disabled' : ''}>›</button>`);
    els.clientsPagination.innerHTML = btns.join('');
    els.clientsPagination.querySelectorAll('.clients-page-btn').forEach((b) => {
      b.addEventListener('click', () => {
        const p = parseInt(b.dataset.page || '0', 10);
        if (!isNaN(p) && p !== clientsState.page) {
          clientsState.page = p;
          void loadClientsList();
        }
      });
    });
  }

  // ===== Client modal =====
  function switchClientTab(tab) {
    els.clientTabBar.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('tab-btn--active', b.dataset.tab === tab);
    });
    els.clientForm.hidden = tab !== 'info';
    els.clientHistoryTab.hidden = tab !== 'history';
    if (els.clientAnalyzesTab) els.clientAnalyzesTab.hidden = tab !== 'analyzes';
    if (tab === 'history') void loadClientHistory();
    if (tab === 'analyzes') void loadClientFiles();
  }

  async function loadClientHistory() {
    const phone = els.clPhone.value.trim();
    if (!phone) {
      els.clientHistoryList.innerHTML = '<div class="table-empty">Визитов не найдено</div>';
      return;
    }
    els.clientHistoryList.innerHTML = '<div class="table-empty">Загрузка…</div>';
    try {
      const res = await apiCall('GET', `/api/bookings?client_phone=${encodeURIComponent(phone)}&from=2000-01-01&to=2099-12-31&limit=100`);
      if (!res.ok || !res.data?.items?.length) {
        els.clientHistoryList.innerHTML = '<div class="table-empty">Визитов не найдено</div>';
        return;
      }
      const items = res.data.items;
      items.sort((a, b) => (b.starts_at || '').localeCompare(a.starts_at || ''));
      const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name]));
      els.clientHistoryList.innerHTML = items.map((b) => {
        const d = new Date(b.starts_at);
        const dateStr = isNaN(d.getTime()) ? '—' : `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`;
        const services = (b.services || []).map((s) => s.service_name).join(', ') || '—';
        const master = masterMap.get(b.master_id) || '—';
        const amount = b.total_price != null ? formatPrice(b.total_price) : '—';
        const st = STATUS_LABEL[b.status] || { ru: b.status, cls: '' };
        return `<div class="cl-history-item" data-id="${b.id}">
          <span class="cl-history-date">${dateStr}</span>
          <span class="cl-history-master">${escapeHtml(master)}</span>
          <span class="cl-history-services">${escapeHtml(services)}</span>
          <span class="cl-history-amount">
            <span class="cl-history-status pill ${st.cls}">${st.ru}</span>
            ${amount}
          </span>
        </div>`;
      }).join('');
      els.clientHistoryList.querySelectorAll('.cl-history-item').forEach((row) => {
        row.addEventListener('click', () => {
          const bk = items.find((b) => b.id === row.dataset.id);
          if (bk) { closeClientModal(); openBookingModal(bk); }
        });
      });
    } catch {
      els.clientHistoryList.innerHTML = '<div class="table-empty">Ошибка загрузки истории</div>';
    }
  }

  // ===== Client files (analyzes) =====


  async function loadClientFiles() {
    if (!_clCurrentId || !els.clFilesList) return;
    els.clFilesList.innerHTML = '<div class="table-empty">Загрузка…</div>';
    try {
      const res = await apiCall('GET', `/api/clients/${_clCurrentId}/files`);
      if (!res.ok) {
        els.clFilesList.innerHTML = '<div class="table-empty">Ошибка загрузки</div>';
        return;
      }
      const items = res.data?.items || [];
      if (!items.length) {
        els.clFilesList.innerHTML = '<div class="table-empty">Файлов нет. Попросите клиента загрузить анализы по ссылке или загрузите сами.</div>';
        return;
      }
      els.clFilesList.innerHTML = items.map((f) => {
        // В мед.карте дата сдачи важнее даты загрузки: файл нередко приносят
        // через недели после анализа. Если её ещё не проставили — показываем
        // дату загрузки и помечаем, что это она.
        const taken = f.taken_at ? new Date(f.taken_at) : null;
        const created = new Date(f.created_at);
        const d = taken || created;
        const dateStr = `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`;
        const dateLabel = taken ? dateStr : `${dateStr} (загружен)`;
        const isImage = f.mime_type?.startsWith('image/');
        const icon = f.mime_type === 'application/pdf' ? '📄' : (isImage ? '🖼' : '📎');
        const heading = f.title ? escapeHtml(f.title) : escapeHtml(f.file_name);
        const note = f.doctor_note
          ? `<div class="analyzes-file-note">${escapeHtml(f.doctor_note)}</div>` : '';
        return `<div class="analyzes-file-row" data-file-id="${f.id}">
          <span class="analyzes-file-icon">${icon}</span>
          <div class="analyzes-file-info">
            <span class="analyzes-file-name">${heading}</span>
            <span class="analyzes-file-meta">${dateLabel} · ${formatFileSize(f.file_size)} · ${escapeHtml(f.uploaded_by)}</span>
            ${note}
          </div>
          <div class="analyzes-file-actions">
            <a href="/api/clients/${_clCurrentId}/files/${f.id}" target="_blank" class="btn-ghost btn-sm" data-auth-link="${f.id}">Открыть</a>
            <button type="button" class="btn-ghost btn-sm analyzes-edit-btn" data-file-id="${f.id}" title="Дата и заключение">✎</button>
            <button type="button" class="btn-ghost btn-sm analyzes-del-btn" data-file-id="${f.id}" title="Удалить">✕</button>
          </div>
        </div>`;
      }).join('');
      // Authenticated download links need Authorization header — open via fetch blob
      els.clFilesList.querySelectorAll('[data-auth-link]').forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          void openFileBlob(_clCurrentId, a.dataset.authLink);
        });
      });
      // Delete buttons
      els.clFilesList.querySelectorAll('.analyzes-del-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('Удалить файл?')) return;
          await apiCall('DELETE', `/api/clients/${_clCurrentId}/files/${btn.dataset.fileId}`);
          void loadClientFiles();
        });
      });
      // Дата сдачи и заключение — форма разворачивается прямо в строке.
      // Отдельная модалка поверх карточки клиента наложилась бы на неё и
      // потребовала второй уровень фокус-ловушки.
      els.clFilesList.querySelectorAll('.analyzes-edit-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const row = btn.closest('.analyzes-file-row');
          const f = items.find((x) => x.id === btn.dataset.fileId);
          if (!row || !f || row.querySelector('.analyzes-edit-form')) return;
          openFileMetaForm(row, f);
        });
      });
    } catch {
      els.clFilesList.innerHTML = '<div class="table-empty">Ошибка загрузки</div>';
    }
  }

  // Форма правки мед.карты внутри строки файла: дата сдачи, название анализа,
  // заключение врача. Файл не перезаливается — уходит только PATCH метаданных.
  function openFileMetaForm(row, f) {
    const form = document.createElement('div');
    form.className = 'analyzes-edit-form';
    form.innerHTML = `
      <div class="analyzes-edit-grid">
        <div>
          <label>Дата сдачи</label>
          <input type="date" class="af-taken" value="${f.taken_at ? f.taken_at.slice(0, 10) : ''}" />
        </div>
        <div>
          <label>Название анализа</label>
          <input type="text" class="af-title" maxlength="200"
                 placeholder="Общий анализ крови" value="${f.title ? escapeHtml(f.title) : ''}" />
        </div>
      </div>
      <label>Заключение врача</label>
      <textarea class="af-note" rows="3" maxlength="2000"
                placeholder="Показатели, динамика, рекомендации">${f.doctor_note ? escapeHtml(f.doctor_note) : ''}</textarea>
      <div class="analyzes-edit-actions">
        <button type="button" class="btn-ghost btn-sm af-cancel">Отмена</button>
        <button type="button" class="btn-primary btn-sm af-save">Сохранить</button>
      </div>`;
    row.appendChild(form);
    form.querySelector('.af-title').focus();

    form.querySelector('.af-cancel').addEventListener('click', () => form.remove());
    form.querySelector('.af-save').addEventListener('click', async () => {
      const save = form.querySelector('.af-save');
      save.disabled = true;
      // Пустые поля шлём как null, а не '': на сервере null очищает значение,
      // а пустая строка осела бы в базе и печаталась бы в карточке.
      const body = {
        taken_at: form.querySelector('.af-taken').value || null,
        title: form.querySelector('.af-title').value.trim() || null,
        doctor_note: form.querySelector('.af-note').value.trim() || null,
      };
      const res = await apiCall('PATCH', `/api/clients/${_clCurrentId}/files/${f.id}`, body);
      if (res.ok) {
        toast('Сохранено');
        void loadClientFiles();
      } else {
        save.disabled = false;
        toast('Не удалось сохранить');
      }
    });
  }

  async function openFileBlob(clientId, fileId) {
    const token = store.access;
    try {
      const r = await fetch(`/api/clients/${clientId}/files/${fileId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) return;
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch { /* noop */ }
  }

  async function uploadClientFiles(files) {
    if (!_clCurrentId || !files.length) return;
    const MAX = 15 * 1024 * 1024;
    for (const file of files) {
      if (file.size > MAX) {
        toast(`Файл "${file.name}" слишком большой (макс. 15 МБ)`);
        continue;
      }
      const reader = new FileReader();
      const data_base64 = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await apiCall('POST', `/api/clients/${_clCurrentId}/files`, {
        file_name: file.name,
        mime_type: file.type,
        data_base64,
      });
    }
    void loadClientFiles();
  }

  async function getClientToken() {
    if (!_clCurrentId) return null;
    const res = await apiCall('GET', `/api/clients/${_clCurrentId}/upload-link`);
    return res.ok ? res.data?.upload_token : null;
  }

  async function copyPortalLink() {
    const token = await getClientToken();
    if (!token) { toast('Не удалось получить ссылку'); return; }
    const url = `${location.origin}/portal.html?t=${token}`;
    try {
      await navigator.clipboard.writeText(url);
      const btn = document.getElementById('clCopyPortalLink');
      if (btn) { btn.textContent = '✓ Скопировано'; setTimeout(() => { btn.innerHTML = '&#127968; Личный кабинет'; }, 2000); }
    } catch {
      prompt('Скопируйте ссылку на портал клиента:', url);
    }
  }

  async function copyUploadLink() {
    const token = await getClientToken();
    if (!token) { toast('Не удалось получить ссылку'); return; }
    const url = `${location.origin}/upload.html?token=${token}`;
    try {
      await navigator.clipboard.writeText(url);
      const btn = els.clCopyUploadLink;
      if (btn) { btn.textContent = '✓ Скопировано'; setTimeout(() => { btn.innerHTML = '&#128279; Загрузка файлов'; }, 2000); }
    } catch {
      prompt('Скопируйте ссылку:', url);
    }
  }

  async function openClientModal(id) {
    els.clientFormError.hidden = true;
    els.clientFormError.textContent = '';
    els.clientForm.reset();
    switchClientTab('info');
    _clCurrentId = id || null;
    if (id) {
      // Клиента может не быть в загруженной странице списка — например, когда
      // пришли из журнала. Раньше функция здесь молча выходила, и вместо
      // карточки пользователь оставался на общем списке клиентов.
      let c = clientsState.items.find((x) => x.id === id);
      if (!c) {
        const r = await apiCall('GET', `/api/clients/${id}`, null);
        if (!r.ok || !r.data) { toast('Не удалось открыть карточку клиента'); return; }
        c = r.data;
        clientsState.items = [...clientsState.items, c];
      }
      els.clientModalTitle.textContent = 'Клиент';
      els.clientId.value = c.id;
      {
        const fio = (c.full_name || '').trim().split(/\s+/);
        const setV = (id, v) => { const e = document.getElementById(id); if (e) e.value = v || ''; };
        setV('clLastName', fio[0]);
        setV('clFirstName', fio[1]);
        setV('clMiddleName', fio.slice(2).join(' '));
        setV('clFio', clFioLine());
      }
      els.clPhone.value = c.phone || '';
      els.clBirthday.value = c.birthday || '';
      els.clGender.value = c.gender || '';
      els.clEmail.value = c.email || '';
      els.clComment.value = c.comment || '';
      els.clientDelete.hidden = false;
      els.clientTabHistory.disabled = false;
      if (els.clientTabAnalyzes) els.clientTabAnalyzes.disabled = false;
      const waSendBtn = document.getElementById('clWaSendBtn');
      if (waSendBtn) { waSendBtn.hidden = !c.phone; waSendBtn.dataset.phone = c.phone || ''; }
      const waPortalBtn = document.getElementById('clWaSendPortalBtn');
      if (waPortalBtn) { waPortalBtn.hidden = !c.phone; waPortalBtn.dataset.phone = c.phone || ''; waPortalBtn.dataset.clientId = c.id; }
      // Show bonus section
      if (els.clBonusSection) {
        els.clBonusSection.hidden = false;
        if (els.clBonusDisplay) els.clBonusDisplay.textContent = formatPrice(Number(c.bonus_balance || 0)) + ' бонусов';
        if (els.clBonusAdjForm) els.clBonusAdjForm.hidden = true;
        if (els.clBonusAdjAmount) els.clBonusAdjAmount.value = '';
      }
      // Лицевой счёт (баланс)
      if (els.clBalanceSection) {
        els.clBalanceSection.hidden = false;
        if (els.clBalanceDisplay) els.clBalanceDisplay.textContent = formatPrice(Number(c.balance || 0));
        if (els.clBalanceTopupForm) els.clBalanceTopupForm.hidden = true;
        if (els.clBalanceAmount) els.clBalanceAmount.value = '';
        if (els.clBalanceNote) els.clBalanceNote.value = '';
        void loadClientBalance(c.id);
      }
    } else {
      if (els.clBalanceSection) els.clBalanceSection.hidden = true;
      els.clientModalTitle.textContent = 'Новый клиент';
      els.clientId.value = '';
      els.clientDelete.hidden = true;
      els.clientTabHistory.disabled = true;
      if (els.clientTabAnalyzes) els.clientTabAnalyzes.disabled = true;
      if (els.clBonusSection) els.clBonusSection.hidden = true;
      const waSendBtnNew = document.getElementById('clWaSendBtn');
      if (waSendBtnNew) waSendBtnNew.hidden = true;
    }
    // Открыта из формы записи — поднимаем над её модалкой.
    els.clientModalBackdrop.classList.toggle('modal-backdrop--stacked', isAddBookingOpen());
    els.clientModal.classList.toggle('modal--stacked', isAddBookingOpen());
    els.clientModalBackdrop.hidden = false;
    els.clientModal.hidden = false;
    _clientModalRelease = trapFocus(els.clientModal);
    setTimeout(() => document.getElementById('clFio')?.focus(), 50);
  }

  let _clientModalRelease = null;
  function closeClientModal() {
    _clientModalFromBooking = false;
    els.clientModalBackdrop.hidden = true;
    els.clientModal.hidden = true;
    if (_clientModalRelease) { _clientModalRelease(); _clientModalRelease = null; }
  }

  // Одно поле «ФИО одной строкой» раскладывается по полям.
  // Вводят в порядке «Имя Фамилия» — так говорят и так набирают.
  // В базе full_name при этом остаётся «Фамилия Имя Отчество»: этот формат
  // читают поиск, отчёты и все уже заведённые карточки, и менять его значило
  // бы разложить наперекрёст всех существующих клиентов.
  function clSpreadFio() {
    const parts = capitalizeName(document.getElementById('clFio')?.value).split(' ').filter(Boolean);
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    setV('clFirstName', parts[0]);
    setV('clLastName', parts[1]);
    setV('clMiddleName', parts.slice(2).join(' '));
  }

  // Обратная сборка строки ФИО из полей — в том же порядке, в котором её
  // вводят. Без этого при открытии карточки в строке оказалось бы
  // «Фамилия Имя», и правка строки поменяла бы имя с фамилией местами.
  function clFioLine() {
    const v = (id) => document.getElementById(id)?.value.trim() || '';
    return [v('clFirstName'), v('clLastName'), v('clMiddleName')].filter(Boolean).join(' ');
  }

  // Заглавные и в самих полях: их правят руками после раскладки, и капслок
  // или строчная первая буква иначе уедут в базу незамеченными.
  function clNormalizeNameField(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = capitalizeName(el.value);
  }

  document.getElementById('clFio')?.addEventListener('input', clSpreadFio);
  document.getElementById('clFio')?.addEventListener('blur', (e) => {
    e.target.value = capitalizeName(e.target.value);
  });
  ['clLastName', 'clFirstName', 'clMiddleName'].forEach((id) => {
    document.getElementById(id)?.addEventListener('blur', () => clNormalizeNameField(id));
  });

  async function submitClientForm(e) {
    e.preventDefault();
    els.clientFormError.hidden = true;
    const id = els.clientId.value.trim();
    // ФИО собирается из трёх необязательных полей: в базе остаётся единое
    // full_name, чтобы поиск и отчёты не менялись.
    const fullName = capitalizeName([
      document.getElementById('clLastName')?.value.trim(),
      document.getElementById('clFirstName')?.value.trim(),
      document.getElementById('clMiddleName')?.value.trim(),
    ].filter(Boolean).join(' '));
    const body = {
      full_name: fullName,
      phone: els.clPhone.value.trim(),
      birthday: els.clBirthday.value || null,
      gender: els.clGender.value || null,
      email: els.clEmail.value.trim() || null,
      comment: els.clComment.value.trim() || null,
    };
    if (!body.phone) {
      els.clientFormError.hidden = false;
      els.clientFormError.textContent = 'Телефон обязателен';
      return;
    }
    if (!body.full_name) body.full_name = 'Без имени';
    const res = id
      ? await apiCall('PUT', `/api/clients/${id}`, body)
      : await apiCall('POST', '/api/clients', body);
    if (!res.ok) {
      const code = res.data?.code;
      let msg = res.data?.error || 'Ошибка сохранения';
      if (code === 'phone_exists') msg = 'Клиент с таким телефоном уже есть';
      if (code === 'invalid_phone') msg = 'Некорректный телефон';
      els.clientFormError.hidden = false;
      els.clientFormError.textContent = msg;
      return;
    }
    clientsState.page = 0;
    if (!id) fillBookingClientAfterCreate(body);
    // Карточку завели из раздела «Новые номера» — привязываем к ней уже
    // накопленную переписку, иначе она осталась бы висеть безымянной.
    if (!id && _waPendingLink) {
      const newId = res.data?.id || res.data?.client?.id;
      const digits = _waPendingLink;
      _waPendingLink = null;
      if (newId) {
        const link = await apiCall('POST', `/api/whatsapp/messages/${newId}/link`, { phone: '+' + digits });
        if (link.ok) toast('Переписка привязана к клиенту');
        void loadWaUnlinked();
      }
    }
    closeClientModal();
    await loadClientsAll();
  }

  async function deleteClient() {
    const id = els.clientId.value.trim();
    if (!id) return;
    if (!confirm('Переместить клиента в категорию «Удалены»?')) return;
    const res = await apiCall('DELETE', `/api/clients/${id}`);
    if (!res.ok) {
      els.clientFormError.hidden = false;
      els.clientFormError.textContent = res.data?.error || 'Ошибка';
      return;
    }
    closeClientModal();
    await loadClientsAll();
  }

  // CSV-экспорт строится из текущей страницы. Для MVP достаточно — для полного
  // экспорта позже добавим серверный endpoint. ESC-last-row, BOM для Excel.
  function exportClientsCsv() {
    const a = document.createElement('a');
    a.href = '/api/clients/export.csv';
    a.download = `clients-${todayLocalISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function exportBookingsCsv() {
    const { from, to } = getJournalRange();
    const a = document.createElement('a');
    a.href = `/api/bookings/export.csv?from=${from}&to=${to}`;
    a.download = `bookings-${from}_${to}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  // ===== CSV Import =====

  let importParsedRows = [];
  let importColumnMap = {}; // { phone, full_name, email, gender, birthday, comment } → column index



  function openImportModal() {
    importParsedRows = [];
    importColumnMap = {};
    document.getElementById('importStep1').hidden = false;
    document.getElementById('importStep2').hidden = true;
    document.getElementById('importStep3').hidden = true;
    document.getElementById('importDoImport').hidden = true;
    document.getElementById('importFileInput').value = '';
    document.getElementById('importModalBackdrop').hidden = false;
    document.getElementById('importModal').hidden = false;
  }

  function closeImportModal() {
    document.getElementById('importModalBackdrop').hidden = true;
    document.getElementById('importModal').hidden = true;
  }

  function showImportPreview(rows) {
    if (!rows.length) { toast('Файл пустой'); return; }
    const headers = rows[0];
    importColumnMap = detectColumnMap(headers);
    importParsedRows = rows.slice(1).filter((r) => r.some(Boolean));

    document.getElementById('importStep1').hidden = true;
    document.getElementById('importStep2').hidden = false;
    document.getElementById('importDoImport').hidden = false;

    const info = document.getElementById('importPreviewInfo');
    const hasPh = 'phone' in importColumnMap;
    const hasNm = 'full_name' in importColumnMap;
    info.innerHTML = `Строк данных: <strong>${importParsedRows.length}</strong>. ` +
      (hasPh && hasNm
        ? `Колонки распознаны: ${Object.entries(importColumnMap).map(([k, v]) => `${headers[v]} → ${k}`).join(', ')}.`
        : `<span style="color:var(--danger)">⚠ Не найдены обязательные колонки «Телефон» и/или «Имя».</span>`);
    document.getElementById('importDoImport').disabled = !(hasPh && hasNm);

    // Preview table (first 5 rows)
    const tbl = document.getElementById('importPreviewTable');
    const preview = importParsedRows.slice(0, 5);
    tbl.innerHTML = `<thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>` +
      `<tbody>${preview.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  }

  async function doImport() {
    const btn = document.getElementById('importDoImport');
    btn.disabled = true;
    btn.textContent = 'Импортирую…';
    const m = importColumnMap;
    const apiRows = importParsedRows.map((r) => ({
      phone: r[m.phone] || '',
      full_name: r[m.full_name] || '',
      email: m.email != null ? r[m.email] : undefined,
      gender: m.gender != null ? r[m.gender] : undefined,
      birthday: m.birthday != null ? r[m.birthday] : undefined,
      comment: m.comment != null ? r[m.comment] : undefined,
    })).filter((r) => r.phone && r.full_name);

    try {
      const result = await apiCall('POST', '/api/clients/import', { rows: apiRows });
      document.getElementById('importStep2').hidden = true;
      document.getElementById('importStep3').hidden = false;
      const resEl = document.getElementById('importResultMsg');
      const detEl = document.getElementById('importResultDetail');
      resEl.innerHTML = `✅ Импорт завершён: создано <strong>${result.created}</strong>, обновлено <strong>${result.updated}</strong>`;
      if (result.errors?.length) {
        detEl.innerHTML = `<span style="color:var(--danger)">Ошибок: ${result.errors.length}</span>`;
      } else {
        detEl.textContent = `Всего обработано: ${result.total}`;
      }
      document.getElementById('importDoImport').hidden = true;
      void loadClientsAll();
    } catch (e) {
      toast('Ошибка импорта: ' + e.message);
      btn.disabled = false;
      btn.textContent = 'Импортировать';
    }
  }

  // Wire import modal
  document.getElementById('clientsImportBtn')?.addEventListener('click', () => {
    document.getElementById('clientsMoreMenu').hidden = true;
    openImportModal();
  });
  document.getElementById('importModalClose')?.addEventListener('click', closeImportModal);
  document.getElementById('importModalCancel')?.addEventListener('click', closeImportModal);
  document.getElementById('importModalBackdrop')?.addEventListener('click', closeImportModal);
  document.getElementById('importDoImport')?.addEventListener('click', doImport);

  document.getElementById('importFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => showImportPreview(parseCsv(ev.target.result));
    reader.readAsText(file, 'UTF-8');
  });

  const dropzone = document.getElementById('importDropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag-over'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => showImportPreview(parseCsv(ev.target.result));
      reader.readAsText(file, 'UTF-8');
    });
  }

  // ===== Bonus program =====

  // Cached bonus settings from company profile (single source of truth = settings_jsonb.bonus)
  let _bonusSettingsCache = null;
  const BONUS_DEFAULTS = { accrual_rate: 5, max_spend_pct: 30, enabled: true };

  function loadBonusSettings() {
    // If company profile already loaded (from Settings view), use it
    if (cachedCompanyProfile?.settings_jsonb?.bonus) {
      return { ...BONUS_DEFAULTS, ...cachedCompanyProfile.settings_jsonb.bonus };
    }
    // Fallback: use local cache if populated this session
    if (_bonusSettingsCache) return _bonusSettingsCache;
    // Last resort: old localStorage key for backwards compatibility
    try {
      const ls = JSON.parse(localStorage.getItem('samaya_bonus_settings_v1') || 'null');
      return ls ? { ...BONUS_DEFAULTS, ...ls } : BONUS_DEFAULTS;
    } catch { return BONUS_DEFAULTS; }
  }

  async function ensureBonusSettings() {
    if (cachedCompanyProfile?.settings_jsonb) return;
    const r = await setApi('GET', '/company');
    if (r.ok) {
      cachedCompanyProfile = r.data;
      _bonusSettingsCache = cachedCompanyProfile?.settings_jsonb?.bonus || null;
    }
  }

  async function saveBonusSettingsToDb(s) {
    await ensureBonusSettings();
    const settings = { ...(cachedCompanyProfile?.settings_jsonb || {}) };
    settings.bonus = s;
    const r = await setApi('PUT', '/company', { settings_jsonb: settings });
    if (r.ok) {
      cachedCompanyProfile = r.data;
      _bonusSettingsCache = s;
    }
    return r.ok;
  }

  function initBonusSettingsForm() {
    const s = loadBonusSettings();
    if (els.bonusAccrualRate) els.bonusAccrualRate.value = s.accrual_rate;
    if (els.bonusMaxSpend) els.bonusMaxSpend.value = s.max_spend_pct;
  }

  els.bonusSettingsSave?.addEventListener('click', async () => {
    const s = {
      accrual_rate: Math.max(0, Math.min(100, parseFloat(els.bonusAccrualRate?.value) || 0)),
      max_spend_pct: Math.max(0, Math.min(100, parseFloat(els.bonusMaxSpend?.value) || 0)),
      enabled: true,
    };
    const ok = await saveBonusSettingsToDb(s);
    if (els.bonusSettingsSaved) {
      els.bonusSettingsSaved.textContent = ok ? 'Сохранено ✓' : 'Ошибка сохранения';
      els.bonusSettingsSaved.hidden = false;
      setTimeout(() => { if (els.bonusSettingsSaved) els.bonusSettingsSaved.hidden = true; }, 2500);
    }
  });

  async function activateBonusTab() {
    await ensureBonusSettings();
    initBonusSettingsForm();
    const r = await apiCall('GET', '/api/clients?segment=all&limit=200');
    if (!r.ok || !r.data) return;
    const items = (r.data.items || [])
      .filter((c) => Number(c.bonus_balance) > 0)
      .sort((a, b) => Number(b.bonus_balance) - Number(a.bonus_balance))
      .slice(0, 50);
    if (els.bonusTopCounter) els.bonusTopCounter.textContent = String(items.length);
    if (!els.bonusTopList) return;
    if (!items.length) {
      els.bonusTopList.innerHTML = '<div class="empty">Нет клиентов с бонусным балансом.</div>';
      return;
    }
    els.bonusTopList.innerHTML = items.map((c) => `
      <div class="row-item">
        <div class="row-main">
          <div class="row-name">${escapeHtml(c.full_name)}</div>
          <div class="row-meta">${escapeHtml(c.phone)}${c.last_visit_at ? ' · Визит: ' + escapeHtml(c.last_visit_at.slice(0, 10)) : ''}</div>
        </div>
        <div class="row-stat fin-pos">${formatPrice(Number(c.bonus_balance))} бонусов</div>
      </div>
    `).join('');
  }

  // Сообщения: переключение каналов Instagram / WhatsApp.
  //
  // Канал выбирается вкладкой, а не отдельным пунктом бокового меню: это
  // один рабочий экран администратора, но две независимые панели. Раньше обе
  // рисовались разом, и список диалогов Instagram соседствовал с формой
  // рассылки WhatsApp — на экране четыре карточки, и нужную приходилось
  // искать глазами.
  let messagesActiveTab = 'instagram';

  function switchMessagesTab(tab) {
    messagesActiveTab = tab;
    document.querySelectorAll('#messagesSubnav .subnav-item[data-msg-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.msgTab === tab);
    });
    const ig = document.getElementById('msgTabInstagram');
    const wa = document.getElementById('msgTabWhatsapp');
    if (ig) ig.hidden = (tab !== 'instagram');
    if (wa) wa.hidden = (tab !== 'whatsapp');
    if (tab === 'whatsapp') startWaInbox();
    // Кампания живёт на сервере и переживает перезагрузку страницы. Без
    // этого вызова администратор, вернувшийся в раздел (или зашедший с
    // другого компьютера), не видел ни прогресса, ни кнопки «Остановить»,
    // и прервать отправку через интерфейс было нельзя.
    if (tab === 'instagram') igCampaignPoll();
  }

  document.getElementById('messagesSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-msg-tab]');
    if (!btn || btn.classList.contains('disabled')) return;
    switchMessagesTab(btn.dataset.msgTab);
  });

  // ===== AI ассистент: шаблоны, проверка, журнал =====
  //
  // Ассистент не генерирует текст — он выбирает тему и отдаёт готовый
  // ответ из шаблона. Поэтому раздел устроен вокруг редактирования текстов,
  // а не вокруг настройки модели: качество работы определяется тем, как
  // описаны темы, и это единственное, чем управляет владелец.

  let aiActiveTab = 'templates';
  let disposeAiDialogs = null;
  let aiTemplates = [];
  // Код быстрого шаблона: менеджер пишет его в поле ответа вместо текста.
  // Только цифры — обычное сообщение клиенту из одних цифр не состоит, а
  // буквенный код срабатывал бы на обычном слове.
  const SHORTCUT_RE = /^[0-9]{1,8}$/;
  // Какой шаблон ждёт подтверждения удаления. Inline вместо confirm():
  // админку открывают во встроенном браузере VS Code, где браузерные
  // диалоги заблокированы и кнопка выглядит мёртвой.
  let aiPendingDelete = null;

  function switchAiTab(tab) {
    if (tab === 'dialogs') {
      const claims = decodeJwt(store.access) || {};
      if (claims.role !== 'owner' && claims.permissions?.['ai.view'] !== true) return;
    }
    aiActiveTab = tab;
    document.querySelectorAll('#aiSubnav .subnav-item[data-ai-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.aiTab === tab);
    });
    const map = {
      templates: 'aiTabTemplates', control: 'aiTabControl', price: 'aiTabPrice', try: 'aiTabTry',
      dialogs: 'aiTabDialogs', log: 'aiTabLog', telegram: 'aiTabTelegram',
    };
    for (const [key, id] of Object.entries(map)) {
      const el = document.getElementById(id);
      if (el) el.hidden = (key !== tab);
    }
    disposeAiDialogs?.();
    disposeAiDialogs = tab === 'dialogs' ? showAiDialogs(document.getElementById(map.dialogs), apiCall) : null;
    if (tab === 'control') void loadAiControl(document.getElementById(map.control), apiCall, () => decodeJwt(store.access)?.role === 'owner');
    if (tab === 'log') void loadAiLog();
    if (tab === 'telegram') void loadAiTelegram();
    if (tab === 'price') void loadAiPrice();
  }

  document.getElementById('aiSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-tab]');
    if (!btn || btn.classList.contains('disabled')) return;
    switchAiTab(btn.dataset.aiTab);
  });

  // ===== Прайс ассистента =====
  //
  // Редактор устроен строкой-аккордеоном: список зон, у каждой кнопка
  // «Изменить», которая раскрывает поля прямо под строкой. Модальных окон
  // и confirm() здесь нет сознательно — админку открывают во встроенном
  // браузере VS Code, где браузерные диалоги заблокированы.
  let aiPriceItems = [];

  function priceMoney(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ') : '—';
  }

  /** Короткая сводка цен зоны для свёрнутой строки. */
  function priceSummary(z) {
    if (!z.by_weight) {
      return `Каспийск ${priceMoney(z.price_kaspiysk)} ₽ · Москва ${priceMoney(z.price_moscow)} ₽`;
    }
    const n = (z.steps || []).length;
    if (!n) return 'ступени не заданы — зона не считается';
    const first = z.steps[0];
    const last = z.steps[n - 1];
    return `по весу, ${n} ступ.: от ${priceMoney(first.price_kaspiysk)} до ${priceMoney(last.price_moscow)} ₽`;
  }

  async function loadAiPrice() {
    const box = document.getElementById('aiPriceList');
    if (!box) return;
    box.innerHTML = '<div class="hint">Загружаю…</div>';
    const r = await apiCall('GET', '/api/salons/ai/price');
    if (!r.ok) {
      box.innerHTML = `<div class="hint">Не удалось загрузить прайс: ${escapeHtml(r.error || '')}</div>`;
      return;
    }
    aiPriceItems = r.data?.items || [];
    const counter = document.getElementById('aiPriceCounter');
    if (counter) counter.textContent = String(aiPriceItems.length);
    renderAiPrice();
  }

  function renderAiPrice() {
    const box = document.getElementById('aiPriceList');
    if (!box) return;
    if (!aiPriceItems.length) {
      box.innerHTML = '<div class="hint">Прайс пуст — ассистент считает по встроенным ценам.</div>';
      return;
    }
    box.innerHTML = aiPriceItems.map((z) => `
      <div class="ai-tpl-card ai-price-row${z.enabled ? '' : ' is-off'}" data-zone="${escapeHtml(z.zone_key)}">
        <div class="ai-tpl-card-head">
          <span class="ai-tpl-card-title">${escapeHtml(z.title)}</span>
          ${z.enabled ? '' : '<span class="ai-mode-tag is-off">не в прайсе</span>'}
          <span class="ai-tpl-card-actions">
            <button type="button" class="btn-ghost btn-xs" data-price-edit="${escapeHtml(z.zone_key)}">Изменить</button>
          </span>
        </div>
        <div class="ai-price-sum">${escapeHtml(priceSummary(z))}</div>
        ${z.note ? `<div class="hint">${escapeHtml(z.note)}</div>` : ''}
        ${z.by_weight ? '' : `<div class="hint">В тексте шаблона: <code>{цена:${escapeHtml(z.zone_key)}:каспийск}</code></div>`}
        <div class="ai-price-form" data-price-form="${escapeHtml(z.zone_key)}" hidden></div>
      </div>
    `).join('');
  }

  /** Поля правки одной зоны. Рисуем по запросу — форм столько, сколько открыто. */
  function renderPriceForm(z) {
    const steps = (z.steps || []).map((s, i) => `
      <div class="ai-price-step" data-step="${i}">
        <label>до веса
          <input type="number" min="0" max="500" step="0.1" data-step-weight
                 value="${s.max_weight == null ? '' : escapeHtml(String(s.max_weight))}"
                 placeholder="и выше">
        </label>
        <label>Каспийск
          <input type="number" min="0" step="1000" data-step-kaspiysk
                 value="${escapeHtml(String(Number(s.price_kaspiysk)))}">
        </label>
        <label>Москва
          <input type="number" min="0" step="1000" data-step-moscow
                 value="${escapeHtml(String(Number(s.price_moscow)))}">
        </label>
        <button type="button" class="btn-ghost btn-xs" data-step-del>×</button>
      </div>
    `).join('');

    return `
      <div class="ai-price-fields">
        <label>Название, как видит клиент
          <input type="text" maxlength="300" data-zone-title value="${escapeHtml(z.title)}">
        </label>
        <label>Примечание рядом с ценой (можно пусто)
          <input type="text" maxlength="500" data-zone-note value="${escapeHtml(z.note || '')}">
        </label>
        <label class="ai-price-check">
          <input type="checkbox" data-zone-enabled ${z.enabled ? 'checked' : ''}>
          зона в прайсе (сняв галочку, ассистент перестанет её считать)
        </label>
        <label class="ai-price-check">
          <input type="checkbox" data-zone-byweight ${z.by_weight ? 'checked' : ''}>
          цена зависит от веса
        </label>

        <div class="ai-price-flat" ${z.by_weight ? 'hidden' : ''}>
          <label>Каспийск, ₽
            <input type="number" min="0" step="1000" data-zone-kaspiysk
                   value="${z.price_kaspiysk == null ? '' : escapeHtml(String(Number(z.price_kaspiysk)))}">
          </label>
          <label>Москва, ₽
            <input type="number" min="0" step="1000" data-zone-moscow
                   value="${z.price_moscow == null ? '' : escapeHtml(String(Number(z.price_moscow)))}">
          </label>
        </div>

        <div class="ai-price-steps" ${z.by_weight ? '' : 'hidden'}>
          <div class="hint">
            Ступени по порядку. «до веса» — верхняя граница включительно;
            у последней ступени поле оставьте пустым — это «и выше».
          </div>
          <div data-steps-box>${steps}</div>
          <button type="button" class="btn-ghost btn-xs" data-step-add>+ ступень</button>
        </div>

        <div class="ai-price-actions">
          <button type="button" class="btn-primary btn-xs" data-price-save>Сохранить</button>
          <button type="button" class="btn-ghost btn-xs" data-price-cancel>Отмена</button>
          <span class="hint" data-price-msg></span>
        </div>
      </div>
    `;
  }

  document.getElementById('aiPriceList')?.addEventListener('click', async (e) => {
    const row = e.target.closest('.ai-price-row');
    if (!row) return;
    const key = row.dataset.zone;
    const form = row.querySelector('[data-price-form]');
    const zone = aiPriceItems.find(z => z.zone_key === key);
    if (!zone || !form) return;

    if (e.target.closest('[data-price-edit]')) {
      if (!form.hidden) { form.hidden = true; form.innerHTML = ''; return; }
      form.innerHTML = renderPriceForm(zone);
      form.hidden = false;
      return;
    }
    if (e.target.closest('[data-price-cancel]')) {
      form.hidden = true; form.innerHTML = '';
      return;
    }
    if (e.target.closest('[data-step-del]')) {
      e.target.closest('.ai-price-step')?.remove();
      return;
    }
    if (e.target.closest('[data-step-add]')) {
      const box = form.querySelector('[data-steps-box]');
      if (!box) return;
      const div = document.createElement('div');
      div.className = 'ai-price-step';
      div.innerHTML = `
        <label>до веса <input type="number" min="0" max="500" step="0.1" data-step-weight placeholder="и выше"></label>
        <label>Каспийск <input type="number" min="0" step="1000" data-step-kaspiysk value="0"></label>
        <label>Москва <input type="number" min="0" step="1000" data-step-moscow value="0"></label>
        <button type="button" class="btn-ghost btn-xs" data-step-del>×</button>`;
      box.appendChild(div);
      return;
    }
    if (e.target.closest('[data-price-save]')) {
      const msg = form.querySelector('[data-price-msg]');
      const byWeight = !!form.querySelector('[data-zone-byweight]')?.checked;
      const num = (el) => {
        const v = String(el?.value ?? '').trim();
        return v === '' ? null : Number(v);
      };
      const payload = {
        title: form.querySelector('[data-zone-title]')?.value.trim() || '',
        note: form.querySelector('[data-zone-note]')?.value.trim() || null,
        enabled: !!form.querySelector('[data-zone-enabled]')?.checked,
        by_weight: byWeight,
        price_kaspiysk: byWeight ? null : num(form.querySelector('[data-zone-kaspiysk]')),
        price_moscow: byWeight ? null : num(form.querySelector('[data-zone-moscow]')),
        steps: byWeight ? [...form.querySelectorAll('.ai-price-step')].map(s => ({
          max_weight: num(s.querySelector('[data-step-weight]')),
          price_kaspiysk: Number(s.querySelector('[data-step-kaspiysk]')?.value || 0),
          price_moscow: Number(s.querySelector('[data-step-moscow]')?.value || 0),
        })) : undefined,
      };
      if (!payload.title) { if (msg) msg.textContent = 'Укажите название зоны'; return; }
      // Проверяем на стороне формы то же, что сервер: иначе администратор
      // получит короткое «validation» и не поймёт, какое поле виновато.
      if (byWeight && !payload.steps.length) {
        if (msg) msg.textContent = 'Добавьте хотя бы одну ступень или снимите «цена зависит от веса»';
        return;
      }
      if (!byWeight && (payload.price_kaspiysk == null || payload.price_moscow == null)) {
        if (msg) msg.textContent = 'Заполните цену для обоих городов';
        return;
      }
      if (msg) msg.textContent = 'Сохраняю…';
      const r = await apiCall('PUT', `/api/salons/ai/price/${encodeURIComponent(key)}`, payload);
      if (!r.ok) {
        if (msg) msg.textContent = r.error || 'не сохранилось';
        return;
      }
      toast('Прайс обновлён');
      await loadAiPrice();
    }
  });

  // Переключатель «цена зависит от веса» показывает нужный блок: без этого
  // администратор заполняет ступени у фиксированной зоны и не понимает,
  // почему они не сохранились.
  document.getElementById('aiPriceList')?.addEventListener('change', (e) => {
    if (!e.target.matches('[data-zone-byweight]')) return;
    const form = e.target.closest('.ai-price-form');
    if (!form) return;
    const on = e.target.checked;
    form.querySelector('.ai-price-flat')?.toggleAttribute('hidden', on);
    form.querySelector('.ai-price-steps')?.toggleAttribute('hidden', !on);
  });

  async function loadAiStatus() {
    const pill = document.getElementById('aiStatusPill');
    if (!pill) return;
    const r = await apiCall('GET', '/api/salons/ai/status');
    if (!r.ok) {
      pill.textContent = 'нет доступа';
      pill.className = 'pill pill-mute';
      return;
    }
    const s = r.data || {};
    if (!s.classifier_ready) {
      // Без ключа классификатора ассистент не определит тему вообще —
      // это первое, что нужно увидеть, разбираясь «почему бот молчит».
      pill.textContent = 'классификатор не настроен';
      pill.className = 'pill pill-warn';
      return;
    }
    pill.textContent = `${s.templates_autosend} из ${s.templates_enabled} отвечают сами`;
    pill.className = 'pill pill-ok';
  }

  // ===== Уведомления в Telegram =====
  const AI_TG_CHANNELS = [
    { key: 'instagram', title: 'Instagram Direct' },
    { key: 'whatsapp', title: 'WhatsApp' },
  ];

  async function loadAiTelegram() {
    const box = document.getElementById('aiTgChannels');
    const state = document.getElementById('aiTgTokenState');
    if (!box) return;
    const r = await apiCall('GET', '/api/salons/ai/telegram');
    if (!r.ok) { box.innerHTML = '<div class="hint">Не удалось загрузить настройки.</div>'; return; }
    const items = r.data?.items || [];
    if (state) {
      state.textContent = r.data?.bot_configured
        ? 'бот подключён ' + (r.data.bot_hint || '')
        : 'бот не подключён';
    }
    // Группа обычно одна: если бот её уже видел, подставляем id сразу —
    // переписывать четырнадцать цифр из списка ниже незачем.
    const onlyChat = r.data?.only_chat_id || '';
    box.innerHTML = AI_TG_CHANNELS.map((ch) => {
      const cur = items.find((x) => x.channel === ch.key) || {};
      if (!cur.chat_id && onlyChat) cur.chat_id = onlyChat;
      const on = cur.enabled ? 'checked' : '';
      return '<div class="card" style="padding:12px;margin-bottom:10px;">'
        + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">'
        + '<b>' + escapeHtml(ch.title) + '</b>'
        + '<label style="margin-left:auto;font-size:13px;">'
        + '<input type="checkbox" data-tg-on="' + ch.key + '" ' + on + ' /> слать уведомления</label>'
        + '</div>'
        + '<div class="form-row" style="gap:10px;align-items:flex-end;">'
        + '<label class="field" style="max-width:220px;"><span>id группы</span>'
        + '<input type="text" data-tg-chat="' + ch.key + '" value="' + escapeHtml(cur.chat_id || '')
        + '" placeholder="-1001234567890" /></label>'
        + '<label class="field" style="max-width:150px;"><span>id темы</span>'
        + '<input type="number" data-tg-thread="' + ch.key + '" value="' + escapeHtml(cur.thread_id ?? '')
        + '" placeholder="необязательно" /></label>'
        + '<button type="button" class="btn-primary btn-sm" data-tg-save="' + ch.key + '">Сохранить</button>'
        + '<button type="button" class="btn-ghost btn-sm" data-tg-test="' + ch.key + '">Проверить</button>'
        + '<span class="hint" data-tg-state="' + ch.key + '"></span>'
        + '</div></div>';
    }).join('');
  }

  // Токен сохраняем отдельно от групп: он общий для обоих каналов, и
  // пересохранять его при каждой правке id группы незачем.
  document.getElementById('aiTgTokenSave')?.addEventListener('click', async () => {
    const inp = document.getElementById('aiTgToken');
    const state = document.getElementById('aiTgTokenState');
    const token = String(inp?.value || '').trim();
    if (!token) { if (state) state.textContent = 'вставьте токен'; return; }
    if (state) state.textContent = 'проверяю…';
    const r = await apiCall('PUT', '/api/salons/integrations/telegram', { token });
    if (!r.ok) {
      if (state) state.textContent = r.data?.error || 'не удалось сохранить';
      return;
    }
    if (inp) inp.value = '';
    await loadAiTelegram();
  });

  document.getElementById('aiTgChannels')?.addEventListener('click', async (e) => {
    const saveBtn = e.target.closest('[data-tg-save]');
    const testBtn = e.target.closest('[data-tg-test]');
    const ch = saveBtn?.dataset.tgSave || testBtn?.dataset.tgTest;
    if (!ch) return;
    const state = document.querySelector('[data-tg-state="' + ch + '"]');
    if (saveBtn) {
      const chat = document.querySelector('[data-tg-chat="' + ch + '"]')?.value.trim() || '';
      const thr = document.querySelector('[data-tg-thread="' + ch + '"]')?.value.trim() || '';
      const on = document.querySelector('[data-tg-on="' + ch + '"]')?.checked || false;
      // Частая путаница: id группы (-100…, 14 цифр) вставляют в поле темы.
      // Сервер отвечает коротким «validation», по которому не догадаться.
      if (thr && (Number(thr) < 1 || thr.length > 7)) {
        if (state) state.textContent = 'в поле «id темы» попал id группы — тема это небольшое число, например 5';
        return;
      }
      if (!chat) {
        if (state) state.textContent = 'заполните id группы (вида -100…)';
        return;
      }
      if (state) state.textContent = 'сохраняю…';
      const r = await apiCall('PUT', '/api/salons/ai/telegram/' + ch, {
        chat_id: chat || null,
        thread_id: thr ? Number(thr) : null,
        enabled: on,
      });
      if (state) state.textContent = r.ok ? 'сохранено' : (r.data?.error || 'ошибка');
      return;
    }
    // Проверка связи: без неё ошибка в id группы всплывёт только тогда,
    // когда клиент уже ждёт ответа, а уведомление молча не дошло.
    if (state) state.textContent = 'отправляю…';
    const r = await apiCall('POST', '/api/salons/ai/telegram/' + ch + '/test', {});
    if (state) {
      state.textContent = r.ok && r.data?.ok
        ? 'сообщение отправлено'
        : 'не дошло: ' + (r.data?.reason || r.data?.error || 'ошибка');
    }
  });

  document.getElementById('aiTgDetect')?.addEventListener('click', async () => {
    const state = document.getElementById('aiTgDetectState');
    const list = document.getElementById('aiTgDetected');
    if (state) state.textContent = 'ищу…';
    const r = await apiCall('GET', '/api/salons/ai/telegram/detect');
    if (!r.ok || !r.data?.ok) {
      if (state) state.textContent = r.data?.reason || 'не удалось';
      return;
    }
    const items = r.data.items || [];
    if (state) {
      state.textContent = items.length
        ? ''
        : 'ничего не нашлось — напишите в нужную тему любое сообщение и повторите';
    }
    if (list) {
      list.innerHTML = items.map((it) => {
        const where = it.topic_name
          ? 'тема «' + escapeHtml(it.topic_name) + '»'
          : (it.thread_id
            ? 'тема ' + it.thread_id
            : 'общая тема (General)');
        // Кнопки подстановки: переписывать id из восемнадцати цифр руками —
        // верный способ ошибиться и потом искать, почему не доходит.
        const fill = ['instagram', 'whatsapp'].map((ch) => '<button type="button" '
          + 'class="btn-ghost btn-sm" data-tg-fill="' + ch + '" '
          + 'data-chat="' + escapeHtml(it.chat_id) + '" '
          + 'data-thread="' + escapeHtml(it.thread_id ?? '') + '">в '
          + (ch === 'instagram' ? 'Instagram' : 'WhatsApp') + '</button>').join(' ');
        return '<div class="data-row" style="align-items:center;"><div style="flex:1;">'
          + '<b>' + escapeHtml(it.chat_title) + '</b> · ' + where
          + '<div class="hint">id группы: ' + escapeHtml(it.chat_id)
          + (it.thread_id ? ' · id темы: ' + it.thread_id : '')
          + (it.last_text ? ' · «' + escapeHtml(it.last_text) + '»' : '')
          + '</div></div><div style="display:flex;gap:6px;">' + fill + '</div></div>';
      }).join('');
    }
  });

  // Подставить найденные id в карточку канала.
  document.getElementById('aiTgDetected')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tg-fill]');
    if (!btn) return;
    const ch = btn.dataset.tgFill;
    const chat = document.querySelector('[data-tg-chat="' + ch + '"]');
    const thr = document.querySelector('[data-tg-thread="' + ch + '"]');
    if (chat) chat.value = btn.dataset.chat || '';
    if (thr) thr.value = btn.dataset.thread || '';
    const on = document.querySelector('[data-tg-on="' + ch + '"]');
    if (on) on.checked = true;
    const state = document.querySelector('[data-tg-state="' + ch + '"]');
    if (state) state.textContent = 'подставлено — нажмите «Сохранить»';
  });

  // ===== Режим обкатки =====
  // Пока клиника присматривается к ответам, ассистент должен писать только
  // своим. Настройка живёт в БД, а не в конфиге сервера: включать её —
  // решение владельца, а не повод идти к разработчику.
  let aiTestUsers = [];

  function renderAiTestUsers() {
    const box = document.getElementById('aiTestList');
    if (!box) return;
    if (!aiTestUsers.length) {
      box.innerHTML = '<div class="hint" style="color:#991b1b;">Список пуст — ассистент не отвечает никому.</div>';
      return;
    }
    box.innerHTML = aiTestUsers.map((u) => `
      <div class="row-item" style="padding:6px 10px;">
        <div class="row-main"><div class="row-name">@${escapeHtml(u)}</div></div>
        <button type="button" class="btn-ghost btn-sm ai-test-reset" data-u="${escapeHtml(u)}">Сброс</button>
        <button type="button" class="fin-del-btn ai-test-del" data-u="${escapeHtml(u)}" aria-label="Убрать">×</button>
      </div>`).join('');
    box.querySelectorAll('.ai-test-del').forEach((b) => {
      b.addEventListener('click', () => {
        void saveAiChannel(true, aiTestUsers.filter(x => x !== b.dataset.u));
      });
    });
    // Сброс состояния разговора: ассистент забывает названную цену и то,
    // что уже показывал схемы зон. Нужен, чтобы прогнать сценарий заново
    // на том же аккаунте — иначе на повторный вопрос приходит готовый
    // расчёт, а картинки не отправляются вовсе (они раз на диалог).
    //
    // Подтверждение — второе нажатие той же кнопки, а не confirm():
    // браузерные диалоги заблокированы во встроенном браузере VS Code, и
    // кнопка там выглядела бы мёртвой.
    box.querySelectorAll('.ai-test-reset').forEach((b) => {
      b.addEventListener('click', () => { void resetAiTestUser(b); });
    });
  }

  let aiChannelTestMode=null,aiChannelRead=null;
  async function loadAiChannel() {
    const chk = document.getElementById('aiTestMode');
    if (!chk) return;
    aiChannelTestMode=null;
    aiChannelRead=apiCall('GET', '/api/salons/ai/channel');
    const r = await aiChannelRead;
    if (!r.ok) return;
    aiChannelTestMode=typeof r.data?.test_mode==='boolean'?r.data.test_mode:null;
    const on = !!r.data?.test_mode;
    chk.checked = on;
    const box = document.getElementById('aiTestBox');
    if (box) box.hidden = !on;
    aiTestUsers = r.data?.test_users || [];
    renderAiTestUsers();
    const hint = document.getElementById('aiTestHint');
    if (hint) {
      hint.textContent = on
        ? (aiTestUsers.length ? `отвечает только им (${aiTestUsers.length})` : 'список пуст — не отвечает никому')
        : 'отвечает всем клиентам';
    }
  }

  async function saveAiChannel(testMode, users) {
    const msg = document.getElementById('aiTestMsg');
    const r = await apiCall('PUT', '/api/salons/ai/channel', {
      test_mode: testMode,
      ...(users !== undefined ? { test_users: users } : {}),
    });
    if (r.ok) {
      await loadAiChannel();
      if (msg) { msg.textContent = 'Сохранено'; setTimeout(() => { msg.textContent = ''; }, 2000); }
    } else if (msg) {
      // Техническое слово из ответа сервера («internal») пользователю
      // ничего не говорит — показываем человеческий текст.
      const raw = r.data?.error || '';
      msg.textContent = (!raw || raw === 'internal' || raw.length < 4)
        ? 'Не удалось сохранить — попробуйте ещё раз'
        : raw;
    }
    return r.ok;
  }

  document.getElementById('aiTestMode')?.addEventListener('change', (e) => {
    const on = e.target.checked;
    const box = document.getElementById('aiTestBox');
    if (box) box.hidden = !on;
    void saveAiChannel(on);
  });

  /**
   * Сброс состояния разговора у тестового аккаунта.
   *
   * Подтверждение делается ДВУМЯ нажатиями той же кнопки, а не confirm():
   * админка открывается во встроенном браузере VS Code, где браузерные
   * диалоги заблокированы — там кнопка с confirm() выглядит мёртвой.
   */
  async function resetAiTestUser(btn) {
    const msg = document.getElementById('aiTestMsg');
    const user = btn.dataset.u;

    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Точно?';
      btn.classList.add('btn-danger');
      // Передумал — через 4 секунды кнопка возвращается в обычный вид,
      // иначе «взведённая» кнопка так и останется ждать случайного клика.
      btn._t = setTimeout(() => {
        btn.dataset.armed = '';
        btn.textContent = 'Сброс';
        btn.classList.remove('btn-danger');
      }, 4000);
      return;
    }

    clearTimeout(btn._t);
    btn.dataset.armed = '';
    btn.classList.remove('btn-danger');
    btn.textContent = '…';
    btn.disabled = true;

    const r = await apiCall('POST', '/api/salons/ai/channel/reset', { username: user });
    btn.disabled = false;
    btn.textContent = 'Сброс';

    if (!r.ok) {
      if (msg) {
        const raw = r.data?.error || '';
        msg.textContent = (!raw || raw === 'internal' || raw.length < 4)
          ? 'Не удалось сбросить — попробуйте ещё раз'
          : raw;
        setTimeout(() => { msg.textContent = ''; }, 4000);
      }
      return;
    }
    if (msg) {
      // Говорим, что именно сброшено: «готово» без подробностей не
      // отличает «забыли цену» от «диалога вообще не нашли».
      msg.textContent = r.data?.found
        ? `@${user}: сброшено (цена ${r.data.cleared?.price || 0}, схемы ${r.data.cleared?.intro || 0})`
        : `@${user}: переписки ещё не было — сбрасывать нечего`;
      setTimeout(() => { msg.textContent = ''; }, 5000);
    }
  }

  async function addAiTestUser() {
    const inp = document.getElementById('aiTestUser');
    const msg = document.getElementById('aiTestMsg');
    if (!inp) return;
    // Собачку снимаем здесь же: её ставят по привычке, а сравнение идёт
    // с «голым» ником из профиля Instagram.
    const u = inp.value.trim().replace(/^@/, '').toLowerCase();
    if (!u) return;
    if (aiTestUsers.includes(u)) {
      if (msg) { msg.textContent = 'Уже в списке'; setTimeout(() => { msg.textContent = ''; }, 2000); }
      inp.value = '';
      return;
    }
    if (await saveAiChannel(true, [...aiTestUsers, u])) inp.value = '';
  }

  document.getElementById('aiTestAdd')?.addEventListener('click', () => { void addAiTestUser(); });
  document.getElementById('aiTestUser')?.addEventListener('keydown', (e) => {
    // Enter в поле — тот же «Добавить»: иначе форма проглатывает нажатие.
    if (e.key === 'Enter') { e.preventDefault(); void addAiTestUser(); }
  });

  async function loadAiTemplates() {
    const r = await apiCall('GET', '/api/salons/ai/templates');
    aiTemplates = r.ok ? (r.data?.items || []) : [];
    renderAiTemplates();
  }

  function renderAiTemplates() {
    const list = document.getElementById('aiTplList');
    const counter = document.getElementById('aiTplCounter');
    const claims = decodeJwt(store.access) || {};
    const manage = claims.role === 'owner' || claims.permissions?.['ai.manage'] === true;
    const view = claims.role === 'owner' || (claims.permissions?.['ai.view'] === true);
    document.getElementById('aiTplAddBtn').hidden = !manage;
    if (counter) counter.textContent = String(aiTemplates.length);
    if (!list) return;
    if (!view) { list.textContent = 'Нет доступа к настройкам ассистента'; return; }
    list.innerHTML = aiTemplates.length ? aiTemplates.map(t => `
      <div class="ai-tpl-card scenario-list-row">
        <button type="button" class="ai-tpl-card-title btn-ghost" data-open="${escapeHtml(t.id)}">${escapeHtml(t.title)}</button>
        <span class="hint scenario-list-status" aria-label="Общие ограничения шаблона">
          ${t.shortcut ? '<span class="scenario-list-badge">Код ' + escapeHtml(String(t.shortcut)) + '</span>' : ''}
          <span class="scenario-list-badge ${t.enabled ? 'is-enabled' : 'is-disabled'}">${t.enabled ? 'Включён' : 'Выключен'}</span>
          <span class="scenario-list-badge ${t.autosend ? 'is-auto' : ''}" title="Общее разрешение автоотправки; обкатка и ограничения сценария действуют отдельно">${t.autosend ? 'Авто' : 'Без авто'}</span>
        </span>
        <button type="button" class="btn-ghost btn-sm ai-tpl-edit" data-id="${escapeHtml(t.id)}">Настроить</button>
      </div>`).join('') : '<div class="empty">Шаблонов пока нет. Создайте свой шаблон.</div>';
    list.querySelectorAll('[data-open],.ai-tpl-edit').forEach(b => b.onclick = () => openAiTplForm(b.dataset.id || b.dataset.open));
  }

  function openAiTplForm(id) {
    const claims = decodeJwt(store.access) || {};
    const canManage = claims.role === 'owner' || claims.permissions?.['ai.manage'] === true;
    if (claims.role !== 'owner' && !(claims.permissions?.['ai.view'] === true)) return;
    if (!id) { openTemplateEditor({ api: apiCall, canManage, reload: loadAiTemplates }); return; }
    const template = aiTemplates.find(t => t.id === id);
    if (!template) return;
    void openScenarioSettings({ template, api: apiCall, upload: apiUpload, thumb: aiTplThumb,
      canManage, isOwner: claims.role === 'owner', reload: loadAiTemplates,
      getTestMode: async()=>{await aiChannelRead;return aiChannelTestMode;},
      editTemplate: (options={}) => openTemplateEditor({ template, api: apiCall, canManage, reload: loadAiTemplates, ...options }) });
  }

  // Режим ответа одним значением вместо двух флажков: «включён» и
  // «автоотправка» по отдельности давали бессмысленные сочетания.
  function aiTplMode(t) {
    if (t.enabled === false) return 'off';
    return t.autosend ? 'auto' : 'draft';
  }

  function aiTplSyncMode() {
    const mode = document.querySelector('input[name="aiTplMode"]:checked')?.value || 'draft';
    document.getElementById('aiTplEnabled').checked = mode !== 'off';
    document.getElementById('aiTplAutosend').checked = mode === 'auto';
    const warn = document.getElementById('aiTplModeWarn');
    if (warn) {
      // Подсказываем только там, где автоответ рискован: по словам в названии
      // и описании темы. Это совет, а не запрет.
      const txt = (document.getElementById('aiTplTitle').value + ' ' + document.getElementById('aiTplMatcher').value).toLowerCase();
      warn.hidden = !(mode === 'auto' && /цен|стоим|прайс|здоров|противопок|беремен|жалоб|возврат|болит|аллерг/.test(txt));
    }
    aiTplPreview();
  }

  // Предпросмотр как в мессенджере: пример вопроса берём из «ёлочек» в
  // описании темы, ответ — из текста с подставленным именем.
  function aiTplPreview() {
    const matcher = document.getElementById('aiTplMatcher')?.value || '';
    const body = document.getElementById('aiTplBody')?.value.trim() || '';
    const ex = matcher.match(/«([^»]{2,120})»/);
    const inEl = document.getElementById('aiTplPrevIn');
    const outEl = document.getElementById('aiTplPrevOut');
    const meta = document.getElementById('aiTplPrevMeta');
    if (inEl) inEl.textContent = ex ? ex[1] : 'Пример вопроса появится, если указать его в «ёлочках» в шаге 2';
    if (inEl) inEl.classList.toggle('is-placeholder', !ex);
    if (outEl) {
      // Строки «--- фото: имя» клиент увидит отдельными фото-сообщениями,
      // а не текстом — в предпросмотре показываем их значком.
      const shown = body
        .replace(/^\s*---\s*фото:\s*(.+)$/gim, '📷 [фото]')
        .replace(/^\s*---\s*текст\s*$/gim, '')
        .replace(/\n{3,}/g, '\n\n').trim();
      outEl.textContent = body ? shown.replace(/\{name\}/g, 'Амина') : 'Здесь появится ответ';
      outEl.classList.toggle('is-placeholder', !body);
    }
    const mode = document.querySelector('input[name="aiTplMode"]:checked')?.value || 'draft';
    if (meta) {
      meta.textContent = { auto: 'уйдёт сразу, без проверки', draft: 'сначала увидит администратор', off: 'не отправится — тема выключена' }[mode];
      meta.className = 'ai-preview-meta is-' + mode;
    }
    document.querySelector('.ai-preview-chat')?.classList.toggle('is-off', mode === 'off');
  }

  document.querySelectorAll('input[name="aiTplMode"]').forEach((r) => r.addEventListener('change', aiTplSyncMode));
  ['aiTplMatcher', 'aiTplBody'].forEach((id) => document.getElementById(id)?.addEventListener('input', aiTplPreview));
  ['aiTplTitle', 'aiTplMatcher'].forEach((id) => document.getElementById(id)?.addEventListener('input', aiTplSyncMode));
  document.getElementById('aiTplInsertName')?.addEventListener('click', () => {
    const ta = document.getElementById('aiTplBody');
    if (!ta) return;
    const at = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, at) + '{name}' + ta.value.slice(ta.selectionEnd ?? at);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = at + 6;
    aiTplPreview();
  });

  function aiTplSetMsg(text, kind) {
    const el = document.getElementById('aiTplMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.color = kind === 'error' ? '#b91c1c' : (kind === 'ok' ? '#16a34a' : '');
  }

  document.getElementById('aiTplAddBtn')?.addEventListener('click', () => openAiTplForm(null));
  document.getElementById('aiTplCancel')?.addEventListener('click', () => {
    const form = document.getElementById('aiTplForm');
    if (form) form.hidden = true;
  });

  document.getElementById('aiTplSave')?.addEventListener('click', () => { void aiTplSubmit(); });

  /**
   * Сохранить форму шаблона. keepOpen — не закрывать форму: так сохраняем
   * новый шаблон перед загрузкой фото (файлу нужен id шаблона).
   */
  async function aiTplSubmit({ keepOpen = false } = {}) {
    aiTplSyncMode();
    const id = document.getElementById('aiTplId').value;
    const payload = {
      title: document.getElementById('aiTplTitle').value.trim(),
      matcher: document.getElementById('aiTplMatcher').value.trim(),
      body: document.getElementById('aiTplBody').value.trim(),
      autosend: document.getElementById('aiTplAutosend').checked,
      enabled: document.getElementById('aiTplEnabled').checked,
      // Пустое поле = снять код. Отправляем именно пустую строку: сервер
      // переводит её в NULL, а undefined в PUT означал бы «не менять».
      shortcut: (document.getElementById('aiTplShortcut')?.value || '').trim(),
      sort_order: Number(document.getElementById('aiTplOrder').value) || 100,
    };
    // Ключ темы в запрос не кладём: при создании его генерирует сервер из
    // названия, при правке он неизменен.

    if (!payload.title) { aiTplSetMsg('Укажите название темы', 'error'); return null; }
    if (payload.matcher.length < 10) {
      aiTplSetMsg('Опишите подробнее, когда применять тему — от этого зависит точность', 'error'); return null;
    }
    if (!payload.body) { aiTplSetMsg('Напишите текст ответа', 'error'); return null; }
    if (payload.shortcut && !/^[0-9]{1,8}$/.test(payload.shortcut)) {
      aiTplSetMsg('Код быстрого шаблона — только цифры (например 000)', 'error'); return null;
    }

    aiTplSetMsg('Сохраняю…');
    const r = id
      ? await apiCall('PUT', `/api/salons/ai/templates/${id}`, payload)
      : await apiCall('POST', '/api/salons/ai/templates', payload);

    if (!r.ok) {
      aiTplSetMsg(r.data?.error || r.data?.message || 'Не удалось сохранить', 'error');
      return null;
    }
    if (keepOpen) {
      document.getElementById('aiTplId').value = r.data?.id || id;
      aiTplSetMsg('Шаблон сохранён', 'ok');
    } else {
      document.getElementById('aiTplForm').hidden = true;
      toast(id ? 'Шаблон изменён' : 'Шаблон добавлен');
    }
    await loadAiTemplates();
    void loadAiStatus();
    return r.data;
  }

  // ── Фото в шаблоне ассистента ──
  // Файл уходит на сервер сразу, а сервер дописывает в текст строку
  // «--- фото: имя». Порядок строк в тексте = порядок сообщений клиенту.

  /** Имена фото из текста шаблона, по порядку. */
  function aiTplPhotoNames(body) {
    return [...String(body || '').matchAll(/^\s*---\s*фото:\s*(.+)$/gim)].map(m => m[1].trim());
  }

  // Миниатюры тянем с токеном: <img src> заголовок авторизации не передаёт.
  const aiTplThumbCache = new Map();
  async function aiTplThumb(name) {
    if (aiTplThumbCache.has(name)) return aiTplThumbCache.get(name);
    let url = null;
    try {
      const r = await fetch(`/api/salons/ai/asset/${encodeURIComponent(name)}`, {
        headers: { Authorization: `Bearer ${store.access}` },
      });
      if (r.ok) url = URL.createObjectURL(await r.blob());
    } catch (_e) { /* без миниатюры, только имя */ }
    aiTplThumbCache.set(name, url);
    return url;
  }

  function aiTplRenderImages() {
    const box = document.getElementById('aiTplImages');
    if (!box) return;
    const names = aiTplPhotoNames(document.getElementById('aiTplBody')?.value);
    box.innerHTML = names.map((n, i) => `
      <span class="ai-sc-img" data-name="${escapeHtml(n)}">
        <img class="ai-tpl-img-thumb" alt="" data-thumb="${escapeHtml(n)}">
        <span class="ai-tpl-img-name" title="${escapeHtml(n)}">${i + 1}. ${escapeHtml(n)}</span>
        <button type="button" class="ai-sc-img-del" data-name="${escapeHtml(n)}" aria-label="Убрать фото ${escapeHtml(n)}">×</button>
      </span>`).join('');
    box.querySelectorAll('img[data-thumb]').forEach(async (img) => {
      const url = await aiTplThumb(img.dataset.thumb);
      if (url) img.src = url; else img.replaceWith(Object.assign(document.createElement('span'), { className: 'ai-tpl-img-thumb', textContent: '📷' }));
    });
  }

  document.getElementById('aiTplBody')?.addEventListener('input', aiTplRenderImages);

  document.getElementById('aiTplImages')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ai-sc-img-del');
    if (!btn) return;
    const ta = document.getElementById('aiTplBody');
    const esc = btn.dataset.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Убираем только строку разметки — файл может использоваться в другом шаблоне.
    ta.value = ta.value.split(/\r?\n/).filter(l => !new RegExp(`^\\s*---\\s*фото:\\s*${esc}\\s*$`, 'i').test(l)).join('\n');
    aiTplRenderImages();
    aiTplPreview();
    aiTplSetMsg('Фото убрано из текста. Нажмите «Сохранить».');
  });

  document.getElementById('aiTplAddPhoto')?.addEventListener('click', () => {
    document.getElementById('aiTplFile')?.click();
  });

  document.getElementById('aiTplFile')?.addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    const bad = files.find(f => !/^image\/(jpeg|png|webp)$/.test(f.type));
    if (bad) { aiTplSetMsg(`«${bad.name}»: поддерживаются JPG, PNG, WEBP`, 'error'); return; }
    const big = files.find(f => f.size > 25 * 1024 * 1024);
    if (big) { aiTplSetMsg(`«${big.name}» больше 25 МБ`, 'error'); return; }

    // Сначала сохраняем текст формы: сервер дописывает фото к телу из базы,
    // и несохранённые правки иначе затёрлись бы. Новому шаблону это ещё и
    // даёт id, к которому привязывается файл.
    const saved = await aiTplSubmit({ keepOpen: true });
    if (!saved) return;
    const id = document.getElementById('aiTplId').value;

    for (const [i, file] of files.entries()) {
      aiTplSetMsg(`Загружаю фото ${i + 1} из ${files.length}…`);
      try {
        const res = await fetch(`/api/salons/ai/templates/${encodeURIComponent(id)}/image`, {
          method: 'POST',
          headers: { 'Content-Type': file.type, Authorization: `Bearer ${store.access}` },
          body: file,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { aiTplSetMsg(data?.message || data?.error || `Не удалось: код ${res.status}`, 'error'); return; }
        // Показываем тело, которое вернул сервер, а не свою догадку.
        document.getElementById('aiTplBody').value = data.body || '';
      } catch (err) {
        aiTplSetMsg(String(err?.message || err), 'error'); return;
      }
    }
    aiTplRenderImages();
    aiTplPreview();
    aiTplSetMsg(files.length > 1 ? `Добавлено фото: ${files.length}` : 'Фото добавлено в конец шаблона', 'ok');
    await loadAiTemplates();
  });

  // ── Проверка на примере ──

  document.getElementById('aiTryBtn')?.addEventListener('click', async () => {
    const text = document.getElementById('aiTryText').value.trim();
    const out = document.getElementById('aiTryResult');
    const msg = document.getElementById('aiTryMsg');
    if (!text) { if (msg) msg.textContent = 'Введите сообщение'; return; }

    if (msg) msg.textContent = 'Определяю тему…';
    if (out) out.innerHTML = '';
    const r = await apiCall('POST', '/api/salons/ai/try', { text });
    if (msg) msg.textContent = '';

    if (!r.ok) {
      if (out) out.innerHTML = `<div class="empty" style="color:#991b1b;">${escapeHtml(r.data?.error || 'Не удалось проверить')}</div>`;
      return;
    }
    if (out) out.innerHTML = renderAiDecision(r.data);
  });

  // Карточка решения. Показывает не только ответ, но и действие с причиной:
  // без причины непонятно, почему уверенно определённая тема всё равно
  // уходит администратору.
  function renderAiDecision(d) {
    const actions = {
      sent: ['отправит сам', '#16a34a'],
      draft: ['черновик администратору', '#b45309'],
      skipped: ['отвечать не будет', '#6b7280'],
      failed: ['сбой', '#b91c1c'],
    };
    const [label, color] = actions[d.action] || [d.action, ''];
    const conf = Number(d.confidence || 0);

    const rows = [];
    rows.push(`<div><b>Тема:</b> ${escapeHtml(d.title || d.topic || '—')}</div>`);
    rows.push(`<div><b>Уверенность:</b> ${conf.toFixed(2)}</div>`);
    rows.push(`<div><b>Действие:</b> <span style="color:${color};">${escapeHtml(label)}</span></div>`);
    if (d.reason) rows.push(`<div><b>Почему:</b> ${escapeHtml(d.reason)}</div>`);
    if (d.reply) {
      rows.push(`<div style="margin-top:8px;"><b>Ответ клиенту:</b></div>
        <div class="empty" style="margin-top:4px;text-align:left;">${escapeHtml(d.reply)}</div>`);
    }
    return `<div class="card" style="background:#faf8f7;"><div style="padding:4px 2px;">${rows.join('')}</div></div>`;
  }

  // ── Журнал ──

  async function loadAiLog() {
    const list = document.getElementById('aiLogList');
    if (!list) return;
    list.innerHTML = '<div class="empty">Загружаю…</div>';
    const r = await apiCall('GET', '/api/salons/ai/log?limit=50');
    if (!r.ok) { list.innerHTML = '<div class="empty">Нет доступа к журналу</div>'; return; }

    const items = r.data?.items || [];
    if (!items.length) {
      list.innerHTML = '<div class="empty">Записей пока нет: ассистент ещё не отвечал на сообщения.</div>';
      return;
    }
    const actions = { sent: 'отправлено', draft: 'черновик', skipped: 'пропущено', failed: 'сбой' };
    list.innerHTML = items.map((l) => {
      const conf = l.confidence == null ? '—' : Number(l.confidence).toFixed(2);
      const when = new Date(l.created_at).toLocaleString('ru-RU');
      return `
        <div class="row-item" style="align-items:flex-start;">
          <div class="row-main">
            <div class="row-name">${escapeHtml((l.incoming || '').slice(0, 120))}</div>
            <div class="row-meta" style="margin-top:2px;">
              ${escapeHtml(l.title || l.topic || 'тема не определена')} ·
              уверенность ${conf} ·
              ${escapeHtml(actions[l.action] || l.action)}
              ${l.reason ? ' · ' + escapeHtml(l.reason) : ''}
            </div>
            <div class="row-meta" style="opacity:.7;">${escapeHtml(when)} · ${escapeHtml(l.channel || '')}</div>
          </div>
        </div>`;
    }).join('');
  }

  document.getElementById('aiLogRefresh')?.addEventListener('click', () => void loadAiLog());

  // Clients sub-tab switching (list / bonus)
  let clientsActiveTab = 'list';

  function switchClientsTab(tab) {
    clientsActiveTab = tab;
    document.querySelectorAll('#clientsSubnav .subnav-item[data-clients-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.clientsTab === tab);
    });
    const listEl = document.getElementById('clientsTabList');
    if (listEl) listEl.hidden = (tab !== 'list');
    if (els.clientsTabBonus) els.clientsTabBonus.hidden = (tab !== 'bonus');
    if (tab === 'bonus') void activateBonusTab();
  }

  els.clientsSubnav?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-clients-tab]');
    if (!btn || btn.classList.contains('disabled')) return;
    switchClientsTab(btn.dataset.clientsTab);
  });

  // Client modal bonus section
  let _clCurrentId = null; // set by openClientModal, used for bonus adj

  // ===== Лицевой счёт клиента: загрузка счетов + история, пополнение =====
  async function loadClientBalance(clientId) {
    if (els.clBalanceAccount) {
      const ra = await apiCall('GET', '/api/finance/accounts');
      const accs = ra.ok ? (ra.data?.items || []) : [];
      els.clBalanceAccount.innerHTML = '<option value="">— счёт (нал/безнал) —</option>'
        + accs.filter((a) => a.is_active !== false)
            .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${a.type === 'cash' ? 'нал' : 'безнал'})</option>`).join('');
    }
    if (els.clBalanceOps) {
      const ro = await apiCall('GET', `/api/clients/${clientId}/balance/operations`);
      const ops = ro.ok ? (ro.data?.items || []) : [];
      els.clBalanceOps.innerHTML = ops.length
        ? ops.map((o) => {
            const sign = (o.kind === 'topup' || o.kind === 'refund') ? '+' : (o.kind === 'charge' ? '−' : '');
            const pm = o.payment_method === 'cash' ? 'нал' : o.payment_method === 'cashless' ? 'безнал' : '';
            const date = new Date(o.created_at).toLocaleDateString('ru-RU');
            const label = o.kind === 'topup' ? 'Пополнение' : o.kind === 'charge' ? 'Списание' : o.kind === 'refund' ? 'Возврат' : 'Коррекция';
            return `<div class="cl-balance-op"><span>${date} · ${label}${pm ? ' · ' + pm : ''}${o.note ? ' · ' + escapeHtml(o.note) : ''}</span><b>${sign}${formatPrice(o.amount)}</b></div>`;
          }).join('')
        : '<div class="empty" style="padding:8px 0;font-size:var(--fs-sm)">Операций пока нет.</div>';
    }
  }
  els.clBalanceTopupBtn?.addEventListener('click', () => {
    if (els.clBalanceTopupForm) { els.clBalanceTopupForm.hidden = !els.clBalanceTopupForm.hidden; els.clBalanceAmount?.focus(); }
  });
  els.clBalanceCancel?.addEventListener('click', () => { if (els.clBalanceTopupForm) els.clBalanceTopupForm.hidden = true; });
  els.clBalanceSave?.addEventListener('click', async () => {
    const id = _clCurrentId;
    if (!id) return;
    const amount = Number(els.clBalanceAmount?.value);
    const account_id = els.clBalanceAccount?.value || null;
    const note = els.clBalanceNote?.value?.trim() || undefined;
    if (!amount || amount <= 0) { toast('Введите сумму пополнения'); return; }
    const r = await apiCall('POST', `/api/clients/${id}/balance/topup`, { amount, account_id, note });
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    if (els.clBalanceDisplay) els.clBalanceDisplay.textContent = formatPrice(Number(r.data?.balance || 0));
    if (els.clBalanceTopupForm) els.clBalanceTopupForm.hidden = true;
    if (els.clBalanceAmount) els.clBalanceAmount.value = '';
    if (els.clBalanceNote) els.clBalanceNote.value = '';
    const c = clientsState.items.find((x) => x.id === id);
    if (c) c.balance = r.data?.balance;
    toast('Баланс пополнен');
    void loadClientBalance(id);
  });

  els.clBonusAdjBtn?.addEventListener('click', () => {
    if (els.clBonusAdjForm) els.clBonusAdjForm.hidden = false;
    els.clBonusAdjAmount?.focus();
  });
  els.clBonusAdjCancel?.addEventListener('click', () => {
    if (els.clBonusAdjForm) els.clBonusAdjForm.hidden = true;
    if (els.clBonusAdjAmount) els.clBonusAdjAmount.value = '';
    if (els.clBonusAdjNote) els.clBonusAdjNote.value = '';
  });
  els.clBonusAdjSave?.addEventListener('click', async () => {
    if (!_clCurrentId) return;
    const delta = parseFloat(els.clBonusAdjAmount?.value) || 0;
    if (delta === 0) { toast('Введите сумму изменения.'); return; }
    const existing = clientsState.items.find((c) => c.id === _clCurrentId);
    const currentBalance = Number(existing?.bonus_balance || 0);
    const newBalance = Math.max(0, currentBalance + delta);
    const r = await apiCall('PATCH', `/api/clients/${_clCurrentId}`, { bonus_balance: newBalance });
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    if (els.clBonusDisplay) els.clBonusDisplay.textContent = formatPrice(newBalance) + ' бонусов';
    if (els.clBonusAdjForm) els.clBonusAdjForm.hidden = true;
    if (els.clBonusAdjAmount) els.clBonusAdjAmount.value = '';
    if (els.clBonusAdjNote) els.clBonusAdjNote.value = '';
    // Update local cache
    if (existing) existing.bonus_balance = String(newBalance);
  });

  // Wire up clients view UI events (один раз при загрузке)
  if (els.clientsSearch) {
    els.clientsSearch.addEventListener('input', () => {
      clearTimeout(clientsState.searchTimer);
      clientsState.searchTimer = setTimeout(() => {
        clientsState.search = els.clientsSearch.value.trim();
        clientsState.page = 0;
        void loadClientsList();
      }, 300);
    });
  }
  if (els.clientsAddBtn) {
    els.clientsAddBtn.addEventListener('click', () => openClientModal(null));
  }
  if (els.clientForm) els.clientForm.addEventListener('submit', submitClientForm);
  if (els.clientCancel) els.clientCancel.addEventListener('click', closeClientModal);
  if (els.clientModalClose) els.clientModalClose.addEventListener('click', closeClientModal);
  if (els.clientModalBackdrop) els.clientModalBackdrop.addEventListener('click', closeClientModal);
  if (els.clientDelete) els.clientDelete.addEventListener('click', deleteClient);

  document.getElementById('clWaSendPortalBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('clWaSendPortalBtn');
    const phone = btn?.dataset.phone || '';
    if (!phone) return;
    btn.disabled = true;
    btn.textContent = '⏳';
    try {
      const tokenRes = await apiCall('GET', `/api/clients/${btn.dataset.clientId}/upload-link`);
      if (!tokenRes.ok) { toast('Не удалось получить токен портала'); return; }
      const portalUrl = `${location.origin}/portal.html?t=${tokenRes.data.upload_token}`;
      const message = `Здравствуйте! Ваш личный кабинет Samaya — история визитов, бонусы и онлайн-запись: ${portalUrl}`;
      const r = await apiCall('POST', '/api/whatsapp/send', { phone, message });
      if (r.ok) {
        btn.textContent = '✓ Отправлено';
        setTimeout(() => { btn.textContent = '🏠 Портал в WA'; btn.disabled = false; }, 3000);
      } else {
        toast('Ошибка: ' + (r.data?.error || r.status));
        btn.disabled = false;
        btn.innerHTML = '&#127968; Портал в WA';
      }
    } catch {
      btn.disabled = false;
      btn.innerHTML = '&#127968; Портал в WA';
    }
  });

// ── Переписка WhatsApp в карточке клиента ──
// История берётся из базы (whatsapp.messages), а не из окна браузера: чтение
// страницы занимает секунды и требует, чтобы сеанс был свободен.
let _waChatState = { clientId: '', phone: '' };
let _waChatTimer = null;
let _waChatSyncAt = 0;
// Номер, ждущий привязки после сохранения новой карточки клиента.
let _waPendingLink = null;

async function openWaChat(clientId, phone) {
  _waChatState = { clientId, phone };
  const backdrop = document.getElementById('waChatBackdrop');
  const modal = document.getElementById('waChatModal');
  const title = document.getElementById('waChatTitle');
  // В заголовке имя клиента, а номер — второй строкой: менеджер узнаёт человека
  // по имени, а не по цифрам.
  const name = document.getElementById('clFio')?.value?.trim();
  if (title) {
    title.innerHTML = name
      ? 'Переписка с клиентом ' + escapeHtml(name)
        + ' <span class="wa-chat-phone">' + escapeHtml(phone) + '</span>'
      : 'Переписка WhatsApp · ' + escapeHtml(phone);
  }
  if (backdrop) backdrop.hidden = false;
  if (modal) modal.hidden = false;
  await loadWaChat();
  // Пока окно открыто — подтягиваем новые сообщения. Интервал короткий:
  // администратор ведёт живой диалог и ждёт ответ клиента здесь, а не в
  // телефоне. Нагрузки это не создаёт — читаем из базы, а не со страницы.
  if (_waChatTimer) clearInterval(_waChatTimer);
  _waChatTimer = setInterval(() => void loadWaChat(true), 5000);
}

function closeWaChat() {
  const backdrop = document.getElementById('waChatBackdrop');
  const modal = document.getElementById('waChatModal');
  if (backdrop) backdrop.hidden = true;
  if (modal) modal.hidden = true;
  if (_waChatTimer) { clearInterval(_waChatTimer); _waChatTimer = null; }
  // Останавливаем поток кадров живого окна, если он был запущен.
  const frame = document.getElementById('waChatLiveFrame');
  const wrap = document.getElementById('waChatLiveWrap');
  if (frame && wrap && !wrap.hidden) {
    frame.src = 'about:blank';
    wrap.hidden = true;
    const btn = document.getElementById('waChatLive');
    if (btn) btn.textContent = 'Открыть окно WhatsApp';
  }
}

/**
 * Разметка вложения WhatsApp.
 *
 * Фото и видео показываем прямо в переписке, а не ссылкой «вложение»:
 * администратору нужно видеть присланное фото сразу, не открывая вкладку.
 * Голосовые — проигрывателем. Документы и случаи, когда файл скачать не
 * удалось, остаются ссылкой.
 *
 * Одна функция на оба списка (карточка клиента и раздел «Сообщения»):
 * раньше разметка была продублирована, и правка в одном месте не доходила
 * до второго.
 */
function waMediaHtml(m) {
  if (!m.has_media) return '';
  const url = '/api/whatsapp/media/' + encodeURIComponent(m.wa_id);
  const kind = m.msg_type;
  const mime = m.media_mime || '';

  // ВАЖНО: адрес кладём в data-media, а НЕ в src.
  //
  // <img src>, <video src> и <audio src> не отправляют заголовок
  // Authorization, а файл отдаёт наш сервис за Kong и требует токен. Прямая
  // ссылка возвращает 401, браузер рисует значок битой картинки, ошибки в
  // консоли нет — выглядит как «вложения пропали», хотя файл на диске цел.
  // Настоящий src подставляет waLoadMedia() после fetch с токеном.
  if (kind === 'image' || /^image\//.test(mime)) {
    return '<span class="wa-media-link" data-wa-save="' + url + '" role="button" tabindex="0" title="Сохранить">'
      + '<img class="wa-media-img" data-wa-media="' + url + '" alt="фото"></span>';
  }
  if (kind === 'video' || /^video\//.test(mime)) {
    // У видео со страницы доступен только кадр-превью: сам файл WhatsApp
    // отдаёт после нажатия в своём окне. Показываем кадр с пометкой, а не
    // битый плеер.
    return '<span class="wa-media-link is-video" data-wa-save="' + url + '" role="button" tabindex="0" title="Сохранить">'
      + '<img class="wa-media-img" data-wa-media="' + url + '" alt="видео">'
      + '<span class="wa-media-play" aria-hidden="true">▶</span></span>';
  }
  if (kind === 'voice' || /^audio\//.test(mime)) {
    return '<audio class="wa-media-audio" controls preload="none" data-wa-media="' + url + '"></audio>';
  }
  const label = kind === 'document' ? (m.media_name || 'документ') : (m.media_name || 'вложение');
  return '<span class="wa-media" data-wa-save="' + url + '" role="button" tabindex="0">'
    + escapeHtml(label) + '</span>';
}

/**
 * Подставить вложения WhatsApp, скачав их с токеном.
 *
 * Тот же приём, что у вложений Instagram и записей разговоров: тянем файл
 * через fetch и подставляем blob. Созданные ссылки освобождаем при
 * следующей отрисовке — иначе за день переписки вкладка наберёт десятки
 * мегабайт.
 */
const _waBlobs = new Map();
async function waLoadMedia(root) {
  for (const [, u] of _waBlobs) URL.revokeObjectURL(u);
  _waBlobs.clear();

  for (const el of root.querySelectorAll('[data-wa-media]')) {
    const src = el.getAttribute('data-wa-media');
    try {
      const res = await fetch(src, { headers: { Authorization: `Bearer ${store.access}` } });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const u = URL.createObjectURL(blob);
      _waBlobs.set(src, u);
      el.src = u;
    } catch {
      // Файла нет или нет доступа — честная подпись вместо битой картинки.
      const note = document.createElement('span');
      note.className = 'wa-media-missing';
      note.textContent = 'вложение недоступно';
      el.replaceWith(note);
    }
  }

  // Сохранение в архив: тем же токеном, с принудительным скачиванием.
  for (const node of root.querySelectorAll('[data-wa-save]')) {
    node.addEventListener('click', async () => {
      const src = node.getAttribute('data-wa-save');
      try {
        const res = await fetch(`${src}?download=1`, {
          headers: { Authorization: `Bearer ${store.access}` },
        });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        const u = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = u;
        // Имя берём из заголовка, иначе браузер сохранит файл без расширения.
        const cd = res.headers.get('content-disposition') || '';
        const mm = /filename="([^"]+)"/.exec(cd);
        link.download = mm ? decodeURIComponent(mm[1]) : 'whatsapp-вложение';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(u), 10_000);
      } catch (err) {
        toast(`Не удалось скачать вложение (${err.message})`);
      }
    });
  }
}

async function loadWaChat(silent = false) {
  const list = document.getElementById('waChatList');
  const status = document.getElementById('waChatStatus');
  if (!list) return;
  // При автообновлении не мигаем «Загрузка…» — иначе переписка дёргается
  // каждые 15 секунд.
  if (!silent) list.innerHTML = '<div class="wa-chat-empty">Загрузка…</div>';

  // Пока окно открыто, просим сервис дочитать именно этот чат: иначе ответ
  // клиента дождётся только следующего общего обхода (до 15 минут).
  // Синхронизация идёт реже отрисовки: чтение страницы занимает секунды и
  // занимает единственный сеанс, а список из базы обновляем часто и дёшево.
  const nowTs = Date.now();
  if (_waChatState.phone && nowTs - _waChatSyncAt > 12000) {
    _waChatSyncAt = nowTs;
    try {
      await apiCall('POST', '/api/whatsapp/sync', { phone: _waChatState.phone });
    } catch { /* сеанс занят — покажем то, что уже есть в базе */ }
  }

  // Статус сеанса показываем сразу: если WhatsApp не подключён или аккаунт
  // ограничен, администратор должен понять это до попытки ответить.
  try {
    const st = await apiCall('GET', '/api/whatsapp/status');
    if (status) {
      const ready = st.data?.ready;
      status.textContent = ready ? 'WhatsApp подключён' : 'WhatsApp не подключён — отправка недоступна';
      status.className = 'wa-chat-status' + (ready ? ' is-ok' : ' is-warn');
    }
  } catch { /* статус не критичен для показа истории */ }

  if (!_waChatState.clientId) {
    list.innerHTML = '<div class="wa-chat-empty">Сохраните клиента, чтобы вести переписку.</div>';
    return;
  }
  try {
    const r = await apiCall('GET', '/api/whatsapp/messages/' + _waChatState.clientId);
    const items = r.data?.items || [];
    if (!items.length) {
      list.innerHTML = '<div class="wa-chat-empty">Сообщений пока нет.</div>';
      return;
    }
    // Если администратор отлистал переписку вверх, автообновление не должно
    // дёргать его вниз — прокручиваем только когда он и так внизу.
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    const clientName = document.getElementById('clFio')?.value?.trim() || 'Клиент';

    let lastDay = '';
    const parts = [];
    for (const m of items) {
      const dt = m.sent_at ? new Date(m.sent_at) : null;
      const day = dt ? dt.toLocaleDateString('ru-RU') : '';
      // Разделитель дат: без него переписка за разные дни сливается.
      if (day && day !== lastDay) {
        parts.push('<div class="wa-day">' + escapeHtml(day) + '</div>');
        lastDay = day;
      }
      const out = m.from_me;
      // За одним номером работают посменно: у исходящих показываем, кто
      // ответил. Подписи нет у старых сообщений и у автонапоминаний —
      // там остаётся нейтральное «Мы».
      const who = out
        ? (m.author_name ? escapeHtml(m.author_name) : 'Мы')
        : escapeHtml(clientName);
      const time = dt ? dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
      const body = escapeHtml(m.body || '');
      const media = waMediaHtml(m);
      parts.push(
        '<div class="wa-msg' + (out ? ' wa-msg--out' : ' wa-msg--in') + '">'
        + '<div class="wa-msg-who">' + who + '</div>'
        + '<div class="wa-msg-body">' + body + media + '</div>'
        + '<div class="wa-msg-time">' + time + '</div></div>',
      );
    }
    list.innerHTML = parts.join('');
    // Вложения подставляем ПОСЛЕ вставки разметки: до неё элементов ещё нет.
    void waLoadMedia(list);
    if (atBottom || !silent) list.scrollTop = list.scrollHeight;
  } catch (e) {
    list.innerHTML = '<div class="wa-chat-empty">Не удалось загрузить: ' + escapeHtml(String(e.message || e)) + '</div>';
  }
}

async function sendWaChat() {
  const input = document.getElementById('waChatInput');
  const btn = document.getElementById('waChatSend');
  const message = (input?.value || '').trim();
  if (!message || !_waChatState.phone) return;
  if (btn) btn.disabled = true;
  try {
    // Сообщение из одних цифр — код быстрого шаблона, а не текст клиенту.
    // Отправляет сервис: у части шаблонов в теле есть фотографии, их
    // подстановкой текста в поле не отправишь.
    const isCode = /^[0-9]{1,8}$/.test(message);
    const r = isCode
      ? await apiCall('POST', '/api/whatsapp/send-shortcut', { phone: _waChatState.phone, code: message })
      : await apiCall('POST', '/api/whatsapp/send', { phone: _waChatState.phone, message });
    if (r.ok) {
      if (input) input.value = '';
      toast(isCode
        ? `Отправлен шаблон «${r.data?.title || message}»`
        : 'Сообщение отправлено');
      await loadWaChat();
    } else {
      // Причину показываем прямо в окне, а не только всплывашкой: тост легко
      // пропустить, и тогда нажатие выглядит как «ничего не произошло».
      const why = r.data?.error || ('код ' + r.status);
      const status = document.getElementById('waChatStatus');
      if (status) {
        status.textContent = 'Не отправлено: ' + why;
        status.className = 'wa-chat-status is-warn';
      }
      toast('Не отправлено: ' + why);
    }
  } catch (e) {
    const why = String(e?.message || e);
    const status = document.getElementById('waChatStatus');
    if (status) {
      status.textContent = 'Не отправлено: ' + why;
      status.className = 'wa-chat-status is-warn';
    }
    toast('Не отправлено: ' + why);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ── Уведомления о новых сообщениях WhatsApp ──
// Опрашиваем базу, а не окно WhatsApp: опрос идёт из браузера каждого
// менеджера, и трогать единственный сеанс на каждый такой запрос нельзя.
let _waNotifySince = null;
let _waNotifyTimer = null;

function startWaNotifications() {
  if (_waNotifyTimer) return;
  // Точку отсчёта берём с момента открытия админки: иначе при входе менеджер
  // получил бы всплывашки по всем сообщениям за день.
  _waNotifySince = new Date().toISOString();
  // 5 секунд — запрос идёт в нашу базу (одна строка по индексу), а не в
  // WhatsApp, так что частый опрос ничего не стоит и не рискует сеансом.
  _waNotifyTimer = setInterval(() => void pollWaIncoming(), 5000);
}

async function pollWaIncoming() {
  if (document.hidden) return; // вкладка в фоне — не тратим запросы
  try {
    const r = await apiCall('GET', '/api/whatsapp/incoming?since=' + encodeURIComponent(_waNotifySince));
    if (!r.ok) return;
    const items = r.data?.items || [];
    if (r.data?.now) _waNotifySince = r.data.now;
    for (const m of items) {
      // Открытую переписку не дублируем всплывашкой: менеджер и так её видит.
      const openPhone = String(_waChatState.phone || '').replace(/[^0-9]/g, '');
      if (openPhone && openPhone === String(m.phone_digits || '')) continue;
      showWaNotification(m);
    }
  } catch { /* сеть моргнула — попробуем на следующем тике */ }
}

function showWaNotification(m) {
  const who = m.client_name || ('+' + (m.phone_digits || ''));
  const text = m.has_media && !m.body ? '📎 вложение' : (m.body || '').slice(0, 90);
  const el = document.createElement('div');
  el.className = 'wa-notify';
  el.innerHTML =
    '<div class="wa-notify-head">💬 ' + escapeHtml(who) + '</div>'
    + '<div class="wa-notify-body">' + escapeHtml(text) + '</div>';
  // Клик открывает карточку клиента сразу на переписке — без этого уведомление
  // заставляло бы искать клиента вручную.
  if (m.client_id) {
    el.classList.add('is-clickable');
    el.addEventListener('click', () => {
      el.remove();
      void openClientModal(m.client_id).then(() => {
        const btn = document.getElementById('clWaSendBtn');
        if (btn) btn.click();
      });
    });
  }
  let stack = document.getElementById('waNotifyStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'waNotifyStack';
    stack.className = 'wa-notify-stack';
    document.body.appendChild(stack);
  }
  stack.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, 12000);
}

// ── Черновики ИИ в Instagram: ассистент не взялся отвечать ──
// Классификатор не распознал тему, засомневался или тема требует человека.
// Без всплывашки такой черновик лежит в разделе «Сообщения», пока туда не
// зайдут: клиент ждёт ответа, а в CRM внешне ничего не происходит.
let _igDraftNotifySince = null;
let _igDraftNotifyTimer = null;
const _igDraftSeen = new Set();

function startIgDraftNotifications() {
  if (_igDraftNotifyTimer) return;
  // Точка отсчёта — момент открытия админки: иначе при входе посыплются
  // всплывашки по всем черновикам, накопившимся за ночь.
  _igDraftNotifySince = Date.now();
  _igDraftNotifyTimer = setInterval(() => void pollIgDrafts(), 15000);
  void pollIgDrafts();
}

async function pollIgDrafts() {
  if (document.hidden) return; // вкладка в фоне — не тратим запросы
  try {
    const r = await apiCall('GET', '/api/instagram/drafts');
    if (!r.ok) return;
    const items = r.data || [];
    let waiting = 0;
    for (const d of items) {
      if (!d.ai_draft) continue;
      waiting += 1;
      const at = d.ai_draft_at ? new Date(d.ai_draft_at).getTime() : 0;
      // Показываем только то, что появилось после открытия админки, и
      // только один раз на черновик — повторный опрос не должен мигать тем же.
      const key = d.thread_id + '|' + at;
      if (at < _igDraftNotifySince || _igDraftSeen.has(key)) continue;
      _igDraftSeen.add(key);
      // Открытый диалог не дублируем: менеджер и так его видит. Текущий
      // определяем по подсветке в списке — переменная _igThread объявлена
      // внутри главного IIFE и снаружи не видна.
      const active = document.querySelector('.ig-thread.is-active');
      if (active && active.dataset.id === String(d.thread_id)) continue;
      showIgDraftNotification(d);
    }
    setIgDraftBadge(waiting);
  } catch { /* сеть моргнула — попробуем на следующем тике */ }
}

// Счётчик в пункте меню: всплывашка живёт 15 секунд и её легко пропустить,
// а счётчик держит «тут ждут ответа» на виду, пока черновики не разобраны.
function setIgDraftBadge(n) {
  const nav = document.querySelector('.nav-item[data-view="messages"]');
  if (!nav) return;
  let b = nav.querySelector('.nav-badge');
  if (!n) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('span');
    b.className = 'nav-badge';
    nav.appendChild(b);
  }
  b.textContent = String(n);
  b.title = 'Диалогов ждёт ответа: ' + n;
}

function showIgDraftNotification(d) {
  const who = d.client_name || (d.username ? '@' + d.username : d.thread_id);
  const q = (d.last_body || '').slice(0, 80);
  const el = document.createElement('div');
  el.className = 'wa-notify ig-draft-notify is-clickable';
  el.innerHTML =
    '<div class="wa-notify-head">🤖 Нужен ответ — ' + escapeHtml(who) + '</div>'
    + '<div class="wa-notify-body">' + escapeHtml(q) + '</div>'
    + '<div class="ig-draft-notify-hint">ассистент не стал отвечать сам</div>';
  // Клик ведёт прямо в диалог: иначе уведомление заставляет искать его руками.
  // Открываем кликом по строке списка, а не вызовом openIgThread: она
  // объявлена внутри главного IIFE и снаружи не видна.
  el.addEventListener('click', () => {
    el.remove();
    location.hash = '#messages';
    setTimeout(() => {
      document.getElementById('msgTabInstagram')?.click();
      setTimeout(() => {
        const row = document.querySelector('.ig-thread[data-id="' + CSS.escape(String(d.thread_id)) + '"]');
        if (row) row.click();
      }, 250);
    }, 100);
  });
  let stack = document.getElementById('waNotifyStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'waNotifyStack';
    stack.className = 'wa-notify-stack';
    document.body.appendChild(stack);
  }
  stack.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, 15000);
}

// ── Новые номера в WhatsApp (нет карточки клиента) ──
// Кто пишет с неизвестного номера, тот для CRM невидим: переписка есть, а
// клиента нет. Здесь менеджер решает — завести карточку или дописать номер
// тому, кто уже в базе.
async function loadWaUnlinked() {
  const card = document.getElementById('waUnlinkedCard');
  const list = document.getElementById('waUnlinkedList');
  const count = document.getElementById('waUnlinkedCount');
  if (!card || !list) return;
  try {
    const r = await apiCall('GET', '/api/whatsapp/unlinked');
    const items = r.data?.items || [];
    card.hidden = items.length === 0;
    if (count) count.textContent = String(items.length);
    if (!items.length) { list.innerHTML = ''; return; }

    list.innerHTML = items.map((it) => {
      const phone = '+' + escapeHtml(it.phone_digits || '');
      const when = it.last_at ? new Date(it.last_at).toLocaleString('ru-RU') : '';
      const preview = escapeHtml((it.last_body || '').slice(0, 60));
      return '<div class="wa-unlinked-row" data-phone="' + escapeHtml(it.phone_digits) + '">'
        + '<div class="wa-unlinked-main">'
        + '<div class="wa-unlinked-phone">' + phone + '</div>'
        + '<div class="wa-unlinked-preview">' + preview + '</div>'
        + '<div class="wa-unlinked-meta">' + it.messages + ' сообщ. · ' + escapeHtml(when) + '</div>'
        + '</div>'
        + '<div class="wa-unlinked-actions">'
        + '<button type="button" class="btn-primary btn-sm" data-wa-create>Создать клиента</button>'
        + '<button type="button" class="btn-ghost btn-sm" data-wa-attach>Добавить существующему</button>'
        + '</div></div>';
    }).join('');
  } catch { /* раздел не критичен — покажем при следующем открытии */ }
}

// ── Переписка WhatsApp в разделе «Сообщения» ──
// Окно в духе WhatsApp Web: список чатов слева, лента и ответ справа.
// Читаем из базы, поэтому опрос дешёвый и сеанс WhatsApp не трогает.
let _waChats = [];
let _waChatPhone = null;
let _waFilter = 'all';
let _waInboxTimer = null;

function waFmtPhone(d) {
  const x = String(d || '');
  if (x.length === 11 && x.startsWith('7')) {
    return `+7 ${x.slice(1, 4)} ${x.slice(4, 7)}-${x.slice(7, 9)}-${x.slice(9)}`;
  }
  return '+' + x;
}

function waAgo(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  if (now - d < 6 * 864e5) return d.toLocaleDateString('ru-RU', { weekday: 'short' });
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

const WA_AVA_COLORS = ['#c0587a', '#5b7fd1', '#3f9d8a', '#c7843a', '#8a62c4', '#d06a4c', '#6b7c85'];
function waAvatar(label, seed) {
  let h = 0;
  for (const ch of String(seed || label)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return '<span class="wa-ava" aria-hidden="true" style="background:' + WA_AVA_COLORS[h % WA_AVA_COLORS.length] + '">'
    + escapeHtml(label) + '</span>';
}

const WA_TICKS = '<svg class="wa-ticks" width="16" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 6l3 3 6-7M6 9l1 1 6-8"/></svg>';

async function loadWaInboxStatus() {
  const pill = document.getElementById('waInboxStatus');
  if (!pill) return;
  const r = await apiCall('GET', '/api/whatsapp/status');
  if (!r.ok) { pill.className = 'pill pill-warn'; pill.textContent = 'WhatsApp недоступен'; return; }
  const st = r.data || {};
  if (st.test_mode) { pill.className = 'pill pill-mute'; pill.textContent = 'тест-режим'; }
  else if (st.ready) { pill.className = 'pill pill-ok'; pill.textContent = 'подключён'; }
  else { pill.className = 'pill pill-warn'; pill.textContent = 'не подключён'; }
}

async function loadWaChats() {
  const list = document.getElementById('waInboxList');
  if (!list) return;
  // Поиск уходит на сервер: в базе сотни чатов, а выдача ограничена лимитом,
  // поэтому фильтровать уже загруженную сотню — значит не находить тех, кто
  // лежит дальше по списку.
  const q = (document.getElementById('waInboxSearch')?.value || '').trim();
  const url = '/api/whatsapp/chats' + (q ? '?search=' + encodeURIComponent(q) : '');
  const r = await apiCall('GET', url);
  if (!r.ok) {
    list.innerHTML = '<div class="wa-inbox-empty">Не удалось загрузить чаты</div>';
    return;
  }
  _waChats = r.data?.items || [];
  renderWaChats();
}

function renderWaChats() {
  const list = document.getElementById('waInboxList');
  if (!list) return;
  const items = _waChats.filter((c) => {
    if (_waFilter === 'waiting' && !c.waiting) return false;
    if (_waFilter === 'new' && c.client_id) return false;
    // По тексту не фильтруем: поиск уже отработал в БД, и повторная
    // проверка здесь отбрасывала бы найденное (например, совпадение по
    // номеру с кодом страны, которого нет в видимом имени).
    return true;
  });
  if (!items.length) {
    list.innerHTML = '<div class="wa-inbox-empty">' + (_waChats.length ? 'Ничего не найдено' : 'Чатов пока нет') + '</div>';
    return;
  }
  list.innerHTML = items.map((c) => {
    const title = c.client_name || waFmtPhone(c.phone_digits);
    const ava = c.client_name ? c.client_name.trim().charAt(0).toUpperCase() : '+7';
    const last = c.last_body || (c.last_has_media ? 'Вложение' : '');
    return '<button type="button" class="wa-chat-row' + (c.phone_digits === _waChatPhone ? ' is-active' : '')
      + (c.waiting ? ' is-waiting' : '') + '" data-phone="' + escapeHtml(c.phone_digits) + '">'
      + waAvatar(ava, c.phone_digits)
      + '<span class="wa-chat-main">'
      + '<span class="wa-chat-top"><span class="wa-chat-name">' + escapeHtml(title) + '</span>'
      + '<span class="wa-chat-when">' + (c.last_at ? escapeHtml(waAgo(c.last_at)) : '') + '</span></span>'
      + '<span class="wa-chat-bottom">'
      + (c.last_from_me ? WA_TICKS : '')
      + '<span class="wa-chat-last">' + escapeHtml(last.slice(0, 90)) + '</span>'
      + (c.client_id ? '' : '<span class="wa-chat-tag">неизвестный контакт</span>')
      + (c.waiting ? '<span class="wa-chat-count" title="Сообщений без ответа">' + c.waiting + '</span>' : '')
      + '</span></span></button>';
  }).join('');
}

async function openWaChat(phone, silent = false) {
  _waChatPhone = phone;
  document.querySelectorAll('.wa-chat-row').forEach((el) => {
    el.classList.toggle('is-active', el.dataset.phone === phone);
  });
  const chat = _waChats.find((c) => c.phone_digits === phone) || { phone_digits: phone };
  const head = document.getElementById('waInboxHead');
  const thread = document.getElementById('waInboxThread');
  const form = document.getElementById('waInboxForm');
  if (form) form.hidden = false;
  if (head && !silent) {
    const title = chat.client_name || waFmtPhone(phone);
    head.innerHTML = waAvatar(chat.client_name ? chat.client_name.charAt(0).toUpperCase() : '+7', phone)
      + '<div class="wa-inbox-head-main"><div class="wa-inbox-head-name">' + escapeHtml(title) + '</div>'
      + '<div class="wa-inbox-head-sub">' + escapeHtml(chat.client_name ? waFmtPhone(phone) : waFmtPhone(phone) + ' · неизвестный контакт') + '</div></div>'
      + '<a class="wa-icon-btn" href="tel:+' + escapeHtml(phone) + '" aria-label="Позвонить" title="Позвонить">'
      + '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg></a>';
  }
  if (!thread) return;
  if (!silent) thread.innerHTML = '<div class="wa-inbox-empty">Загрузка…</div>';
  const r = await apiCall('GET', '/api/whatsapp/chats/' + encodeURIComponent(phone) + '/messages');
  if (_waChatPhone !== phone) return; // пока грузили, открыли другой чат
  if (!r.ok) { thread.innerHTML = '<div class="wa-inbox-empty">Не удалось загрузить переписку</div>'; return; }
  const items = r.data?.items || [];
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60;

  const parts = [];
  // Номера нет в базе — как системная плашка WhatsApp прямо в ленте: тут же
  // видно, почему переписка не попадёт в историю клиента, и что с этим делать.
  if (!chat.client_id) {
    parts.push('<div class="wa-sys" data-phone="' + escapeHtml(phone) + '">'
      + 'Этого номера нет в базе клиентов — переписка не попадёт в историю клиента.'
      + '<div class="wa-sys-actions">'
      + '<button type="button" class="wa-pill-btn is-primary" data-wa-create>Создать клиента</button>'
      + '<button type="button" class="wa-pill-btn" data-wa-attach>Добавить к существующему</button>'
      + '</div></div>');
  }
  let lastDay = '';
  for (const m of items) {
    const dt = new Date(m.sent_at);
    const day = dt.toDateString() === new Date().toDateString()
      ? 'СЕГОДНЯ'
      : dt.toLocaleDateString('ru-RU', dt.getFullYear() === new Date().getFullYear()
        ? { day: 'numeric', month: 'long' }
        : { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
    if (day !== lastDay) { parts.push('<div class="wa-day">' + escapeHtml(day) + '</div>'); lastDay = day; }
    const time = dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const media = waMediaHtml(m);
    const read = m.from_me ? '<span class="wa-msg-ack' + (Number(m.ack) >= 3 ? ' is-read' : '') + '">' + WA_TICKS + '</span>' : '';
    parts.push('<div class="wa-msg ' + (m.from_me ? 'wa-msg--out' : 'wa-msg--in') + '">'
      + (m.from_me && m.author_name ? '<div class="wa-msg-author">' + escapeHtml(m.author_name) + '</div>' : '')
      + media
      + (m.body ? '<span class="wa-msg-text">' + escapeHtml(m.body) + '</span>' : '')
      + '<span class="wa-msg-meta">' + time + read + '</span></div>');
  }
  if (!items.length) parts.push('<div class="wa-inbox-empty">Сообщений нет</div>');
  thread.innerHTML = parts.join('');
  void waLoadMedia(thread);
  if (atBottom || !silent) thread.scrollTop = thread.scrollHeight;
}

async function sendWaInbox() {
  const input = document.getElementById('waInboxInput');
  const status = document.getElementById('waInboxStatusLine');
  const btn = document.getElementById('waInboxSend');
  const text = String(input?.value || '').trim();
  if (!text || !_waChatPhone) return;
  if (btn) btn.disabled = true;
  // Сообщение из одних цифр — код быстрого шаблона, а не текст клиенту.
  // Отправляет сервис: у части шаблонов в теле есть фотографии, их
  // подстановкой текста в поле не отправишь.
  const isCode = SHORTCUT_RE.test(text);
  if (status) {
    status.textContent = isCode ? `Отправляю шаблон ${text}…` : 'Отправляю…';
    status.className = 'wa-inbox-status';
  }
  // Шаблон с фотографиями уходит несколькими сообщениями и занимает
  // десятки секунд. Без счётчика это выглядит зависанием, и менеджер
  // жмёт «Отправить» второй раз — клиент получает текст дважды.
  let waited = 0;
  const tick = setInterval(() => {
    waited += 1;
    if (status && waited > 3) {
      status.textContent = isCode
        ? `Отправляю шаблон ${text}… ${waited} с`
        : `Отправляю… ${waited} с`;
    }
  }, 1000);
  const r = isCode
    ? await apiCall('POST', '/api/whatsapp/send-shortcut', { phone: '+' + _waChatPhone, code: text })
    : await apiCall('POST', '/api/whatsapp/send', { phone: '+' + _waChatPhone, message: text });
  clearInterval(tick);
  if (btn) btn.disabled = false;
  if (!r.ok) {
    // Причину показываем под полем, а не только тостом: тост легко пропустить,
    // и тогда нажатие выглядит как «ничего не произошло».
    if (status) { status.textContent = 'Не отправлено: ' + (r.data?.error || 'код ' + r.status); status.className = 'wa-inbox-status is-warn'; }
    return;
  }
  if (input) input.value = '';
  if (status) {
    if (isCode) {
      const imgs = r.data?.images ? `, фото: ${r.data.images}` : '';
      status.textContent = `Отправлен шаблон «${r.data?.title || text}» (сообщений: ${r.data?.sent || 1}${imgs})`;
      status.className = 'wa-inbox-status is-ok';
    } else {
      status.textContent = '';
    }
  }
  await Promise.all([openWaChat(_waChatPhone, true), loadWaChats()]);
}

/**
 * Подсказка под полем: какой шаблон уйдёт по набранному коду.
 *
 * Без неё менеджер узнаёт о промахе только после отправки клиенту — а
 * отозвать отправленное в WhatsApp нельзя.
 */
function waInboxShortcutHint() {
  const input = document.getElementById('waInboxInput');
  const status = document.getElementById('waInboxStatusLine');
  if (!input || !status) return;
  const v = String(input.value || '').trim();
  if (!SHORTCUT_RE.test(v)) {
    if (status.dataset.hint === '1') {
      status.textContent = ''; status.className = 'wa-inbox-status';
      delete status.dataset.hint;
    }
    return;
  }
  const t = aiTemplates.find(x => String(x.shortcut || '') === v);
  status.dataset.hint = '1';
  // Пустой список — не повод утверждать, что кода нет: шаблоны могли ещё
  // не загрузиться. Проверит сервер.
  const unknown = aiTemplates.length && !t;
  status.className = 'wa-inbox-status' + (unknown ? ' is-warn' : '');
  status.textContent = t
    ? `Код ${v} → «${t.title}»${t.images ? ` (фото: ${t.images})` : ''}. Отправить — Enter.`
    : (unknown ? `Кода ${v} нет среди шаблонов` : `Шаблон по коду ${v} — отправить Enter`);
}

function startWaInbox() {
  void loadWaInboxStatus();
  void loadWaChats().then(() => { if (_waChatPhone) void openWaChat(_waChatPhone, true); });
  if (_waInboxTimer) clearInterval(_waInboxTimer);
  _waInboxTimer = setInterval(() => {
    const tab = document.getElementById('msgTabWhatsapp');
    if (!tab || tab.hidden || document.hidden || tab.closest('.view')?.hidden) {
      clearInterval(_waInboxTimer); _waInboxTimer = null; return;
    }
    void loadWaChats();
    if (_waChatPhone) void openWaChat(_waChatPhone, true);
  }, 10000);
}

document.getElementById('waInboxList')?.addEventListener('click', (e) => {
  const row = e.target.closest('.wa-chat-row');
  if (row) void openWaChat(row.dataset.phone);
});
document.getElementById('waInboxThread')?.addEventListener('click', (e) => {
  const sys = e.target.closest('.wa-sys');
  if (!sys) return;
  const phone = sys.dataset.phone;
  if (e.target.closest('[data-wa-create]')) void waCreateClientFromChat(phone);
  else if (e.target.closest('[data-wa-attach]')) waAttachChatToClient(phone, sys);
});
document.getElementById('waInboxForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  void sendWaInbox();
});
document.getElementById('waInboxInput')?.addEventListener('input', waInboxShortcutHint);
// Поиск перезапрашивает список с сервера. Задержка 300 мс, чтобы не слать
// запрос на каждую букву.
let _waSearchTimer = null;
document.getElementById('waInboxSearch')?.addEventListener('input', () => {
  clearTimeout(_waSearchTimer);
  _waSearchTimer = setTimeout(() => { void loadWaChats(); }, 300);
});
document.querySelectorAll('[data-wa-filter]').forEach((b) => {
  b.addEventListener('click', () => {
    _waFilter = b.dataset.waFilter;
    document.querySelectorAll('[data-wa-filter]').forEach((x) => x.classList.toggle('is-active', x === b));
    renderWaChats();
  });
});
document.getElementById('waInboxRefresh')?.addEventListener('click', () => startWaInbox());
document.getElementById('waBroadcastToggle')?.addEventListener('click', (e) => {
  const wrap = document.getElementById('waBroadcastWrap');
  if (!wrap) return;
  wrap.hidden = !wrap.hidden;
  e.currentTarget.setAttribute('aria-expanded', String(!wrap.hidden));
  e.currentTarget.textContent = wrap.hidden ? 'Рассылка' : 'Скрыть рассылку';
  if (!wrap.hidden) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

async function waCreateClientFromChat(phoneDigits) {
  // Заводим клиента через обычную форму карточки с подставленным телефоном, а
  // не через prompt(): во встроенном браузере VS Code prompt() заблокирован, и
  // такая кнопка просто молчит. Заодно менеджер сразу видит все поля.
  await openClientModal(null);
  const phoneEl = document.getElementById('clPhone');
  if (phoneEl) {
    phoneEl.value = '+' + phoneDigits;
    phoneEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // Запоминаем номер: после сохранения карточки привяжем к ней переписку.
  _waPendingLink = phoneDigits;
  document.getElementById('clFio')?.focus();
  toast('Заполните имя и сохраните — переписка привяжется автоматически');
}

function waAttachChatToClient(phoneDigits, row) {
  // Поиск клиента прямо в строке: без модальных окон и без prompt().
  if (!row || row.querySelector('.wa-attach-box')) return;
  const box = document.createElement('div');
  box.className = 'wa-attach-box';
  box.innerHTML =
    '<input type="text" class="wa-attach-input" placeholder="Имя или телефон клиента">'
    + '<div class="wa-attach-results"></div>';
  row.appendChild(box);
  const input = box.querySelector('.wa-attach-input');
  const results = box.querySelector('.wa-attach-results');
  input.focus();

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { results.innerHTML = ''; return; }
    // Задержка перед запросом: иначе на каждое нажатие клавиши уходит поиск
    // по базе с тысячами клиентов.
    timer = setTimeout(async () => {
      try {
        const r = await apiCall('GET', '/api/clients?search=' + encodeURIComponent(q) + '&limit=5');
        const found = r.data?.items || r.data?.clients || [];
        if (!found.length) { results.innerHTML = '<div class="wa-attach-empty">Не найдено</div>'; return; }
        results.innerHTML = found.map(c =>
          '<button type="button" class="wa-attach-hit" data-id="' + escapeHtml(c.id) + '">'
          + escapeHtml(c.full_name || 'Без имени')
          + '<span>' + escapeHtml(c.phone || 'без телефона') + '</span></button>').join('');
      } catch { results.innerHTML = '<div class="wa-attach-empty">Ошибка поиска</div>'; }
    }, 300);
  });

  results.addEventListener('click', async (e) => {
    const hit = e.target.closest('.wa-attach-hit');
    if (!hit) return;
    const name = hit.textContent || 'клиенту';
    const link = await apiCall('POST', `/api/whatsapp/messages/${hit.dataset.id}/link`, {
      phone: '+' + phoneDigits,
    });
    if (!link.ok) { toast('Не удалось привязать: ' + (link.data?.error || link.status)); return; }
    toast('Переписка привязана к «' + name.split('+')[0].trim() + '»');
    await loadWaUnlinked();
    if (document.getElementById('msgTabWhatsapp')?.hidden === false) startWaInbox();
  });
}

  // Кнопки в списке новых номеров: делегирование, потому что список
  // перерисовывается после каждой привязки.
  document.getElementById('waUnlinkedList')?.addEventListener('click', (e) => {
    const row = e.target.closest('.wa-unlinked-row');
    if (!row) return;
    const phone = row.dataset.phone;
    if (e.target.closest('[data-wa-create]')) void waCreateClientFromChat(phone);
    else if (e.target.closest('[data-wa-attach]')) waAttachChatToClient(phone, row);
  });

  document.getElementById('waChatClose')?.addEventListener('click', closeWaChat);
  document.getElementById('waChatBackdrop')?.addEventListener('click', closeWaChat);
  // Живое окно WhatsApp прямо в модалке: показывает реальный чат и позволяет
  // писать в него, когда обычная отправка недоступна.
  document.getElementById('waChatLive')?.addEventListener('click', () => {
    const wrap = document.getElementById('waChatLiveWrap');
    const frame = document.getElementById('waChatLiveFrame');
    const btn = document.getElementById('waChatLive');
    if (!wrap || !frame) return;
    if (wrap.hidden) {
      const digits = String(_waChatState.phone || '').replace(/[^0-9]/g, '');
      frame.src = '/api/whatsapp/live?phone=' + encodeURIComponent(digits);
      wrap.hidden = false;
      if (btn) btn.textContent = 'Скрыть окно WhatsApp';
    } else {
      wrap.hidden = true;
      frame.src = 'about:blank'; // останавливаем поток кадров
      if (btn) btn.textContent = 'Открыть окно WhatsApp';
    }
  });
  document.getElementById('waChatSend')?.addEventListener('click', () => void sendWaChat());

  // Подсказка под полем: какой шаблон уйдёт по набранному коду. Без неё
  // менеджер узнаёт о промахе только после отправки клиенту.
  document.getElementById('waChatInput')?.addEventListener('input', () => {
    const input = document.getElementById('waChatInput');
    const status = document.getElementById('waChatStatus');
    if (!input || !status) return;
    const v = (input.value || '').trim();
    if (!/^[0-9]{1,8}$/.test(v)) {
      if (status.dataset.hint === '1') { status.textContent = ''; status.className = 'wa-chat-status'; delete status.dataset.hint; }
      return;
    }
    const t = aiTemplates.find(x => String(x.shortcut || '') === v);
    status.dataset.hint = '1';
    // Пустой список — не повод утверждать, что кода нет: у менеджера может
    // не быть прав на чтение шаблонов. Проверит сервер.
    const unknown = aiTemplates.length && !t;
    status.className = 'wa-chat-status' + (unknown ? ' is-warn' : '');
    status.textContent = t
      ? `Код ${v} → «${t.title}». Отправить — Enter.`
      : (unknown ? `Кода ${v} нет среди шаблонов` : `Шаблон по коду ${v} — отправить Enter`);
  });
  // Ctrl/Cmd+Enter отправляет — привычно для поля переписки.
  document.getElementById('waChatInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void sendWaChat(); }
  });

  document.getElementById('clWaSendBtn')?.addEventListener('click', () => {
    const btn = document.getElementById('clWaSendBtn');
    const phone = btn?.dataset.phone || '';
    const clientId = document.getElementById('clientId')?.value || '';
    if (!phone) return;
    void openWaChat(clientId, phone);
  });

  if (els.clientTabBar) {
    els.clientTabBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (btn && !btn.disabled) switchClientTab(btn.dataset.tab);
    });
  }
  if (els.clFileUpload) {
    els.clFileUpload.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      void uploadClientFiles(files);
    });
  }
  if (els.clCopyUploadLink) {
    els.clCopyUploadLink.addEventListener('click', () => void copyUploadLink());
  }
  document.getElementById('clCopyPortalLink')?.addEventListener('click', () => void copyPortalLink());
  if (els.clientsMoreBtn) {
    els.clientsMoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      els.clientsMoreMenu.hidden = !els.clientsMoreMenu.hidden;
    });
    document.addEventListener('click', () => {
      if (els.clientsMoreMenu) els.clientsMoreMenu.hidden = true;
    });
  }
  if (els.clientsExportCsv) {
    els.clientsExportCsv.addEventListener('click', () => {
      els.clientsMoreMenu.hidden = true;
      exportClientsCsv();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.clientModal && !els.clientModal.hidden) closeClientModal();
  });

  // ===== Finance (backed by finance-service via /api/finance) =====
  let cachedFinAccounts = [];
  let cachedFinOps = [];
  let cachedFinCategories = { income: [], expense: [] };
  let cachedFinSummary = null;
  let cachedFinCounterparties = [];
  let finMigrationDone = false;
  // Phase 2 state
  let finPeriod = localStorage.getItem('fin_period') || 'today';
  const finFilters = { account_id: '', category_id: '', kind: '', payment_method: '' };

  // Возвращает {from, to, label} для текущего period.

  async function finApi(method, path, body) {
    return apiCall(method, '/api/finance' + path, body);
  }

  async function finPopulateCategorySelect(selectEl, kind) {
    if (!selectEl) return;
    if (!cachedFinCategories[kind].length) {
      const r = await finApi('GET', `/categories?kind=${kind}`);
      if (r.ok) cachedFinCategories[kind] = r.data?.items || [];
    }
    const cur = selectEl.value;
    selectEl.innerHTML = '<option value="">— без категории —</option>'
      + cachedFinCategories[kind].map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    if (cur) selectEl.value = cur;
  }

  function finPopulateAccountSelects(skipId) {
    const opts = cachedFinAccounts
      .filter((a) => a.is_active)
      .map((a) => `<option value="${escapeHtml(a.id)}"${a.id === skipId ? ' disabled' : ''}>${escapeHtml(a.name)}</option>`)
      .join('');
    [els.finIncomeAccount, els.finExpenseAccount, els.finTransferFrom, els.finTransferTo].forEach((sel) => {
      if (sel) sel.innerHTML = opts || '<option value="">— нет счетов —</option>';
    });
  }

  async function migrateLocalStorageFinance() {
    if (finMigrationDone) return;
    finMigrationDone = true;
    let raw;
    try { raw = JSON.parse(localStorage.getItem('fin_data') || 'null'); } catch { return; }
    if (!raw || !raw.accounts?.length) return;
    if (cachedFinAccounts.length > 0) {
      // Backend уже наполнен — миграция не нужна, чистим LS чтобы не предлагать снова.
      localStorage.removeItem('fin_data');
      return;
    }
    if (!confirm(`Найдены сохранённые в браузере данные финансов: ${raw.accounts.length} счёт(ов), ${raw.transactions?.length || 0} операций. Перенести на сервер?`)) {
      localStorage.setItem('fin_data_migration_skipped_at', String(Date.now()));
      return;
    }
    const idMap = new Map();
    let okCount = 0; let failCount = 0;
    for (const a of raw.accounts) {
      const r = await finApi('POST', '/accounts', {
        name: a.name, type: 'cash', initial_balance: 0,
      });
      if (r.ok) { idMap.set(a.id, r.data.id); okCount++; } else failCount++;
    }
    for (const t of raw.transactions || []) {
      const accId = idMap.get(t.account_id);
      if (!accId) { failCount++; continue; }
      const opDate = (t.date || todayLocalISO()).slice(0, 10);
      let r;
      if (t.type === 'income') {
        r = await finApi('POST', '/operations/income', {
          account_id: accId, amount: Number(t.amount) || 0, op_date: opDate, note: t.note || t.category || '',
        });
      } else if (t.type === 'expense') {
        r = await finApi('POST', '/operations/expense', {
          account_id: accId, amount: Number(t.amount) || 0, op_date: opDate, note: t.note || t.category || '',
        });
      } else if (t.type === 'transfer') {
        const toId = idMap.get(t.to_account_id);
        if (!toId) { failCount++; continue; }
        r = await finApi('POST', '/operations/transfer', {
          from_account_id: accId, to_account_id: toId, amount: Number(t.amount) || 0, op_date: opDate, note: t.note || '',
        });
      }
      if (r?.ok) okCount++; else failCount++;
    }
    if (failCount === 0) {
      localStorage.removeItem('fin_data');
      toast(`Перенесено ${okCount} записей. Локальные данные удалены.`);
    } else {
      toast(`Перенесено ${okCount} из ${okCount + failCount}. Локальные данные оставлены — попробуйте ещё раз.`);
    }
  }

  async function loadFinanceData() {
    if (!store.access) return;
    const range = calendarRange(finPeriod);
    // Build operations query with filters
    let opsQuery = `from=${range.from}&to=${range.to}&limit=200`;
    if (finFilters.account_id) opsQuery += `&account_id=${finFilters.account_id}`;
    if (finFilters.category_id) opsQuery += `&category_id=${finFilters.category_id}`;
    if (finFilters.kind) opsQuery += `&kind=${finFilters.kind}`;
    if (finFilters.payment_method) opsQuery += `&payment_method=${finFilters.payment_method}`;
    const [accR, opsR, sumR] = await Promise.all([
      finApi('GET', '/accounts'),
      finApi('GET', `/operations?${opsQuery}`),
      finApi('GET', `/summary?from=${range.from}&to=${range.to}`),
    ]);
    if (accR.ok) cachedFinAccounts = accR.data?.items || [];
    if (opsR.ok) cachedFinOps = opsR.data?.items || [];
    if (sumR.ok) cachedFinSummary = sumR.data;
    // Preload categories for filter drawer (если ещё не подгружены)
    if (!cachedFinCategories.income.length && !cachedFinCategories.expense.length) {
      const [catIn, catEx] = await Promise.all([
        finApi('GET', '/categories?kind=income'),
        finApi('GET', '/categories?kind=expense'),
      ]);
      if (catIn.ok) cachedFinCategories.income = catIn.data?.items || [];
      if (catEx.ok) cachedFinCategories.expense = catEx.data?.items || [];
    }
    await migrateLocalStorageFinance();
    if (cachedFinAccounts.length || cachedFinOps.length) {
      // Если миграция что-то добавила — перечитать.
      const [accR2, opsR2, sumR2] = await Promise.all([
        finApi('GET', '/accounts'),
        finApi('GET', `/operations?${opsQuery}`),
        finApi('GET', `/summary?from=${range.from}&to=${range.to}`),
      ]);
      if (accR2.ok) cachedFinAccounts = accR2.data?.items || [];
      if (opsR2.ok) cachedFinOps = opsR2.data?.items || [];
      if (sumR2.ok) cachedFinSummary = sumR2.data;
    }
  }

  async function renderFinanceView() {
    ['overview', 'accounts', 'ops', 'categories', 'counterparties', 'certificates'].forEach((t) => {
      const panel = document.getElementById(`finTab${t.charAt(0).toUpperCase() + t.slice(1)}`);
      if (panel) panel.hidden = t !== financeTab;
    });
    document.querySelectorAll('[data-fin-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.finTab === financeTab);
    });
    if (financeTab === 'categories') { await renderFinCategories(); return; }
    if (financeTab === 'counterparties') { await renderFinCounterparties(); return; }
    if (financeTab === 'certificates') { await renderCertificates(); return; }
    await loadFinanceData();
    if (financeTab === 'overview') renderFinOverview();
    else if (financeTab === 'accounts') renderFinAccounts();
    else renderFinOps();
  }

  function opSign(kind) {
    if (kind === 'income' || kind === 'transfer_in') return '+';
    if (kind === 'expense' || kind === 'transfer_out') return '−';
    return '±';
  }
  function opCls(kind) {
    if (kind === 'income' || kind === 'transfer_in') return 'fin-pos';
    if (kind === 'expense' || kind === 'transfer_out') return 'fin-neg';
    return 'fin-move';
  }
  function opLabel(o) {
    if (o.kind === 'transfer_in') return 'Перемещение (получено)';
    if (o.kind === 'transfer_out') return 'Перемещение (отправлено)';
    if (o.kind === 'adjust') return 'Корректировка остатка';
    return o.category_name || (o.kind === 'income' ? 'Доход' : 'Расход');
  }

  function renderFinOverview() {
    const s = cachedFinSummary || { income: 0, expense: 0, profit: 0, opening_balance: 0, closing_balance: 0, by_account_type: {} };
    // KPI values
    if (els.finKpiIncome) els.finKpiIncome.textContent = formatPrice(s.income);
    if (els.finKpiExpense) els.finKpiExpense.textContent = formatPrice(s.expense);
    // Разбивка нал/безнал под доходами и расходами
    const pm = s.by_payment_method || { cash: { income: 0, expense: 0 }, cashless: { income: 0, expense: 0 } };
    const breakdownHtml = (kind) =>
      `<span class="fin-bd-cash">нал ${formatPrice(pm.cash?.[kind] || 0)}</span>`
      + `<span class="fin-bd-cashless">безнал ${formatPrice(pm.cashless?.[kind] || 0)}</span>`;
    const incBd = document.getElementById('finKpiIncomeBreakdown');
    const expBd = document.getElementById('finKpiExpenseBreakdown');
    if (incBd) incBd.innerHTML = breakdownHtml('income');
    if (expBd) expBd.innerHTML = breakdownHtml('expense');
    if (els.finKpiProfit) {
      els.finKpiProfit.textContent = formatPrice(s.profit);
      els.finKpiProfit.style.color = s.profit >= 0 ? '#16a34a' : '#dc2626';
    }
    const openingEl = document.getElementById('finKpiOpening');
    const closingEl = document.getElementById('finKpiClosing');
    if (openingEl) openingEl.textContent = formatPrice(s.opening_balance);
    if (closingEl) closingEl.textContent = formatPrice(s.closing_balance);

    // Donut by account type — % cash из totals
    const byType = s.by_account_type || {};
    const total = Object.values(byType).reduce((a, b) => a + Math.abs(Number(b) || 0), 0);
    const cashPct = total > 0 ? Math.round((Math.abs(byType.cash || 0) / total) * 100) : 0;
    const opArc = document.getElementById('finKpiDonutOpeningArc');
    const clArc = document.getElementById('finKpiDonutClosingArc');
    if (opArc) opArc.setAttribute('stroke-dasharray', `${cashPct} ${100 - cashPct}`);
    if (clArc) clArc.setAttribute('stroke-dasharray', `${cashPct} ${100 - cashPct}`);

    // Account-type legend
    const legendEl = document.getElementById('finAccountLegend');
    if (legendEl) {
      const TYPE_INFO = {
        cash: { label: 'Наличные', color: '#3b82f6' },
        bank: { label: 'Расчётные', color: '#16a34a' },
        personal: { label: 'Личные', color: '#c99799' },
        other: { label: 'Прочие', color: '#94a3b8' },
      };
      const items = Object.entries(byType).map(([k, v]) => {
        const info = TYPE_INFO[k] || { label: k, color: '#94a3b8' };
        return `<span class="fin-account-legend-item">
          <span class="fin-account-legend-dot" style="background:${info.color}"></span>
          <span class="fin-account-legend-name">${escapeHtml(info.label)}</span>
          <span class="fin-account-legend-val">${formatPrice(v)}</span>
        </span>`;
      });
      legendEl.innerHTML = items.length ? items.join('') : '<span class="fin-account-legend-name">Нет счетов</span>';
    }

    // Period label
    const labelEl = document.getElementById('finPeriodLabel');
    if (labelEl) {
      const range = calendarRange(finPeriod);
      labelEl.textContent = `${range.label} · ${range.from === range.to ? range.from : range.from + ' – ' + range.to}`;
    }

    // Refresh filter dropdowns
    finUpdateFilterDropdowns();

    if (els.finTransCounter) els.finTransCounter.textContent = String(cachedFinOps.length);
    if (!els.finTransList) return;
    if (cachedFinOps.length === 0) {
      els.finTransList.innerHTML = '<div class="empty">Транзакций пока нет. Нажмите «+ Доход» или «+ Расход».</div>';
      return;
    }
    els.finTransList.innerHTML = cachedFinOps.map((o) => `
      <div class="row-item fin-trans-row">
        <div class="row-main">
          <div class="row-name">${escapeHtml(opLabel(o))}</div>
          <div class="row-meta">${escapeHtml(o.op_date.slice(0, 10))} · ${escapeHtml(o.account_name || '—')}${o.counterparty_name ? ' · ' + escapeHtml(o.counterparty_name) : ''}${o.note ? ' · ' + escapeHtml(o.note) : ''}</div>
        </div>
        <div class="row-stat ${opCls(o.kind)}">${opSign(o.kind)} ${formatPrice(o.amount)}</div>
        ${expenseActions(o)}
        <button type="button" class="fin-del-btn" data-delid="${escapeHtml(o.id)}" aria-label="Удалить">×</button>
      </div>
    `).join('');
    els.finTransList.querySelectorAll('.fin-del-btn[data-delid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!await confirmInline(btn, 'Удалить операцию? Предыдущее значение останется в истории.')) return;
        const r = await finApi('DELETE', `/operations/${btn.dataset.delid}`);
        if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
        await renderFinanceView();
      });
    });
  }

  function renderFinAccounts() {
    if (els.finAccountsCounter) els.finAccountsCounter.textContent = String(cachedFinAccounts.length);
    if (!els.finAccountsList) return;
    if (cachedFinAccounts.length === 0) {
      els.finAccountsList.innerHTML = '<div class="empty">Счетов пока нет. Нажмите «+ Счёт».</div>';
      return;
    }
    const TYPE_LABEL = { cash: 'Касса', bank: 'Расчётный счёт', personal: 'Личный', other: 'Прочее' };
    els.finAccountsList.innerHTML = cachedFinAccounts.map((a) => `
      <div class="row-item fin-account-row${a.is_active ? '' : ' inactive'}">
        <div class="row-main">
          <div class="row-name">${escapeHtml(a.name)}${a.is_active ? '' : ' <span class="row-meta">(архив)</span>'}</div>
          <div class="row-meta">${escapeHtml(TYPE_LABEL[a.type] || a.type)}</div>
        </div>
        <div class="row-stat fin-account-bal">${formatPrice(a.current_balance)}</div>
        <button type="button" class="fin-del-btn" data-delaccid="${escapeHtml(a.id)}" aria-label="Удалить счёт">×</button>
      </div>
    `).join('');
    els.finAccountsList.querySelectorAll('.fin-del-btn[data-delaccid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Удалить счёт? Если есть операции — счёт переедет в архив.')) return;
        const r = await finApi('DELETE', `/accounts/${btn.dataset.delaccid}`);
        if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
        await renderFinanceView();
      });
    });
  }

  let editingExpenseId = null;
  let financeHistoryOffset = 0;
  let financeHistoryRequest = 0;

  function expenseEditable(operation) {
    const role = (decodeJwt(store.access) || {}).role;
    return ['owner', 'admin'].includes(role) && operation.kind === 'expense'
      && !operation.is_deleted && !operation.source_type && !operation.source_id && !operation.transfer_group_id;
  }

  function expenseActions(operation) {
    return expenseEditable(operation)
      ? `<button type="button" class="btn-secondary btn-xs" data-expense-edit="${escapeHtml(operation.id)}">Изменить расход</button>` : '';
  }

  async function openExpenseEditor(operation = null) {
    if (operation && !expenseEditable(operation)) return;
    editingExpenseId = operation?.id || null;
    els.finExpenseForm.reset();
    els.finExpenseModal.querySelector('h3').textContent = operation ? 'Изменить расход' : 'Расход';
    await openFinModal(els.finExpenseBackdrop, els.finExpenseModal, async () => {
      await finPopulateCategorySelect(els.finExpenseCategory, 'expense');
      els.finExpenseDate.value = operation?.op_date?.slice(0, 10) || todayLocalISO();
      els.finExpenseAmount.value = operation?.amount ?? '';
      if (operation) {
        els.finExpenseAccount.value = operation.account_id;
        els.finExpenseCategory.value = operation.category_id || '';
        els.finExpenseCparty.value = operation.counterparty_id || '';
        els.finExpenseNote.value = operation.note || '';
      }
    });
  }

  async function loadFinanceHistory(append = false) {
    const host = document.getElementById('finHistoryList');
    const more = document.getElementById('finHistoryMore');
    const request = ++financeHistoryRequest;
    if (!append) { financeHistoryOffset = 0; host.innerHTML = '<div class="hint">Загрузка истории…</div>'; }
    more.disabled = true;
    const range = calendarRange(finPeriod);
    const result = await finApi('GET', `/operations/history?kind=expense&from=${range.from}&to=${range.to}&limit=100&offset=${financeHistoryOffset}`);
    if (request !== financeHistoryRequest) return;
    more.disabled = false;
    if (!result.ok) { if (!append) host.innerHTML = ''; toast('Не удалось загрузить историю расходов'); return; }
    const items = result.data?.items || [];
    const markup = items.map((item) => {
      const before = item.before;
      const after = item.after;
      const action = { create: 'Создан', insert: 'Создан', update: 'Изменён', delete: 'Удалён' }[String(item.action).toLowerCase()] || item.action;
      return `<div class="row-item"><div class="row-main"><div class="row-name">${escapeHtml(action)} · ${before ? formatPrice(before.amount) : '—'} → ${after ? formatPrice(after.amount) : '—'}</div>
        <div class="row-meta">${escapeHtml(formatRuDate(item.changed_at))} · ${escapeHtml(item.actor_user_id || 'Система')}</div>
        <div class="row-meta">До: ${escapeHtml(before?.op_date?.slice(0, 10) || '—')} · ${escapeHtml(before?.note || '—')}</div>
        <div class="row-meta">После: ${escapeHtml(after?.op_date?.slice(0, 10) || '—')} · ${escapeHtml(after?.note || '—')}</div></div></div>`;
    }).join('');
    if (append) host.insertAdjacentHTML('beforeend', markup);
    else host.innerHTML = markup || '<div class="empty">Изменений расходов за период нет.</div>';
    financeHistoryOffset += items.length;
    more.hidden = !result.data?.has_more;
  }

  document.getElementById('finHistoryReport')?.addEventListener('toggle', (event) => {
    if (event.target.open) void loadFinanceHistory();
  });
  document.getElementById('finHistoryMore')?.addEventListener('click', () => { void loadFinanceHistory(true); });
  [els.finTransList, els.finOpsList].forEach((host) => host?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-expense-edit]');
    if (button) {
      const operation = cachedFinOps.find((item) => item.id === button.dataset.expenseEdit);
      if (operation) void openExpenseEditor(operation);
    }
  }));

  function renderFinOps() {
    if (els.finOpsCounter) els.finOpsCounter.textContent = String(cachedFinOps.length);
    if (!els.finOpsList) return;
    if (cachedFinOps.length === 0) {
      els.finOpsList.innerHTML = '<div class="empty">Операций пока нет.</div>';
      return;
    }
    els.finOpsList.innerHTML = cachedFinOps.map((o) => `
      <div class="row-item">
        <div class="row-main">
          <div class="row-name">${escapeHtml(opLabel(o))}</div>
          <div class="row-meta">${escapeHtml(o.op_date.slice(0, 10))} · ${escapeHtml(o.account_name || '—')}${o.counterparty_name ? ' · ' + escapeHtml(o.counterparty_name) : ''}${o.note ? ' · ' + escapeHtml(o.note) : ''}</div>
        </div>
        <div class="row-stat ${opCls(o.kind)}">${opSign(o.kind)} ${formatPrice(o.amount)}</div>
        ${expenseActions(o)}
      </div>
    `).join('');
  }

  // ===== Finance Categories tab =====
  const FIN_CAT_KIND_LABELS = { income: 'Доход', expense: 'Расход' };

  async function renderFinCategories() {
    const [rIn, rEx] = await Promise.all([
      finApi('GET', '/categories?kind=income'),
      finApi('GET', '/categories?kind=expense'),
    ]);
    if (rIn.ok) cachedFinCategories.income = rIn.data?.items || [];
    if (rEx.ok) cachedFinCategories.expense = rEx.data?.items || [];

    function renderList(listEl, items, kind) {
      if (!listEl) return;
      if (!items.length) {
        listEl.innerHTML = '<div class="empty" style="padding:12px 16px">Нет статей. Добавьте первую.</div>';
        return;
      }
      listEl.innerHTML = items.map((c) => `
        <div class="row-item fin-cat-row" data-id="${escapeHtml(c.id)}" data-kind="${kind}">
          <div class="row-main"><div class="row-name">${escapeHtml(c.name)}</div></div>
          <button type="button" class="btn-ghost btn-sm fin-cat-del" data-id="${escapeHtml(c.id)}" data-kind="${kind}" aria-label="Удалить">✕</button>
        </div>
      `).join('');
      listEl.querySelectorAll('.fin-cat-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm(`Удалить статью "${items.find((x) => x.id === btn.dataset.id)?.name}"?`)) return;
          const r = await finApi('DELETE', `/categories/${btn.dataset.id}`);
          if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
          cachedFinCategories[btn.dataset.kind] = cachedFinCategories[btn.dataset.kind].filter((x) => x.id !== btn.dataset.id);
          renderList(listEl, cachedFinCategories[btn.dataset.kind], kind);
        });
      });
    }

    renderList(els.finCatIncomeList, cachedFinCategories.income, 'income');
    renderList(els.finCatExpenseList, cachedFinCategories.expense, 'expense');
  }

  function finCatWireAddForm(formEl, nameEl, cancelBtn, addBtn, kind, listElKey) {
    if (!formEl) return;
    addBtn?.addEventListener('click', () => { formEl.hidden = false; nameEl?.focus(); });
    cancelBtn?.addEventListener('click', () => { formEl.hidden = true; formEl.reset(); });
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = nameEl?.value.trim();
      if (!name) return;
      const r = await finApi('POST', '/categories', { name, kind });
      if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
      cachedFinCategories[kind] = [...cachedFinCategories[kind], r.data];
      formEl.hidden = true;
      formEl.reset();
      const listEl = els[listElKey];
      if (listEl) {
        function renderListInline(items) {
          listEl.innerHTML = items.map((c) => `
            <div class="row-item fin-cat-row" data-id="${escapeHtml(c.id)}" data-kind="${kind}">
              <div class="row-main"><div class="row-name">${escapeHtml(c.name)}</div></div>
              <button type="button" class="btn-ghost btn-sm fin-cat-del" data-id="${escapeHtml(c.id)}" data-kind="${kind}" aria-label="Удалить">✕</button>
            </div>
          `).join('');
          listEl.querySelectorAll('.fin-cat-del').forEach((btn) => {
            btn.addEventListener('click', async () => {
              if (!confirm(`Удалить статью "${items.find((x) => x.id === btn.dataset.id)?.name}"?`)) return;
              const res = await finApi('DELETE', `/categories/${btn.dataset.id}`);
              if (!res.ok) { toast('Ошибка: ' + (res.data?.error || res.status)); return; }
              cachedFinCategories[kind] = cachedFinCategories[kind].filter((x) => x.id !== btn.dataset.id);
              renderListInline(cachedFinCategories[kind]);
            });
          });
        }
        renderListInline(cachedFinCategories[kind]);
      }
    });
  }

  finCatWireAddForm(els.finCatIncomeForm, els.finCatIncomeName, els.finCatIncomeCancel, els.finCatAddIncomeBtn, 'income', 'finCatIncomeList');
  finCatWireAddForm(els.finCatExpenseForm, els.finCatExpenseName, els.finCatExpenseCancel, els.finCatAddExpenseBtn, 'expense', 'finCatExpenseList');

  // ===== Finance Counterparties tab =====
  const FIN_CPARTY_KIND_LABELS = { supplier: 'Поставщик', customer: 'Клиент', employee: 'Сотрудник', other: 'Другое' };

  async function renderFinCounterparties() {
    const r = await finApi('GET', '/counterparties');
    if (r.ok) cachedFinCounterparties = r.data?.items || [];
    if (els.finCpartyCounter) els.finCpartyCounter.textContent = String(cachedFinCounterparties.length);
    if (!els.finCpartyList) return;
    if (!cachedFinCounterparties.length) {
      els.finCpartyList.innerHTML = '<div class="empty">Нет контрагентов.</div>';
      return;
    }
    els.finCpartyList.innerHTML = cachedFinCounterparties.map((c) => `
      <div class="row-item">
        <div class="row-main">
          <div class="row-name">${escapeHtml(c.name)}${!c.is_active ? ' <span class="badge-muted">неактивен</span>' : ''}</div>
          <div class="row-meta">${escapeHtml(FIN_CPARTY_KIND_LABELS[c.kind] || c.kind)}${c.phone ? ' · ' + escapeHtml(c.phone) : ''}${c.inn ? ' · ИНН ' + escapeHtml(c.inn) : ''}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn-ghost btn-sm" data-cparty-edit="${escapeHtml(c.id)}">✎</button>
          <button type="button" class="btn-ghost btn-sm" data-cparty-del="${escapeHtml(c.id)}">✕</button>
        </div>
      </div>
    `).join('');
    els.finCpartyList.querySelectorAll('[data-cparty-edit]').forEach((btn) =>
      btn.addEventListener('click', () => openCpartyModal(btn.dataset.cpartyEdit)));
    els.finCpartyList.querySelectorAll('[data-cparty-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const c = cachedFinCounterparties.find((x) => x.id === btn.dataset.cpartyDel);
        if (!confirm(`Деактивировать контрагента "${c?.name}"?`)) return;
        const res = await finApi('DELETE', `/counterparties/${btn.dataset.cpartyDel}`);
        if (!res.ok) { toast('Ошибка: ' + (res.data?.error || res.status)); return; }
        await renderFinCounterparties();
      }));
  }

  function openCpartyModal(id) {
    const c = id ? cachedFinCounterparties.find((x) => x.id === id) : null;
    if (els.finCpartyId) els.finCpartyId.value = id || '';
    if (els.finCpartyModalTitle) els.finCpartyModalTitle.textContent = c ? 'Редактировать контрагента' : 'Новый контрагент';
    if (els.finCpartyForm) els.finCpartyForm.reset();
    if (c) {
      if (els.finCpartyName) els.finCpartyName.value = c.name || '';
      if (els.finCpartyKind) els.finCpartyKind.value = c.kind || 'other';
      if (els.finCpartyInn) els.finCpartyInn.value = c.inn || '';
      if (els.finCpartyPhone) els.finCpartyPhone.value = c.phone || '';
      if (els.finCpartyEmail) els.finCpartyEmail.value = c.email || '';
      if (els.finCpartyNotes) els.finCpartyNotes.value = c.notes || '';
    }
    if (els.finCpartyBackdrop) els.finCpartyBackdrop.hidden = false;
    if (els.finCpartyModal) {
      els.finCpartyModal.hidden = false;
      els.finCpartyName?.focus();
    }
  }

  function closeCpartyModal() {
    if (els.finCpartyBackdrop) els.finCpartyBackdrop.hidden = true;
    if (els.finCpartyModal) els.finCpartyModal.hidden = true;
    if (els.finCpartyForm) els.finCpartyForm.reset();
  }

  els.finCpartyAddBtn?.addEventListener('click', () => openCpartyModal(null));
  els.finCpartyClose?.addEventListener('click', closeCpartyModal);
  els.finCpartyCancel?.addEventListener('click', closeCpartyModal);
  els.finCpartyBackdrop?.addEventListener('click', closeCpartyModal);

  els.finCpartyForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = els.finCpartyId?.value;
    const body = {
      name: els.finCpartyName?.value.trim(),
      kind: els.finCpartyKind?.value || 'other',
      inn: els.finCpartyInn?.value.trim() || undefined,
      phone: els.finCpartyPhone?.value.trim() || undefined,
      email: els.finCpartyEmail?.value.trim() || undefined,
      notes: els.finCpartyNotes?.value.trim() || undefined,
    };
    const r = id
      ? await finApi('PATCH', `/counterparties/${id}`, body)
      : await finApi('POST', '/counterparties', body);
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    closeCpartyModal();
    await renderFinCounterparties();
  });

  async function finPopulateCounterpartySelects() {
    if (!cachedFinCounterparties.length) {
      const r = await finApi('GET', '/counterparties');
      if (r.ok) cachedFinCounterparties = r.data?.items || [];
    }
    const opts = '<option value="">— не указан —</option>'
      + cachedFinCounterparties.filter((c) => c.is_active).map((c) =>
        `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    if (els.finIncomeCparty) els.finIncomeCparty.innerHTML = opts;
    if (els.finExpenseCparty) els.finExpenseCparty.innerHTML = opts;
  }

  // ===== GIFT CERTIFICATES =====
  const CERT_STATUS_LABELS = { active: 'Активен', used: 'Использован', expired: 'Истёк', cancelled: 'Аннулирован' };
  let _certCurrentId = null;

  async function renderCertificates() {
    const status = document.getElementById('certStatusFilter')?.value || 'active';
    const { ok, data } = await finApi('GET', `/certificates?status=${status}`);
    const items = ok ? (data?.items || []) : [];
    const counterEl = document.getElementById('certCounter');
    if (counterEl) counterEl.textContent = String(items.length);
    const list = document.getElementById('certList');
    if (!list) return;
    if (!items.length) {
      list.innerHTML = '<div class="empty">Сертификатов нет</div>';
      return;
    }
    list.innerHTML = items.map((c) => {
      const statusCls = c.status === 'active' ? 'badge-green' : c.status === 'used' ? 'badge-gray' : 'badge-red';
      const pct = Math.round((c.balance / c.amount) * 100);
      const exp = c.expires_at ? ` · до ${c.expires_at.slice(0,10)}` : '';
      return `<div class="row-item" style="gap:12px;">
        <div style="flex:1;">
          <div class="row-name" style="font-family:monospace;font-size:15px;font-weight:800;letter-spacing:.06em;">${escapeHtml(c.code)}</div>
          <div class="row-meta">${c.client_name ? escapeHtml(c.client_name) + ' · ' : ''}${fmtMoney(c.balance)} из ${fmtMoney(c.amount)}${exp}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <div style="width:60px;height:6px;border-radius:3px;background:var(--border);">
            <div style="width:${pct}%;height:100%;border-radius:3px;background:var(--primary);"></div>
          </div>
          <span class="badge ${statusCls}">${CERT_STATUS_LABELS[c.status]||c.status}</span>
          ${c.status === 'active' ? `<button type="button" class="btn-ghost btn-xs cert-cancel-btn" data-cert-id="${c.id}">×</button>` : ''}
        </div>
      </div>`;
    }).join('');
    list.querySelectorAll('.cert-cancel-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Аннулировать сертификат?')) return;
        await finApi('PATCH', `/certificates/${btn.dataset.certId}/cancel`);
        await renderCertificates();
      });
    });
  }

  function openCertModal() {
    document.getElementById('certForm').reset();
    document.getElementById('certForm').hidden = false;
    document.getElementById('certResult').hidden = true;
    document.getElementById('certFormError').hidden = true;
    document.getElementById('certModalBackdrop').hidden = false;
    document.getElementById('certModal').hidden = false;
    document.getElementById('certAmount')?.focus();
  }

  function closeCertModal() {
    document.getElementById('certModalBackdrop').hidden = true;
    document.getElementById('certModal').hidden = true;
  }

  document.getElementById('certAddBtn')?.addEventListener('click', openCertModal);
  document.getElementById('certModalClose')?.addEventListener('click', closeCertModal);
  document.getElementById('certModalCancel')?.addEventListener('click', closeCertModal);
  document.getElementById('certModalBackdrop')?.addEventListener('click', closeCertModal);
  document.getElementById('certStatusFilter')?.addEventListener('change', () => void renderCertificates());

  document.getElementById('certForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('certFormError');
    errEl.hidden = true;
    const btn = document.getElementById('certSubmitBtn');
    btn.disabled = true; btn.textContent = 'Оформляем…';

    const fd = new FormData(e.target);
    const payload = {
      amount: parseFloat(fd.get('amount')),
      client_name: fd.get('client_name')?.trim() || null,
      expires_at: fd.get('expires_at') || null,
      notes: fd.get('notes')?.trim() || null,
    };

    const { ok, data } = await finApi('POST', '/certificates', payload);
    btn.disabled = false; btn.textContent = 'Продать';

    if (!ok) {
      errEl.textContent = data?.error || 'Ошибка создания сертификата';
      errEl.hidden = false;
      return;
    }

    document.getElementById('certForm').hidden = true;
    const resultEl = document.getElementById('certResult');
    resultEl.hidden = false;
    document.getElementById('certResultCode').textContent = data.code;
    const exp = data.expires_at ? ` · действует до ${data.expires_at}` : '';
    document.getElementById('certResultInfo').textContent = `Номинал: ${fmtMoney(data.amount)}${exp}`;

    document.getElementById('certResultCopy').onclick = () => {
      navigator.clipboard.writeText(data.code).catch(() => {});
      document.getElementById('certResultCopy').textContent = 'Скопировано ✓';
    };
    document.getElementById('certResultClose').onclick = () => {
      closeCertModal();
      void renderCertificates();
    };
  });

  // ── Certificate in sale modal ──
  let _saleCertId = null;
  let _saleCertBalance = 0;
  let _saleCertSpend = 0;

  document.getElementById('saleCertApply')?.addEventListener('click', async () => {
    if (!requireBookingPaymentPermission() || !salesCurrentBookingId) return;
    const request = _saleModalRequest;
    const identity = paymentIdentity();
    const bookingId = salesCurrentBookingId;
    const code = (document.getElementById('saleCertCode')?.value || '').trim().toUpperCase();
    const msg = document.getElementById('saleCertMsg');
    msg.textContent = '';
    msg.style.color = 'var(--text-dim)';
    if (!code) return;
    msg.textContent = 'Проверяем…';
    const { ok, data } = await apiCall('POST', `/api/bookings/${bookingId}/payment-certificate`, { code });
    if (request !== _saleModalRequest || identity !== paymentIdentity()
      || bookingId !== salesCurrentBookingId || code !== (document.getElementById('saleCertCode')?.value || '').trim().toUpperCase()
      || !canAcceptBookingPayment(decodeJwt(store.access))) return;
    if (!ok) {
      _saleCertId = null; _saleCertBalance = 0;
      msg.style.color = 'var(--danger)';
      msg.textContent = data?.message || 'Сертификат не найден';
      updateSaleTotal();
      return;
    }
    _saleCertId = data.id;
    _saleCertBalance = Number(data.balance) || 0;
    msg.style.color = 'var(--success)';
    msg.textContent = `✓ Баланс: ${fmtMoney(_saleCertBalance)}`;
    updateSaleTotal();
  });

  // Reset cert state when sale modal opens/closes
  const _origOpenSaleModal = openSaleModal;
  openSaleModal = async function(...args) {
    _saleCertId = null; _saleCertBalance = 0; _saleCertSpend = 0;
    const codeEl = document.getElementById('saleCertCode');
    const msgEl = document.getElementById('saleCertMsg');
    if (codeEl) codeEl.value = '';
    if (msgEl) msgEl.textContent = '';
    return _origOpenSaleModal(...args);
  };

  async function openFinModal(backdrop, modal, setupFn) {
    finPopulateAccountSelects();
    await finPopulateCounterpartySelects();
    if (setupFn) await setupFn();
    backdrop.hidden = false;
    modal.hidden = false;
    const firstInput = modal.querySelector('input:not([type=hidden]), select');
    if (firstInput) firstInput.focus();
  }
  function closeFinModal(backdrop, modal, form) {
    backdrop.hidden = true;
    modal.hidden = true;
    if (form) form.reset();
  }

  // Finance sub-nav clicks
  if (els.financeSubnav) {
    els.financeSubnav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fin-tab]');
      if (!btn) return;
      financeTab = btn.dataset.finTab;
      void renderFinanceView();
    });
  }

  // Period pills (Сегодня / Вчера / Неделя / Месяц / Год)
  document.querySelectorAll('#finPeriodBar .fin-period-pill').forEach((b) => {
    b.addEventListener('click', () => {
      finPeriod = b.dataset.finPeriod;
      localStorage.setItem('fin_period', finPeriod);
      document.querySelectorAll('#finPeriodBar .fin-period-pill').forEach((x) => {
        x.classList.toggle('active', x.dataset.finPeriod === finPeriod);
      });
      void renderFinanceView();
    });
  });
  // отметить активный pill при загрузке
  document.querySelectorAll('#finPeriodBar .fin-period-pill').forEach((x) => {
    x.classList.toggle('active', x.dataset.finPeriod === finPeriod);
  });

  // Filter drawer toggle
  document.getElementById('finFiltersBtn')?.addEventListener('click', () => {
    const drawer = document.getElementById('finFiltersDrawer');
    if (drawer) drawer.hidden = !drawer.hidden;
  });

  // Filter changes
  ['finFilterAccount', 'finFilterCategory', 'finFilterKind', 'finFilterMethod'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', (e) => {
      const key = id === 'finFilterAccount' ? 'account_id'
        : id === 'finFilterCategory' ? 'category_id'
          : id === 'finFilterMethod' ? 'payment_method' : 'kind';
      finFilters[key] = e.target.value;
      void renderFinanceView();
    });
  });
  document.getElementById('finFiltersReset')?.addEventListener('click', () => {
    finFilters.account_id = ''; finFilters.category_id = ''; finFilters.kind = ''; finFilters.payment_method = '';
    ['finFilterAccount', 'finFilterCategory', 'finFilterKind', 'finFilterMethod'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    void renderFinanceView();
  });

  // Заполняет dropdown'ы фильтров текущими счетами и категориями.
  function finUpdateFilterDropdowns() {
    const accSel = document.getElementById('finFilterAccount');
    if (accSel) {
      const cur = accSel.value;
      accSel.innerHTML = '<option value="">Все счета</option>'
        + cachedFinAccounts.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join('');
      accSel.value = cur;
    }
    const catSel = document.getElementById('finFilterCategory');
    if (catSel) {
      const cur = catSel.value;
      const allCats = [...(cachedFinCategories.income || []), ...(cachedFinCategories.expense || [])];
      catSel.innerHTML = '<option value="">Все статьи</option>'
        + allCats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${c.kind === 'income' ? '+' : '−'})</option>`).join('');
      catSel.value = cur;
    }
  }

  // + Доход button
  if (els.finAddIncomeBtn) {
    els.finAddIncomeBtn.addEventListener('click', () => {
      void openFinModal(els.finIncomeBackdrop, els.finIncomeModal, async () => {
        if (!els.finIncomeDate.value) els.finIncomeDate.value = todayLocalISO();
        await finPopulateCategorySelect(els.finIncomeCategory, 'income');
      });
    });
  }
  if (els.finIncomeClose) els.finIncomeClose.addEventListener('click', () => closeFinModal(els.finIncomeBackdrop, els.finIncomeModal, els.finIncomeForm));
  if (els.finIncomeCancel) els.finIncomeCancel.addEventListener('click', () => closeFinModal(els.finIncomeBackdrop, els.finIncomeModal, els.finIncomeForm));
  if (els.finIncomeBackdrop) els.finIncomeBackdrop.addEventListener('click', () => closeFinModal(els.finIncomeBackdrop, els.finIncomeModal, els.finIncomeForm));
  if (els.finIncomeForm) {
    els.finIncomeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await finApi('POST', '/operations/income', {
        account_id: els.finIncomeAccount.value,
        amount: parseFloat(els.finIncomeAmount.value) || 0,
        op_date: els.finIncomeDate.value,
        category_id: els.finIncomeCategory.value || undefined,
        counterparty_id: els.finIncomeCparty?.value || undefined,
        note: els.finIncomeNote.value.trim() || undefined,
      });
      if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
      closeFinModal(els.finIncomeBackdrop, els.finIncomeModal, els.finIncomeForm);
      await renderFinanceView();
    });
  }

  // Один редактор для создания и исправления ручных расходов.
  els.finAddExpenseBtn?.addEventListener('click', () => { void openExpenseEditor(); });
  [els.finExpenseClose, els.finExpenseCancel, els.finExpenseBackdrop].forEach((element) => {
    element?.addEventListener('click', () => closeFinModal(els.finExpenseBackdrop, els.finExpenseModal, els.finExpenseForm));
  });
  els.finExpenseForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const amount = Number(els.finExpenseAmount.value);
    if (!Number.isFinite(amount) || amount <= 0) { toast('Укажите сумму расхода больше нуля'); return; }
    const submit = els.finExpenseForm.querySelector('[type="submit"]');
    submit.disabled = true;
    const id = editingExpenseId;
    try {
      const result = await finApi(id ? 'PATCH' : 'POST', id ? `/operations/${id}` : '/operations/expense', {
        account_id: els.finExpenseAccount.value,
        amount,
        op_date: els.finExpenseDate.value,
        category_id: els.finExpenseCategory.value || (id ? null : undefined),
        counterparty_id: els.finExpenseCparty?.value || (id ? null : undefined),
        note: els.finExpenseNote.value.trim() || (id ? null : undefined),
      });
      if (!result.ok) { toast(result.data?.message || result.data?.error || 'Расход не сохранён'); return; }
      closeFinModal(els.finExpenseBackdrop, els.finExpenseModal, els.finExpenseForm);
      editingExpenseId = null;
      await renderFinanceView();
      if (document.getElementById('finHistoryReport').open) await loadFinanceHistory();
      toast(id ? 'Расход изменён. Предыдущее значение сохранено в истории.' : 'Расход создан');
    } finally { submit.disabled = false; }
  });

  // Перемещение button
  if (els.finTransferBtn) {
    els.finTransferBtn.addEventListener('click', () => {
      void openFinModal(els.finTransferBackdrop, els.finTransferModal, async () => {
        if (!els.finTransferDate.value) els.finTransferDate.value = todayLocalISO();
      });
    });
  }
  if (els.finTransferClose) els.finTransferClose.addEventListener('click', () => closeFinModal(els.finTransferBackdrop, els.finTransferModal, els.finTransferForm));
  if (els.finTransferCancel) els.finTransferCancel.addEventListener('click', () => closeFinModal(els.finTransferBackdrop, els.finTransferModal, els.finTransferForm));
  if (els.finTransferBackdrop) els.finTransferBackdrop.addEventListener('click', () => closeFinModal(els.finTransferBackdrop, els.finTransferModal, els.finTransferForm));
  if (els.finTransferForm) {
    els.finTransferForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fromId = els.finTransferFrom.value;
      const toId = els.finTransferTo.value;
      if (fromId === toId) { toast('Выберите разные счета.'); return; }
      const r = await finApi('POST', '/operations/transfer', {
        from_account_id: fromId,
        to_account_id: toId,
        amount: parseFloat(els.finTransferAmount.value) || 0,
        op_date: els.finTransferDate.value,
        note: els.finTransferNote.value.trim() || undefined,
      });
      if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
      closeFinModal(els.finTransferBackdrop, els.finTransferModal, els.finTransferForm);
      await renderFinanceView();
    });
  }

  // + Счёт button
  if (els.finAddAccountBtn) {
    els.finAddAccountBtn.addEventListener('click', () => {
      void openFinModal(els.finAccountBackdrop, els.finAccountModal, null);
    });
  }
  if (els.finAccountClose) els.finAccountClose.addEventListener('click', () => closeFinModal(els.finAccountBackdrop, els.finAccountModal, els.finAccountForm));
  if (els.finAccountCancel) els.finAccountCancel.addEventListener('click', () => closeFinModal(els.finAccountBackdrop, els.finAccountModal, els.finAccountForm));
  if (els.finAccountBackdrop) els.finAccountBackdrop.addEventListener('click', () => closeFinModal(els.finAccountBackdrop, els.finAccountModal, els.finAccountForm));
  if (els.finAccountForm) {
    els.finAccountForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = els.finAccountName.value.trim();
      if (!name) return;
      const r = await finApi('POST', '/accounts', {
        name,
        type: 'cash',
        initial_balance: parseFloat(els.finAccountInitBal.value) || 0,
      });
      if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
      closeFinModal(els.finAccountBackdrop, els.finAccountModal, els.finAccountForm);
      await renderFinanceView();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (els.finIncomeModal && !els.finIncomeModal.hidden) closeFinModal(els.finIncomeBackdrop, els.finIncomeModal, els.finIncomeForm);
    if (els.finExpenseModal && !els.finExpenseModal.hidden) closeFinModal(els.finExpenseBackdrop, els.finExpenseModal, els.finExpenseForm);
    if (els.finTransferModal && !els.finTransferModal.hidden) closeFinModal(els.finTransferBackdrop, els.finTransferModal, els.finTransferForm);
    if (els.finAccountModal && !els.finAccountModal.hidden) closeFinModal(els.finAccountBackdrop, els.finAccountModal, els.finAccountForm);
  });

  // ============================================================ *
  // SALARY (Sprint 1) — Tab 1 (Расчёт), Tab 4 (Схемы), 2 модалки.  *
  // Backend ещё нет; источник — cachedMasters + localStorage схемы. *
  // ============================================================ */
  const SAL_LS_SCHEMES = 'samaya_salary_schemes_v1';
  const SAL_LS_PERIOD = 'samaya_salary_period';
  // Произвольный период («Период»): границы переживают перезагрузку вместе
  // с выбранным пресетом, иначе после F5 фильтр молча съезжал на «сегодня».
  const SAL_LS_CUSTOM = 'samaya_salary_custom_range';
  const SAL_SCHEME_LABELS = {
    rate: 'Ставка',
    rate_plus_percent: 'Ставка + % с продаж (- скидка)',
    percent_only: '% с продаж',
  };

  let salPeriod = localStorage.getItem(SAL_LS_PERIOD) || 'today';
  // Границы произвольного периода. По умолчанию — текущий месяц с 1-го числа
  // по сегодня (то же, что пресет «Месяц»), чтобы форма открывалась осмысленной.
  let salCustomRange = (() => {
    try {
      const v = JSON.parse(localStorage.getItem(SAL_LS_CUSTOM) || 'null');
      if (v && /^\d{4}-\d{2}-\d{2}$/.test(v.from || '') && /^\d{4}-\d{2}-\d{2}$/.test(v.to || '')) return v;
    } catch { /* повреждённое значение — берём дефолт */ }
    return rollingRange('month');
  })();
  let salSchemes = [];
  let salActiveTab = 'payroll';
  let cachedSalCalc = null;       // {from, to, days, items: [{master_id, rate, pct_services, pct_salon, guaranteed, total}]}
  let cachedSalAccruals = [];     // [{id, master_id, amount, period_from, period_to, source_kind, source, note, created_at}]
  let cachedSalSettlements = [];  // [{master_id, master_name, accrued_total, paid_total, balance}]
  let cachedSalFinAccounts = [];  // accounts list for payout modal
  let salMigrationDone = false;

  async function salApi(method, path, body) {
    return apiCall(method, '/api/salary' + path, body);
  }

  // Загружает схемы с backend в кэш salSchemes (с нормализацией effective_from к YYYY-MM-DD).
  async function salLoadSchemes() {
    if (!store.access) { salSchemes = []; return; }
    const r = await salApi('GET', '/schemes');
    if (!r.ok) { salSchemes = []; return; }
    salSchemes = (r.data?.items || []).map((s) => ({
      ...s,
      effective_from: typeof s.effective_from === 'string' ? s.effective_from.slice(0, 10) : s.effective_from,
      effective_to: typeof s.effective_to === 'string' ? s.effective_to.slice(0, 10) : s.effective_to,
    }));
  }
  function salSaveSchemes() { /* no-op: persist через API */ }


  // Активная схема для мастера на дату (берём ту, у которой effective_from ≤ date и она самая свежая)
  function salActiveScheme(masterId, dateIso) {
    const list = salSchemes
      .filter((s) => s.master_id === masterId && s.effective_from <= dateIso)
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    return list[0] || null;
  }

  // Расчёт по схеме за период — читаем из API-кэша cachedSalCalc.
  // Backend (salary-service) уже учёл активную схему, продажи (completed bookings),
  // гарантированную сумму и rate-period нормализацию.
  function salCalcRow(master, range) {
    const empty = {
      rate: 0, percent_services: 0, percent_salon: 0, guaranteed: 0, total: 0,
      commission_total: 0, worked_days: null, is_cleaner: false, is_manager: false,
      accrued_instant: 0, to_accrue: 0,
    };
    if (!cachedSalCalc || cachedSalCalc.from?.slice(0, 10) !== range.from || cachedSalCalc.to?.slice(0, 10) !== range.to) return empty;
    const item = cachedSalCalc.items?.find((x) => x.master_id === master.id);
    if (!item) return empty;
    return {
      rate: item.rate || 0,
      percent_services: item.pct_services || 0,
      percent_salon: item.pct_salon || 0,
      guaranteed: item.guaranteed || 0,
      commission_total: item.commission_total || 0,
      worked_days: item.worked_days ?? null,
      is_cleaner: !!item.is_cleaner,
      is_manager: !!item.is_manager,
      total: item.total || 0,
      // Часть зарплаты уже начислена сразу после оплаты записей — в конце
      // месяца доначисляем только остаток, иначе деньги уйдут дважды.
      accrued_instant: item.accrued_instant || 0,
      to_accrue: item.to_accrue != null ? item.to_accrue : (item.total || 0),
    };
  }

  async function salLoadCalc(range) {
    if (!store.access) { cachedSalCalc = null; return; }
    const r = await salApi('GET', `/calculate?from=${range.from}&to=${range.to}`);
    cachedSalCalc = r.ok ? r.data : null;
  }

  async function salLoadFinAccounts() {
    if (!store.access) { cachedSalFinAccounts = []; return; }
    const r = await apiCall('GET', '/api/finance/accounts');
    cachedSalFinAccounts = r.ok ? (r.data?.items || []).filter((a) => a.is_active) : [];
  }

  // ----- Migration of localStorage salary data → backend -----
  async function migrateLocalStorageSalary() {
    if (salMigrationDone) return;
    salMigrationDone = true;
    const lsSchemes = (() => { try { return JSON.parse(localStorage.getItem(SAL_LS_SCHEMES) || '[]'); } catch { return []; } })();
    const lsAccruals = (() => { try { return JSON.parse(localStorage.getItem(SAL_LS_ACCRUALS) || '[]'); } catch { return []; } })();
    if (!lsSchemes.length && !lsAccruals.length) return;
    if (salSchemes.length > 0 || cachedSalAccruals.length > 0) {
      // backend уже не пуст — чистим LS
      localStorage.removeItem(SAL_LS_SCHEMES);
      localStorage.removeItem(SAL_LS_ACCRUALS);
      return;
    }
    if (!confirm(`Найдены сохранённые в браузере данные зарплаты: ${lsSchemes.length} схем(ы), ${lsAccruals.length} начислений. Перенести на сервер?`)) {
      return;
    }
    let okSchemes = 0, failSchemes = 0;
    for (const s of lsSchemes) {
      const r = await salApi('POST', '/schemes', {
        master_id: s.master_id,
        scheme_type: s.scheme_type,
        rate_amount: Number(s.rate_amount) || 0,
        rate_period: s.rate_period || 'month',
        percent_services: Number(s.percent_services) || 0,
        percent_goods: Number(s.percent_goods) || 0,
        apply_discount: !!s.apply_discount,
        guaranteed: Number(s.guaranteed) || 0,
        effective_from: s.effective_from || todayLocalISO(),
        notes: s.notes || undefined,
      });
      if (r.ok) okSchemes++; else failSchemes++;
    }
    let okAcc = 0, failAcc = 0;
    for (const a of lsAccruals) {
      const sourceKind = a.type === 'penalty' ? 'penalty' : a.type === 'bonus' ? 'bonus' : a.type === 'payout' ? 'manual' : 'auto_calc';
      const signedAmount = (a.type === 'penalty' || a.type === 'payout') ? -Math.abs(Number(a.amount) || 0) : Math.abs(Number(a.amount) || 0);
      const r = await salApi('POST', '/accruals', {
        master_id: a.master_id,
        amount: signedAmount,
        source_kind: sourceKind,
        source: a.source || a.reason || undefined,
        period_from: a.period_from || undefined,
        period_to: a.period_to || undefined,
        note: a.reason || undefined,
      });
      if (r.ok) okAcc++; else failAcc++;
    }
    if (failSchemes === 0 && failAcc === 0) {
      localStorage.removeItem(SAL_LS_SCHEMES);
      localStorage.removeItem(SAL_LS_ACCRUALS);
      toast(`Перенесено: ${okSchemes} схем(ы), ${okAcc} начислений. Локальные данные удалены.`);
    } else {
      toast(`Перенесено схем ${okSchemes}/${okSchemes + failSchemes}, начислений ${okAcc}/${okAcc + failAcc}. Локальные данные оставлены.`);
    }
    await salLoadSchemes();
  }

  // ----- View activation -----
  async function activateSalaryView() {
    if (!cachedMasters.length) await loadMasters();
    await Promise.all([
      salLoadSchemes(),
      salLoadAccrualsApi(),
      salLoadFinAccounts(),
      salLoadSettlements(),
      salLoadCommissions(),
      salLoadStaffGroups(),
      // Категории нужны для правил «процент с группы услуг» — без них
      // выпадающий список групп услуг оказался бы пустым.
      loadServiceCategories(),
    ]);
    await salLoadCalc(salRange(salPeriod));
    await migrateLocalStorageSalary();
    salPopulateMasterSelects();
    renderSalary();
  }

  function salPopulateMasterSelects() {
    const opts = '<option value="">Все сотрудники</option>' +
      cachedMasters.filter((m) => m.is_active).map((m) =>
        `<option value="${m.id}">${escapeHtml(m.display_name || '—')}</option>`).join('');
    const sel1 = document.getElementById('salPayrollMaster');
    const sel2 = document.getElementById('salSchemesMaster');
    const sel3 = document.getElementById('salSchemeMaster'); // в модалке
    if (sel1) sel1.innerHTML = opts;
    if (sel2) sel2.innerHTML = opts;
    if (sel3) sel3.innerHTML = '<option value="">— выберите —</option>' +
      cachedMasters.filter((m) => m.is_active).map((m) =>
        `<option value="${m.id}">${escapeHtml(m.display_name || '—')}</option>`).join('');
  }

  function salSwitchTab(tab) {
    salActiveTab = tab;
    document.querySelectorAll('#salarySubnav .subnav-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.salTab === tab);
    });
    ['payroll', 'settlements', 'accruals', 'schemes', 'commissions'].forEach((k) => {
      const el = document.getElementById('salTab' + k.charAt(0).toUpperCase() + k.slice(1));
      if (el) el.hidden = (k !== tab);
    });
    renderSalary();
  }

  function renderSalary() {
    if (salActiveTab === 'payroll') renderSalaryPayroll();
    if (salActiveTab === 'schemes') renderSalarySchemes();
    if (salActiveTab === 'commissions') { renderSalaryCommissions(); renderStaffGroups(); }
  }

  // ----- Tab 1: Payroll -----
  function renderSalaryPayroll() {
    const list = document.getElementById('salPayrollList');
    if (!list) return;
    const filter = document.getElementById('salPayrollMaster')?.value || '';
    const range = salRange(salPeriod);
    // Подпись фактического диапазона: у «Месяца» это 1-е число по сегодня,
    // и без явной даты «К начислению» выглядит как расчёт за весь месяц.
    const dm = (iso) => iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4);
    const perEl = document.getElementById('salPayrollPeriodLabel');
    if (perEl) {
      perEl.textContent = range.from === range.to
        ? dm(range.from)
        : `${dm(range.from)} — ${dm(range.to)} · ${range.days} дн.`;
    }
    let masters = cachedMasters.filter((m) => m.is_active);
    if (filter) masters = masters.filter((m) => m.id === filter);

    if (masters.length === 0) {
      list.innerHTML = '<div class="empty">Нет активных сотрудников. Добавьте сотрудника в разделе «Сотрудники», затем создайте схему расчёта.</div>';
      const totalEl = document.getElementById('salPayrollTotal');
      if (totalEl) totalEl.textContent = '0 ₽';
      const nEl = document.getElementById('salPayrollMastersN');
      if (nEl) nEl.textContent = '0 сотрудников';
      return;
    }

    const rows = masters.map((m) => ({ master: m, calc: salCalcRow(m, range) }));
    rows.sort((a, b) => b.calc.total - a.calc.total);

    const sum = rows.reduce((acc, r) => ({
      rate: acc.rate + r.calc.rate,
      percent_services: acc.percent_services + r.calc.percent_services,
      percent_salon: acc.percent_salon + r.calc.percent_salon,
      guaranteed: acc.guaranteed + r.calc.guaranteed,
      total: acc.total + r.calc.total,
    }), { rate: 0, percent_services: 0, percent_salon: 0, guaranteed: 0, total: 0 });

    const fmtCell = (v, label = '') => v > 0
      ? `<div class="sg-col sg-col-num" data-label="${label}">${fmtMoney(v)}</div>`
      : `<div class="sg-col sg-col-num empty-val" data-label="${label}">—</div>`;

    const summary = `
      <div class="sal-row summary">
        <div class="sg-col sg-col-master"><b>Итого</b></div>
        ${fmtCell(sum.percent_services, '% с продаж')}
        ${fmtCell(sum.percent_salon, '% с продаж салона')}
        ${fmtCell(sum.rate, 'Оклад / Повременная')}
        ${fmtCell(sum.guaranteed, 'Гарантированная')}
        <div class="sg-col sg-col-num sg-col-total" data-label="К начислению">${fmtMoney(sum.total)}</div>
      </div>
    `;

    const body = rows.map(({ master, calc }) => {
      const initials = (master.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
      const roleLabel = master.provides_services === false
        ? (master.position || master.specialization || (calc.is_cleaner ? 'Техничка' : 'Менеджер'))
        : (master.specialization || '');
      const isCleaner = calc.is_cleaner;
      const isManager = calc.is_manager;
      return `
        <div class="sal-row${isCleaner ? ' sal-row-cleaner' : isManager ? ' sal-row-manager' : ''}" data-master-id="${master.id}">
          <div class="sg-col sg-col-master">
            <div class="sal-master-cell">
              <div class="user-avatar small" style="background:${stringToColor(master.id)}">${escapeHtml(initials || '?')}</div>
              <div class="sal-master-info">
                <div class="sal-master-name">${escapeHtml(master.display_name || '—')}</div>
                <div class="sal-master-role">${escapeHtml(roleLabel)}</div>
              </div>
            </div>
          </div>
          ${isCleaner
            ? `${fmtCell(calc.worked_days != null ? calc.worked_days : 0, 'Смен')}
               <div class="sg-col sg-col-num empty-val" data-label="% с продаж">—</div>
               ${fmtCell(calc.rate, 'Оклад / Повременная')}
               ${fmtCell(calc.guaranteed, 'Гарантированная')}`
            : isManager
            ? `${fmtCell(calc.commission_total, 'Комиссии')}
               <div class="sg-col sg-col-num empty-val" data-label="% с продаж">—</div>
               ${fmtCell(calc.rate, 'Оклад / Повременная')}
               ${fmtCell(calc.guaranteed, 'Гарантированная')}`
            : `${fmtCell(calc.percent_services, '% с продаж')}
               ${fmtCell(calc.percent_salon, '% с продаж салона')}
               ${fmtCell(calc.rate, 'Оклад / Повременная')}
               ${fmtCell(calc.guaranteed, 'Гарантированная')}`
          }
          <div class="sg-col sg-col-num sg-col-total" data-label="К начислению">${fmtMoney(calc.total)}</div>
        </div>
      `;
    }).join('');

    list.innerHTML = summary + body;

    const totalEl = document.getElementById('salPayrollTotal');
    if (totalEl) totalEl.textContent = sum.total.toLocaleString('ru-RU') + ' ₽';
    const nEl = document.getElementById('salPayrollMastersN');
    if (nEl) nEl.textContent = `${rows.length} ${rows.length === 1 ? 'сотрудник' : (rows.length < 5 ? 'сотрудника' : 'сотрудников')}`;
  }

  // ----- Tab 4: Schemes -----
  function renderSalarySchemes() {
    const list = document.getElementById('salSchemesList');
    if (!list) return;
    const filter = document.getElementById('salSchemesMaster')?.value || '';
    let items = salSchemes.slice();
    if (filter) items = items.filter((s) => s.master_id === filter);
    items.sort((a, b) => b.effective_from.localeCompare(a.effective_from));

    if (items.length === 0) {
      list.innerHTML = '<div class="empty">Схем зарплаты пока нет. Кнопка «+ Добавить схему» — справа сверху.</div>';
      return;
    }

    const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name || '—']));
    list.innerHTML = items.map((s) => {
      const masterName = masterMap.get(s.master_id) || '—';
      return `
        <div class="sal-row sal-row--clickable" data-scheme-id="${s.id}">
          <div class="sg-col sg-col-master"><a href="#" class="sal-link" data-act="edit">${escapeHtml(masterName)}</a></div>
          <div class="sg-col">${escapeHtml(SAL_SCHEME_LABELS[s.scheme_type] || s.scheme_type)}</div>
          <div class="sg-col sg-col-date">${escapeHtml(s.effective_from)}</div>
          <div class="sg-col sg-col-action">
            <button type="button" class="sal-row-action" data-act="dup" title="Дубликат">⧉</button>
          </div>
          <div class="sg-col sg-col-action">
            <button type="button" class="sal-row-action danger" data-act="del" title="Удалить">×</button>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const id = btn.closest('.sal-row').dataset.schemeId;
        const act = btn.dataset.act;
        const s = salSchemes.find((x) => x.id === id);
        if (!s) return;
        if (act === 'edit') {
          // Схемы версионные: «правка» открывает форму с текущими значениями,
          // сохранение создаст новую версию, прежняя закроется этой датой.
          salOpenSchemeModal();
          salSchemePrefill(s);
          return;
        }
        if (act === 'dup') {
          const r = await salApi('POST', '/schemes', {
            master_id: s.master_id,
            scheme_type: s.scheme_type,
            rate_amount: Number(s.rate_amount) || 0,
            rate_period: s.rate_period || 'month',
            percent_services: Number(s.percent_services) || 0,
            percent_goods: Number(s.percent_goods) || 0,
            apply_discount: !!s.apply_discount,
            guaranteed: Number(s.guaranteed) || 0,
            effective_from: todayLocalISO(),
            notes: s.notes || undefined,
          });
          if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
          await salLoadSchemes();
          await salLoadCalc(salRange(salPeriod));
          renderSalarySchemes();
        } else if (act === 'del') {
          if (!confirm('Удалить схему?')) return;
          const r = await salApi('DELETE', `/schemes/${id}`);
          if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
          await salLoadSchemes();
          await salLoadCalc(salRange(salPeriod));
          renderSalarySchemes();
        }
      });
    });
  }

  function salSchemePrefill(s) {
    const setV = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
    setV('salSchemeMaster', s.master_id);
    const typeRadio = document.querySelector(`#salSchemeForm input[name="scheme_type"][value="${s.scheme_type}"]`);
    if (typeRadio) { typeRadio.checked = true; typeRadio.dispatchEvent(new Event('change', { bubbles: true })); }
    setV('salSchemeRate', Number(s.rate_amount) || '');
    setV('salSchemePeriod', s.rate_period || 'month');
    setV('salSchemePctSvc', Number(s.percent_services) || 0);
    setV('salSchemePctGoods', Number(s.percent_goods) || 0);
    setV('salSchemePctCompany', Number(s.percent_company) || 0);
    setV('salSchemePctCreated', Number(s.percent_created) || 0);
    setV('salSchemeGuarantee', Number(s.guaranteed) || '');
    const disc = document.getElementById('salSchemeUseDiscount');
    if (disc) disc.checked = !!s.apply_discount;
    const title = document.getElementById('salSchemeModalTitle');
    if (title) title.textContent = 'Изменение схемы ЗП';
  }

  // ----- Modal: salary_scheme_create -----
  function salOpenSchemeModal() {
    msrResetStaged();
    salPopulateMasterSelects();
    const today = todayLocalISO();
    const dateInp = document.getElementById('salSchemeStart');
    if (dateInp) dateInp.value = today;
    salUpdateSchemeFields();
    const back = document.getElementById('salSchemeModalBackdrop');
    if (back) back.hidden = false;
    const err = document.getElementById('salSchemeError');
    if (err) err.hidden = true;
  }
  function salCloseSchemeModal() {
    const back = document.getElementById('salSchemeModalBackdrop');
    if (back) back.hidden = true;
    const f = document.getElementById('salSchemeForm');
    if (f) f.reset();
    // Закрыли окно — набранные ставки по услугам уходят вместе с ним:
    // при «Отмене» их не должно остаться, после сохранения они уже записаны.
    msrResetStaged();
  }
  function salUpdateSchemeFields() {
    const type = document.querySelector('input[name="scheme_type"]:checked')?.value || 'rate';
    const showRate = type === 'rate' || type === 'rate_plus_percent';
    const showPct = type === 'percent_only' || type === 'rate_plus_percent';
    // querySelectorAll: элементов с этими классами несколько (поля процентов
    // И кнопка «Детальные настройки») — одиночный querySelector оставлял
    // кнопку навсегда скрытой.
    document.querySelectorAll('.sal-rate-fields').forEach((el) => { el.hidden = !showRate; });
    document.querySelectorAll('.sal-percent-fields').forEach((el) => { el.hidden = !showPct; });
  }

  async function salSubmitScheme(e) {
    e.preventDefault();
    const f = e.target;
    const fd = new FormData(f);
    const master_id = String(fd.get('master_id') || '');
    const scheme_type = String(fd.get('scheme_type') || 'rate');
    const effective_from = String(fd.get('effective_from') || todayLocalISO());
    const err = document.getElementById('salSchemeError');
    if (!master_id) { err.textContent = 'Выберите сотрудника'; err.hidden = false; return; }

    const payload = {
      master_id, scheme_type, effective_from,
      rate_amount: Number(fd.get('rate_amount')) || 0,
      rate_period: String(fd.get('rate_period') || 'month'),
      percent_services: Number(fd.get('percent_services')) || 0,
      percent_goods: Number(fd.get('percent_goods')) || 0,
      apply_discount: !!fd.get('apply_discount'),
      guaranteed: Number(fd.get('guaranteed')) || 0,
      percent_company: Number(fd.get('percent_company')) || 0,
      percent_created: Number(fd.get('percent_created')) || 0,
      notes: String(fd.get('notes') || '') || undefined,
    };
    if (scheme_type === 'rate' && payload.rate_amount <= 0) {
      err.textContent = 'Укажите ставку больше 0'; err.hidden = false; return;
    }
    // Ставки по услугам, набранные в «Детальных настройках» этого же окна.
    const staged = msrTouched && msrMasterId === master_id;

    // «Ставка + %» с нулями во всех полях сохранялась молча — проверок на этот
    // тип не было вовсе. Так в базе и появились пустые схемы: человек значится
    // на «выход + %», а и ставка, и процент нули, поэтому расчёт даёт ноль и
    // «за выход» будто не начисляется.
    const allPercentsZero = payload.percent_services <= 0
      && payload.percent_company <= 0 && payload.percent_created <= 0;
    if (scheme_type === 'rate_plus_percent' && payload.rate_amount <= 0 && allPercentsZero) {
      err.textContent = 'Пустая схема: укажите ставку за выход или хотя бы один процент';
      err.hidden = false; return;
    }

    if (scheme_type === 'percent_only' && allPercentsZero) {
      // Нули в этом окне законны, если процент задан поштучно в «Детальных
      // настройках»: там и живёт схема «20% с одной услуги, 3% с другой».
      // Набранное в этой сессии считаем как есть; иначе спрашиваем сервер —
      // ставки могли быть сохранены раньше, а детальную модалку не открывали.
      let hasPerService = staged && msrRates.size > 0;
      if (!hasPerService && !staged) {
        const rr = await salApi('GET', `/schemes/service-rates/${master_id}`);
        hasPerService = !!(rr.ok && (rr.data?.items || []).length);
      }
      if (!hasPerService) {
        err.textContent = 'Укажите процент — общий здесь или по услугам в «Детальных настройках»';
        err.hidden = false; return;
      }
    }
    const r = await salApi('POST', '/schemes', payload);
    if (!r.ok) {
      err.textContent = 'Ошибка: ' + (r.data?.error || r.status);
      err.hidden = false;
      return;
    }
    // Схема записана — только теперь фиксируем ставки по услугам. Если их не
    // трогали, PUT не шлём: он полностью заменяет набор и стёр бы прежние.
    if (staged) {
      const items = [...msrRates.entries()].map(([service_id, mr]) => ({
        service_id, percent: mr.percent, fixed_amount: mr.fixed_amount,
      }));
      const rr = await salApi('PUT', `/schemes/service-rates/${master_id}`, { items });
      if (!rr.ok) {
        // Схема уже сохранена, поэтому не откатываем — говорим, что именно не доехало.
        err.textContent = 'Схема сохранена, но ставки по услугам не записались: '
          + (rr.data?.error || rr.status);
        err.hidden = false;
        return;
      }
    }
    salCloseSchemeModal();
    await salLoadSchemes();
    await salLoadCalc(salRange(salPeriod));
    salSwitchTab('schemes');
  }

  // ----- Modal: payroll_run -----
  function salOpenPayrollModal() {
    const range = salRange(salPeriod);
    const fromI = document.getElementById('salPayrollFrom');
    const toI = document.getElementById('salPayrollTo');
    if (fromI) fromI.value = range.from;
    if (toI) toI.value = range.to;
    salRebuildPayrollPreview();
    const back = document.getElementById('salPayrollModalBackdrop');
    if (back) back.hidden = false;
  }
  function salClosePayrollModal() {
    const back = document.getElementById('salPayrollModalBackdrop');
    if (back) back.hidden = true;
  }
  function salRebuildPayrollPreview() {
    const fromI = document.getElementById('salPayrollFrom');
    const toI = document.getElementById('salPayrollTo');
    if (!fromI || !toI) return;
    const from = fromI.value, to = toI.value;
    const days = Math.max(1, Math.round((new Date(to) - new Date(from)) / 86400000) + 1);
    const range = { from, to, days };
    const masters = cachedMasters.filter((m) => m.is_active);
    const rows = masters.map((m) => ({ master: m, calc: salCalcRow(m, range) }));
    let total = 0;
    // Начисляем остаток: доля за услуги и за оформление уже ушла сотруднику
    // сразу после оплаты записи, здесь добираем пул, ставку и проценты периода.
    const html = rows.map(({ master, calc }) => {
      total += calc.to_accrue;
      const already = calc.accrued_instant > 0
        ? `<div class="sal-pp-already">уже начислено сразу: ${fmtMoney(calc.accrued_instant)} ₽ из ${fmtMoney(calc.total)} ₽</div>`
        : '';
      return `
        <div class="sal-payroll-pp-row">
          <input type="checkbox" data-master-id="${master.id}" ${calc.to_accrue > 0 ? 'checked' : ''} />
          <div>${escapeHtml(master.display_name || '—')}${already}</div>
          <div class="sal-pp-amount">${fmtMoney(calc.to_accrue)} ₽</div>
        </div>
      `;
    }).join('');
    const list = document.getElementById('salPayrollPreview');
    if (list) list.innerHTML = html || '<div class="empty">Нет активных сотрудников.</div>';
    const totalEl = document.getElementById('salPayrollPreviewTotal');
    if (totalEl) totalEl.textContent = total.toLocaleString('ru-RU') + ' ₽';
    if (list) {
      list.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.addEventListener('change', () => {
          let t = 0;
          list.querySelectorAll('.sal-payroll-pp-row').forEach((row) => {
            const cb = row.querySelector('input');
            if (cb && cb.checked) {
              const txt = row.querySelector('.sal-pp-amount').textContent;
              t += Number(txt.replace(/[^\d]/g, '')) || 0;
            }
          });
          if (totalEl) totalEl.textContent = t.toLocaleString('ru-RU') + ' ₽';
        });
      });
    }
  }
  async function salSubmitPayroll(e) {
    e.preventDefault();
    const list = document.getElementById('salPayrollPreview');
    const checked = Array.from(list.querySelectorAll('input:checked')).map((c) => c.dataset.masterId);
    if (checked.length === 0) {
      const err = document.getElementById('salPayrollError');
      err.textContent = 'Выберите хотя бы одного сотрудника';
      err.hidden = false;
      return;
    }
    const range = {
      from: document.getElementById('salPayrollFrom').value,
      to: document.getElementById('salPayrollTo').value,
    };
    // calc для каждой выбранной мастера → загрузим свежий расчёт за указанный период
    await salLoadCalc(range);
    const items = checked
      .map((masterId) => {
        const m = cachedMasters.find((x) => x.id === masterId);
        if (!m) return null;
        const calc = salCalcRow(m, { ...range, days: Math.max(1, Math.round((new Date(range.to) - new Date(range.from)) / 86400000) + 1) });
        const amount = calc.to_accrue;
        if (!amount || amount <= 0) return null;
        return {
          master_id: masterId,
          amount,
          source_kind: 'auto_calc',
          source: `Расчёт ЗП ${range.from} — ${range.to}`,
          period_from: range.from,
          period_to: range.to,
        };
      })
      .filter(Boolean);
    if (!items.length) { toast('Нет начислений (у всех total = 0).'); return; }
    const r = await salApi('POST', '/accruals/bulk', { items });
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    salClosePayrollModal();
    await salLoadAccrualsApi();
    await salLoadSettlements();
    if (salActiveTab === 'accruals') renderSalaryAccruals();
    if (salActiveTab === 'settlements') renderSalarySettlements();
    toast(`Начислено для ${r.data?.count || items.length} сотрудника(ов).`);
  }

  // ----- Sprint 2: Accruals storage helpers -----
  const SAL_LS_ACCRUALS = 'samaya_salary_accruals_v1';
  const SAL_ACC_TYPE_LABELS = {
    accrual: 'Начисление',
    bonus: 'Премия',
    penalty: 'Штраф',
    adjustment: 'Корректировка',
    payout: 'Выплата',
  };
  const SAL_ACC_SIGN = {
    accrual: +1, bonus: +1, adjustment: +1, // adjustment может быть и -, см. amount sign
    penalty: -1, payout: -1,
  };
  // Накопления берём из кэша, который наполняется через API.
  function salLoadAccruals() {
    // backend хранит amount как signed (penalty/payout уже с минусом).
    // UI ожидает {type, amount: positive, signed (после применения SAL_ACC_SIGN)}.
    return cachedSalAccruals.map((a) => {
      const signedAmount = Number(a.amount) || 0;
      const isNeg = signedAmount < 0;
      const type = a.source_kind === 'bonus' ? 'bonus'
        : a.source_kind === 'penalty' ? 'penalty'
        : a.source_kind === 'manual' && a.source && /выплата/i.test(a.source) ? 'payout'
        : a.source_kind === 'manual' ? (isNeg ? 'payout' : 'bonus')
        : 'accrual';
      return {
        id: a.id,
        master_id: a.master_id,
        type,
        amount: Math.abs(signedAmount),
        period_from: a.period_from ? String(a.period_from).slice(0, 10) : null,
        period_to: a.period_to ? String(a.period_to).slice(0, 10) : null,
        created_at: a.created_at,
        source: a.source || '',
        reason: a.note || '',
      };
    });
  }
  function salSaveAccruals(_arr) { /* no-op: persist через API */ }

  async function salLoadAccrualsApi() {
    if (!store.access) { cachedSalAccruals = []; return; }
    const r = await salApi('GET', '/accruals');
    cachedSalAccruals = r.ok ? (r.data?.items || []) : [];
  }

  async function salLoadSettlements() {
    if (!store.access) { cachedSalSettlements = []; return; }
    const r = await salApi('GET', '/settlements');
    cachedSalSettlements = r.ok ? (r.data?.items || []) : [];
  }

  // ----- Tab 2: Settlements -----
  function renderSalarySettlements() {
    const list = document.getElementById('salSettleList');
    const summary = document.getElementById('salSettleSummary');
    if (!list) return;
    const filter = document.getElementById('salSettleMaster')?.value || '';
    const accruals = salLoadAccruals();
    let masters = cachedMasters.filter((m) => m.is_active);
    if (filter) masters = masters.filter((m) => m.id === filter);

    // агрегируем сальдо по мастеру
    const byMaster = new Map();
    masters.forEach((m) => byMaster.set(m.id, { master: m, balance: 0, ops: [] }));
    accruals.forEach((a) => {
      const slot = byMaster.get(a.master_id);
      if (!slot) return;
      const sign = (a.type === 'penalty' || a.type === 'payout') ? -1 : +1;
      const signed = Math.abs(Number(a.amount) || 0) * sign;
      slot.balance += signed;
      slot.ops.push({ ...a, signed });
    });

    const arr = Array.from(byMaster.values());
    arr.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

    let totalToPay = 0;
    arr.forEach((s) => { if (s.balance > 0) totalToPay += s.balance; });
    if (summary) summary.innerHTML = `Сальдо к выплате: <b>${totalToPay > 0 ? totalToPay.toLocaleString('ru-RU') + ' ₽' : '0 ₽'}</b>`;

    if (arr.length === 0) {
      list.innerHTML = '<div class="empty">Нет активных сотрудников.<div class="empty-hint">Добавьте сотрудников в разделе «Сотрудники».</div></div>';
      return;
    }

    list.innerHTML = arr.map((slot) => {
      const m = slot.master;
      const initials = (m.display_name || '?').split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
      const balanceCls = slot.balance > 0 ? 'positive' : (slot.balance < 0 ? 'negative' : 'zero');
      const balanceStr = (slot.balance > 0 ? '+ ' : (slot.balance < 0 ? '− ' : '')) + Math.abs(slot.balance).toLocaleString('ru-RU') + ' ₽';

      const opsHtml = slot.ops.length === 0
        ? '<div class="sal-settle-empty">— нет операций —</div>'
        : slot.ops
            .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
            .slice(0, 8)
            .map((o) => {
              const date = (o.created_at || '').slice(0, 10);
              const cls = o.signed >= 0 ? 'positive' : 'negative';
              const amount = (o.signed >= 0 ? '+ ' : '− ') + Math.abs(o.signed).toLocaleString('ru-RU');
              return `
                <div class="sal-settle-row">
                  <div class="col-date">${escapeHtml(date)}</div>
                  <div class="col-doc">${escapeHtml(SAL_ACC_TYPE_LABELS[o.type] || o.type)}</div>
                  <div class="col-amount ${cls}">${amount}</div>
                  <div class="col-period">${escapeHtml(o.period_from && o.period_to ? `${o.period_from}…${o.period_to}` : '')}</div>
                  <div class="col-note">${escapeHtml(o.source || o.reason || '')}</div>
                </div>
              `;
            }).join('');

      return `
        <div class="sal-settle-card" data-master-id="${m.id}">
          <div class="sal-settle-head">
            <div class="user-avatar small" style="background:${stringToColor(m.id)}">${escapeHtml(initials || '?')}</div>
            <div class="sal-settle-head-info">
              <div class="sal-settle-name">${escapeHtml(m.display_name || '—')}</div>
              <div class="sal-settle-role">${escapeHtml(m.specialization || '')}</div>
            </div>
            <div class="sal-settle-balance ${balanceCls}">${balanceStr}</div>
            <button type="button" class="btn-success btn-sm sal-settle-payout" data-master-id="${m.id}" ${slot.balance <= 0 ? 'disabled title="Нет положительного сальдо"' : ''}>Выплата</button>
          </div>
          <div class="sal-settle-body">${opsHtml}</div>
          ${slot.ops.length > 0 ? `
            <div class="sal-settle-foot">
              <div class="sal-settle-foot-label">Операций: ${slot.ops.length}</div>
              <div class="sal-settle-foot-amount ${balanceCls}">Сальдо: ${balanceStr}</div>
            </div>` : ''}
        </div>
      `;
    }).join('');

    list.querySelectorAll('.sal-settle-payout').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const id = btn.dataset.masterId;
        const slot = arr.find((s) => s.master.id === id);
        if (slot) salOpenPayoutModal(slot.master, slot.balance);
      });
    });
  }

  // ----- Tab 3: Accruals (журнал начислений) -----
  function renderSalaryAccruals() {
    const list = document.getElementById('salAccrualsList');
    if (!list) return;
    const filterMaster = document.getElementById('salAccrualsMaster')?.value || '';
    const filterType = document.getElementById('salAccrualsType')?.value || '';
    const accruals = salLoadAccruals();
    let items = accruals.slice();
    if (filterMaster) items = items.filter((a) => a.master_id === filterMaster);
    if (filterType) items = items.filter((a) => a.type === filterType);
    items.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

    if (items.length === 0) {
      list.innerHTML = '<div class="empty">За выбранный период начислений нет.<div class="empty-hint">Создайте первое из «Расчёт зарплаты» → «Начислить» или вручную «+ Премия / Штраф».</div></div>';
      return;
    }

    const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name || '—']));
    list.innerHTML = items.map((a) => {
      const masterName = masterMap.get(a.master_id) || '—';
      const isNeg = a.type === 'penalty' || a.type === 'payout';
      const amount = (isNeg ? '− ' : '+ ') + Math.abs(Number(a.amount) || 0).toLocaleString('ru-RU') + ' ₽';
      const period = a.period_from && a.period_to
        ? `${a.period_from} — ${a.period_to}`
        : (a.period_from || '—');
      const date = (a.created_at || '').slice(0, 10);
      return `
        <div class="sal-row" data-acc-id="${a.id}">
          <div class="sg-col sg-col-master">${escapeHtml(masterName)}</div>
          <div class="sg-col"><span class="sal-acc-pill ${a.type}">${escapeHtml(SAL_ACC_TYPE_LABELS[a.type] || a.type)}</span></div>
          <div class="sg-col sg-col-num"><span class="sal-acc-amount ${isNeg ? 'negative' : 'positive'}">${amount}</span></div>
          <div class="sg-col sal-acc-period">${escapeHtml(period)}</div>
          <div class="sg-col sg-col-date sal-acc-date">${escapeHtml(date)}</div>
          <div class="sg-col sal-acc-source" title="${escapeHtml(a.source || a.reason || '')}">${escapeHtml(a.source || a.reason || '')}</div>
        </div>
      `;
    }).join('');
  }

  // ----- Modal: salary_payout -----
  function salOpenPayoutModal(master, suggestedAmount) {
    const today = todayLocalISO();
    document.getElementById('salPayoutMasterName').value = master.display_name || '—';
    document.getElementById('salPayoutMasterId').value = master.id;
    document.getElementById('salPayoutBalance').value = (suggestedAmount > 0 ? '+ ' : '') + (suggestedAmount || 0).toLocaleString('ru-RU') + ' ₽';
    document.getElementById('salPayoutAmount').value = Math.max(0, suggestedAmount || 0);
    document.getElementById('salPayoutAmount').setAttribute('max', String(Math.max(0, suggestedAmount || 0)));
    document.getElementById('salPayoutDate').value = today;
    document.getElementById('salPayoutNotes').value = '';
    // Populate account select from cached finance accounts (real UUIDs).
    const accSel = document.getElementById('salPayoutAccount');
    if (accSel) {
      accSel.innerHTML = cachedSalFinAccounts.length
        ? cachedSalFinAccounts.map((a) => `<option value="${a.id}">${escapeHtml(a.name)} · ${formatPrice(a.current_balance)}</option>`).join('')
        : '<option value="">— нет счетов —</option>';
    }
    const err = document.getElementById('salPayoutError'); if (err) err.hidden = true;
    document.getElementById('salPayoutModalBackdrop').hidden = false;
  }
  function salClosePayoutModal() {
    document.getElementById('salPayoutModalBackdrop').hidden = true;
    document.getElementById('salPayoutForm')?.reset();
  }
  async function salSubmitPayout(e) {
    e.preventDefault();
    const f = e.target;
    const fd = new FormData(f);
    const master_id = document.getElementById('salPayoutMasterId').value;
    const amount = Number(fd.get('amount')) || 0;
    const account_id = String(fd.get('account_id') || '');
    const date = String(fd.get('date') || todayLocalISO());
    const notes = String(fd.get('notes') || '');
    const err = document.getElementById('salPayoutError');
    if (!master_id || amount <= 0) {
      err.textContent = 'Сумма должна быть больше 0'; err.hidden = false; return;
    }
    if (!account_id) {
      err.textContent = 'Выберите счёт списания'; err.hidden = false; return;
    }
    // Saga в backend: создаст pending payout → POST /api/finance/operations/expense → posted.
    // На стороне finance.operations появится строка expense; settlements автоматически обновится.
    const r = await salApi('POST', '/payouts', {
      master_id, amount, account_id,
      paid_on: date,
      note: notes || undefined,
    });
    if (!r.ok) {
      err.textContent = 'Ошибка: ' + (r.data?.error || r.status);
      err.hidden = false;
      return;
    }
    salClosePayoutModal();
    await Promise.all([salLoadAccrualsApi(), salLoadSettlements()]);
    if (salActiveTab === 'settlements') renderSalarySettlements();
    if (salActiveTab === 'accruals') renderSalaryAccruals();
  }

  // ----- Modal: accrual_create -----
  function salOpenAccrualModal() {
    salPopulateMasterSelects(); // обновит и salAccrualMaster
    const sel = document.getElementById('salAccrualMaster');
    if (sel) {
      // у этого селекта свой плейсхолдер
      sel.innerHTML = '<option value="">— выберите —</option>' +
        cachedMasters.filter((m) => m.is_active).map((m) =>
          `<option value="${m.id}">${escapeHtml(m.display_name || '—')}</option>`).join('');
    }
    document.getElementById('salAccrualDate').value = todayLocalISO();
    document.getElementById('salAccrualAmount').value = '';
    document.getElementById('salAccrualReason').value = '';
    salUpdateAccrualSignHint();
    const err = document.getElementById('salAccrualError'); if (err) err.hidden = true;
    document.getElementById('salAccrualModalBackdrop').hidden = false;
  }
  function salCloseAccrualModal() {
    document.getElementById('salAccrualModalBackdrop').hidden = true;
    document.getElementById('salAccrualForm')?.reset();
  }
  function salUpdateAccrualSignHint() {
    const t = document.querySelector('input[name="acc_type"]:checked')?.value || 'bonus';
    const hint = document.getElementById('salAccrualSignHint');
    if (!hint) return;
    if (t === 'bonus') { hint.textContent = '+ к сальдо сотрудника (премия)'; hint.className = 'sal-acc-sign-hint positive'; }
    else if (t === 'penalty') { hint.textContent = '− из сальдо сотрудника (штраф)'; hint.className = 'sal-acc-sign-hint negative'; }
    else { hint.textContent = '± корректировка (введите положительное число)'; hint.className = 'sal-acc-sign-hint'; }
  }
  async function salSubmitAccrual(e) {
    e.preventDefault();
    const f = e.target;
    const fd = new FormData(f);
    const master_id = String(fd.get('master_id') || '');
    const type = String(fd.get('acc_type') || 'bonus');
    const amount = Number(fd.get('amount')) || 0;
    const reason = String(fd.get('reason') || '');
    const err = document.getElementById('salAccrualError');
    if (!master_id) { err.textContent = 'Выберите сотрудника'; err.hidden = false; return; }
    if (amount <= 0) { err.textContent = 'Сумма должна быть больше 0'; err.hidden = false; return; }
    if (!reason) { err.textContent = 'Укажите причину'; err.hidden = false; return; }
    // backend хранит signed amount: penalty → отрицательный
    const signedAmount = type === 'penalty' ? -amount : amount;
    const r = await salApi('POST', '/accruals', {
      master_id,
      amount: signedAmount,
      source_kind: type === 'penalty' ? 'penalty' : type === 'bonus' ? 'bonus' : 'manual',
      source: reason,
      note: reason,
    });
    if (!r.ok) {
      err.textContent = 'Ошибка: ' + (r.data?.error || r.status);
      err.hidden = false;
      return;
    }
    salCloseAccrualModal();
    await Promise.all([salLoadAccrualsApi(), salLoadSettlements()]);
    if (salActiveTab === 'accruals') renderSalaryAccruals();
    if (salActiveTab === 'settlements') renderSalarySettlements();
  }

  // Доработка switchTab — теперь рендерит и эти табы
  const _origSalSwitchTab = salSwitchTab;
  salSwitchTab = function(tab) {
    _origSalSwitchTab(tab);
    if (tab === 'settlements') renderSalarySettlements();
    if (tab === 'accruals') renderSalaryAccruals();
    if (tab === 'commissions') { renderSalaryCommissions(); renderStaffGroups(); }
  };
  // и activate тоже — обёртка дожидается загрузку данных и потом дорисовывает settlements/accruals
  const _origActivateSalary = activateSalaryView;
  activateSalaryView = async function() {
    await _origActivateSalary();
    if (salActiveTab === 'settlements') renderSalarySettlements();
    if (salActiveTab === 'accruals') renderSalaryAccruals();
  };

  // ----- Wiring -----
  document.querySelectorAll('#salarySubnav .subnav-item').forEach((b) => {
    b.addEventListener('click', () => salSwitchTab(b.dataset.salTab));
  });
  document.querySelectorAll('#salPayrollPeriod .period-pill').forEach((b) => {
    b.addEventListener('click', async () => {
      salPeriod = b.dataset.period;
      localStorage.setItem(SAL_LS_PERIOD, salPeriod);
      document.querySelectorAll('#salPayrollPeriod .period-pill').forEach((x) => {
        x.classList.toggle('active', x.dataset.period === salPeriod);
      });
      salSyncCustomRangeUI();
      await salLoadCalc(salRange(salPeriod));
      renderSalaryPayroll();
    });
  });
  // Применение произвольного периода: границы проверяем здесь, а не alert'ом —
  // пользователь работает во встроенном браузере, где диалоги заблокированы.
  document.getElementById('salPayrollRangeApply')?.addEventListener('click', async () => {
    const from = document.getElementById('salPayrollRangeFrom')?.value || '';
    const to = document.getElementById('salPayrollRangeTo')?.value || '';
    if (!from || !to) { toast('Укажите обе даты периода'); return; }
    if (from > to) { toast('Дата «с» позже даты «по»'); return; }
    salCustomRange = { from, to };
    localStorage.setItem(SAL_LS_CUSTOM, JSON.stringify(salCustomRange));
    await salLoadCalc(salRange('custom'));
    renderSalaryPayroll();
  });
  // правильно отметить сохранённый период при загрузке
  document.querySelectorAll('#salPayrollPeriod .period-pill').forEach((x) => {
    x.classList.toggle('active', x.dataset.period === salPeriod);
  });
  salSyncCustomRangeUI();

  document.getElementById('salPayrollMaster')?.addEventListener('change', renderSalaryPayroll);
  document.getElementById('salSchemesMaster')?.addEventListener('change', renderSalarySchemes);

  document.getElementById('salPayrollRun')?.addEventListener('click', salOpenPayrollModal);
  document.getElementById('salPayrollRunSticky')?.addEventListener('click', salOpenPayrollModal);
  document.getElementById('salSchemesAdd')?.addEventListener('click', salOpenSchemeModal);

  // scheme modal
  document.getElementById('salSchemeModalClose')?.addEventListener('click', salCloseSchemeModal);
  document.getElementById('salSchemeCancel')?.addEventListener('click', salCloseSchemeModal);
  document.getElementById('salSchemeModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'salSchemeModalBackdrop') salCloseSchemeModal();
  });
  document.querySelectorAll('input[name="scheme_type"]').forEach((r) => {
    r.addEventListener('change', salUpdateSchemeFields);
  });
  document.getElementById('salSchemeForm')?.addEventListener('submit', salSubmitScheme);

  // ── Пер-услуга вознаграждение мастера («Детальные настройки» DIKIDI) ──
  // msrRates: Map<service_id, {percent, fixed_amount}> для выбранного мастера.
  // Ставки не пишутся на сервер сразу: детальная модалка только копит правки,
  // а записывает их сохранение схемы. Иначе «Отмена» в схеме оставляла бы уже
  // изменённые ставки — сущность формально отдельная, но пользователь видит
  // одно окно настройки и ждёт, что отмена отменяет всё.
  let msrRates = new Map();
  let msrMasterId = null;   // для какого мастера набраны ставки
  let msrTouched = false;   // пользователь нажал «Применить» или «Сбросить все»

  function msrResetStaged() {
    msrRates = new Map();
    msrMasterId = null;
    msrTouched = false;
  }

  async function openMsrModal() {
    const masterId = document.getElementById('salSchemeMaster')?.value;
    const err = document.getElementById('salSchemeError');
    if (!masterId) {
      if (err) { err.textContent = 'Сначала выберите сотрудника'; err.hidden = false; }
      return;
    }
    if (!cachedServices.length) await loadServices();
    // Уже набранные правки этого же мастера не затираем сервером — иначе
    // повторное открытие окна теряло бы всё, что человек только что ввёл.
    if (!(msrTouched && msrMasterId === masterId)) {
      msrRates = new Map();
      const r = await salApi('GET', `/schemes/service-rates/${masterId}`);
      if (r.ok) {
        for (const it of (r.data?.items || [])) {
          msrRates.set(it.service_id, { percent: it.percent, fixed_amount: it.fixed_amount });
        }
      }
      msrMasterId = masterId;
    }
    renderMsrList('');
    document.getElementById('msrBackdrop').hidden = false;
    document.getElementById('msrModal').hidden = false;
    document.getElementById('msrSearch').value = '';
    setTimeout(() => document.getElementById('msrSearch')?.focus(), 50);
  }

  function renderMsrList(query) {
    const host = document.getElementById('msrList');
    if (!host) return;
    const q = (query || '').trim().toLowerCase();
    const items = cachedServices.filter((sv) => sv.is_active && (!q || sv.name.toLowerCase().includes(q)));
    host.innerHTML = items.map((sv) => {
      const r = msrRates.get(sv.id) || {};
      return `
        <div class="msr-row">
          <span class="msr-name">${escapeHtml(sv.name)}
            <span class="muted">${sv.duration_minutes} м · ${formatPrice(sv.price)}</span></span>
          <input type="number" class="msr-pct" data-service-id="${sv.id}" min="0" max="100" step="0.1"
                 value="${r.percent ?? ''}" placeholder="—" aria-label="Процент" />
          <input type="number" class="msr-fix" data-service-id="${sv.id}" min="0" step="1"
                 value="${r.fixed_amount ?? ''}" placeholder="—" aria-label="Ставка, ₽" />
        </div>`;
    }).join('') || '<div class="empty">Услуги не найдены</div>';
  }

  document.getElementById('salSchemeDetailBtn')?.addEventListener('click', () => void openMsrModal());
  document.getElementById('msrSearch')?.addEventListener('input', (e) => {
    // Перед фильтрацией фиксируем введённое: иначе значения из скрытых строк потеряются.
    collectMsrInputs();
    renderMsrList(e.target.value);
  });

  function collectMsrInputs() {
    document.querySelectorAll('#msrList .msr-row').forEach((row) => {
      const pct = row.querySelector('.msr-pct');
      const fix = row.querySelector('.msr-fix');
      const id = pct.dataset.serviceId;
      const p = pct.value === '' ? null : Number(pct.value);
      const f = fix.value === '' ? null : Number(fix.value);
      if (p === null && f === null) msrRates.delete(id);
      else msrRates.set(id, { percent: p, fixed_amount: f });
    });
  }

  function closeMsrModal() {
    document.getElementById('msrBackdrop').hidden = true;
    document.getElementById('msrModal').hidden = true;
  }
  document.getElementById('msrClose')?.addEventListener('click', closeMsrModal);
  document.getElementById('msrBackdrop')?.addEventListener('click', closeMsrModal);

  document.getElementById('msrReset')?.addEventListener('click', () => {
    if (!confirm('Сбросить все персональные ставки этого мастера?')) return;
    msrRates = new Map();
    msrMasterId = document.getElementById('salSchemeMaster')?.value || msrMasterId;
    msrTouched = true;
    renderMsrList(document.getElementById('msrSearch')?.value || '');
  });

  // «Применить» — только запоминает набранное. На сервер уйдёт при сохранении схемы.
  document.getElementById('msrSave')?.addEventListener('click', () => {
    collectMsrInputs();
    const masterId = document.getElementById('salSchemeMaster')?.value;
    if (!masterId) return;
    msrMasterId = masterId;
    msrTouched = true;
    toast(msrRates.size
      ? `Ставок по услугам: ${msrRates.size} — запишутся при сохранении схемы`
      : 'Персональные ставки очищены — применится при сохранении схемы');
    closeMsrModal();
  });

  // payroll modal
  document.getElementById('salPayrollModalClose')?.addEventListener('click', salClosePayrollModal);
  document.getElementById('salPayrollCancel')?.addEventListener('click', salClosePayrollModal);
  document.getElementById('salPayrollModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'salPayrollModalBackdrop') salClosePayrollModal();
  });
  document.getElementById('salPayrollFrom')?.addEventListener('change', salRebuildPayrollPreview);
  document.getElementById('salPayrollTo')?.addEventListener('change', salRebuildPayrollPreview);
  document.getElementById('salPayrollForm')?.addEventListener('submit', salSubmitPayroll);

  // ----- Sprint 2 wiring -----
  document.getElementById('salSettleMaster')?.addEventListener('change', renderSalarySettlements);
  document.getElementById('salAccrualsMaster')?.addEventListener('change', renderSalaryAccruals);
  document.getElementById('salAccrualsType')?.addEventListener('change', renderSalaryAccruals);
  document.getElementById('salAccrualAdd')?.addEventListener('click', salOpenAccrualModal);

  // payout modal
  document.getElementById('salPayoutModalClose')?.addEventListener('click', salClosePayoutModal);
  document.getElementById('salPayoutCancel')?.addEventListener('click', salClosePayoutModal);
  document.getElementById('salPayoutModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'salPayoutModalBackdrop') salClosePayoutModal();
  });
  document.getElementById('salPayoutForm')?.addEventListener('submit', salSubmitPayout);

  // accrual modal
  document.getElementById('salAccrualModalClose')?.addEventListener('click', salCloseAccrualModal);
  document.getElementById('salAccrualCancel')?.addEventListener('click', salCloseAccrualModal);
  document.getElementById('salAccrualModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'salAccrualModalBackdrop') salCloseAccrualModal();
  });
  document.querySelectorAll('input[name="acc_type"]').forEach((r) => {
    r.addEventListener('change', salUpdateAccrualSignHint);
  });
  document.getElementById('salAccrualForm')?.addEventListener('submit', salSubmitAccrual);

  // Esc closes any salary modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('salSchemeModalBackdrop')?.hidden) salCloseSchemeModal();
    if (!document.getElementById('salPayrollModalBackdrop')?.hidden) salClosePayrollModal();
    if (!document.getElementById('salPayoutModalBackdrop')?.hidden) salClosePayoutModal();
    if (!document.getElementById('salAccrualModalBackdrop')?.hidden) salCloseAccrualModal();
    if (!document.getElementById('salCommModalBackdrop')?.hidden) salCommCloseModal();
  });

  // Зарплатный период = скользящий диапазон + число дней (база дневных ставок).
  // 'month' у rollingRange — с 1-го числа текущего месяца по сегодня;
  // 'custom' — руками выставленные границы (salCustomRange).
  function salRange(period) {
    const r = period === 'custom'
      ? { from: salCustomRange.from, to: salCustomRange.to }
      : rollingRange(period);
    return { ...r, days: daysInRange(r.from, r.to) };
  }

  // Показ/скрытие inline-формы произвольного периода и синхронизация её полей.
  function salSyncCustomRangeUI() {
    const box = document.getElementById('salPayrollRange');
    if (!box) return;
    box.hidden = salPeriod !== 'custom';
    const f = document.getElementById('salPayrollRangeFrom');
    const t = document.getElementById('salPayrollRangeTo');
    if (f) f.value = salCustomRange.from;
    if (t) t.value = salCustomRange.to;
  }

  // ===== Commission rules (менеджерские комиссии по услугам) =====
  let cachedCommissions = [];

  async function salLoadCommissions() {
    const r = await salApi('GET', '/commissions');
    cachedCommissions = r.ok ? (r.data?.items || []) : [];
  }

  const COMM_TYPE_LABELS = {
    percent: '% всем менеджерам',
    fixed: 'Фикс. оформившему',
  };

  function renderSalaryCommissions() {
    // --- Секция: участники % пула ---
    const poolSection = document.getElementById('salCommPoolSection');
    if (poolSection) {
      const nonServiceStaff = cachedMasters.filter((m) => m.is_active && m.provides_services === false);
      if (nonServiceStaff.length === 0) {
        poolSection.innerHTML = '<div class="empty">Нет сотрудников с is_service=false.</div>';
      } else {
        poolSection.innerHTML = nonServiceStaff.map((m) => {
          const inPool = !!m.in_commission_pool;
          const pos = m.position || m.specialization || '—';
          return `
            <div class="sal-row" style="align-items:center;">
              <div class="sg-col sg-col-master">
                <div class="sal-master-cell">
                  <div class="user-avatar small" style="background:${stringToColor(m.id)}">${escapeHtml((m.display_name||'?').split(' ').map(p=>p[0]).filter(Boolean).slice(0,2).join('').toUpperCase())}</div>
                  <div class="sal-master-info">
                    <div class="sal-master-name">${escapeHtml(m.display_name)}</div>
                    <div class="sal-master-role">${escapeHtml(pos)}</div>
                  </div>
                </div>
              </div>
              <div class="sg-col">
                <label class="toggle-switch" title="${inPool ? 'Убрать из пула' : 'Добавить в пул'}">
                  <input type="checkbox" class="pool-toggle" data-master-id="${m.id}" ${inPool ? 'checked' : ''} />
                  <span class="toggle-track"></span>
                </label>
              </div>
              <div class="sg-col" style="color:var(--text-muted);font-size:12px;">
                ${inPool ? '<span class="badge badge-green">в пуле</span>' : '<span class="badge badge-gray">не в пуле</span>'}
              </div>
            </div>`;
        }).join('');
        poolSection.querySelectorAll('.pool-toggle').forEach((cb) => {
          cb.addEventListener('change', async () => {
            const masterId = cb.dataset.masterId;
            const r = await apiCall('PATCH', `/api/salons/masters/${masterId}`, { in_commission_pool: cb.checked });
            if (r.ok) {
              const m = cachedMasters.find((x) => x.id === masterId);
              if (m) m.in_commission_pool = cb.checked;
              renderSalaryCommissions();
            } else {
              cb.checked = !cb.checked;
              toast('Ошибка: ' + (r.data?.error || r.status));
            }
          });
        });
      }
    }

    // --- Секция: правила комиссий ---
    const list = document.getElementById('salCommList');
    if (!list) return;
    if (cachedCommissions.length === 0) {
      list.innerHTML = '<div class="empty">Правил комиссий пока нет. Кнопка «+ Добавить правило» — справа сверху.</div>';
      return;
    }
    list.innerHTML = cachedCommissions.map((c) => `
      <div class="sal-row" data-comm-id="${c.id}">
        <div class="sg-col sg-col-master">${escapeHtml(
          c.service_name || (c.category_name ? `Группа: ${c.category_name}` : '— все услуги —'),
        )}</div>
        <div class="sg-col">${escapeHtml(COMM_TYPE_LABELS[c.commission_type] || c.commission_type)}${
          c.staff_group_name ? ` → ${escapeHtml(c.staff_group_name)}` : ''
        }</div>
        <div class="sg-col sg-col-num">${c.commission_type === 'percent' ? c.amount + '%' : fmtMoney(c.amount) + ' ₽'}</div>
        <div class="sg-col sg-col-date">${escapeHtml((c.effective_from || '').slice(0, 10))}</div>
        <div class="sg-col sg-col-action">
          <button type="button" class="sal-row-action danger" data-comm-del="${c.id}" title="Удалить">×</button>
        </div>
      </div>
    `).join('');
    list.querySelectorAll('[data-comm-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Удалить правило комиссии?')) return;
        const r = await salApi('DELETE', `/commissions/${btn.dataset.commDel}`);
        if (r.ok) { await salLoadCommissions(); renderSalaryCommissions(); }
        else toast('Ошибка: ' + (r.data?.error || r.status));
      });
    });
  }

  // ===== Группы сотрудников (зарплата) =====
  let cachedStaffGroups = [];

  async function salLoadStaffGroups() {
    const r = await salApi('GET', '/staff-groups');
    cachedStaffGroups = r.ok ? (r.data?.items || []) : [];
  }

  function renderStaffGroups() {
    const host = document.getElementById('salGroupsList');
    if (!host) return;
    if (!cachedStaffGroups.length) {
      host.innerHTML = '<div class="empty">Групп пока нет. Кнопка «+ Создать группу» — справа сверху.</div>';
      return;
    }
    host.innerHTML = cachedStaffGroups.map((g) => {
      const names = (g.members || []).map((m) => m.display_name).filter(Boolean);
      return `
        <div class="sal-row" data-group-id="${g.id}">
          <div class="sg-col sg-col-master"><b>${escapeHtml(g.name)}</b></div>
          <div class="sg-col">${names.length ? escapeHtml(names.join(', ')) : '<span class="muted">нет участников</span>'}</div>
          <div class="sg-col sg-col-num">${names.length}</div>
          <div class="sg-col sg-col-action">
            <button type="button" class="sal-row-action" data-group-rates="${g.id}" title="Проценты по услугам">%</button>
            <button type="button" class="sal-row-action" data-group-edit="${g.id}" title="Изменить">✎</button>
          </div>
        </div>`;
    }).join('');
    host.querySelectorAll('[data-group-edit]').forEach((btn) => {
      btn.addEventListener('click', () => salGroupOpenModal(btn.dataset.groupEdit));
    });
    host.querySelectorAll('[data-group-rates]').forEach((btn) => {
      btn.addEventListener('click', () => void openGrpRates(btn.dataset.groupRates));
    });
  }

  function salGroupOpenModal(groupId) {
    const back = document.getElementById('salGroupModalBackdrop');
    if (!back) return;
    const group = cachedStaffGroups.find((g) => g.id === groupId) || null;
    document.getElementById('salGroupForm')?.reset();
    document.getElementById('salGroupError').hidden = true;
    document.getElementById('salGroupId').value = group?.id || '';
    document.getElementById('salGroupName').value = group?.name || '';
    document.getElementById('salGroupModalTitle').textContent = group ? 'Изменить группу' : 'Новая группа';
    document.getElementById('salGroupDelete').hidden = !group;

    // Участники: активные сотрудники с галочками.
    const memberIds = new Set((group?.members || []).map((m) => m.master_id));
    const host = document.getElementById('salGroupMembers');
    if (host) {
      host.innerHTML = cachedMasters.filter((m) => m.is_active).map((m) => `
        <label class="service-pick">
          <input type="checkbox" value="${m.id}" ${memberIds.has(m.id) ? 'checked' : ''} />
          <span>${escapeHtml(m.display_name)}${m.position ? ' · ' + escapeHtml(m.position) : ''}</span>
        </label>
      `).join('');
    }
    back.hidden = false;
  }

  const salGroupCloseModal = () => {
    const back = document.getElementById('salGroupModalBackdrop');
    if (back) back.hidden = true;
  };

  document.getElementById('salGroupAddBtn')?.addEventListener('click', () => salGroupOpenModal(null));
  document.getElementById('salGroupModalClose')?.addEventListener('click', salGroupCloseModal);
  document.getElementById('salGroupModalCancel')?.addEventListener('click', salGroupCloseModal);

  document.getElementById('salGroupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('salGroupError');
    errEl.hidden = true;
    const id = document.getElementById('salGroupId').value;
    const name = document.getElementById('salGroupName').value.trim();
    const member_ids = Array.from(
      document.querySelectorAll('#salGroupMembers input:checked'),
    ).map((cb) => cb.value);
    if (!name) { errEl.textContent = 'Укажите название'; errEl.hidden = false; return; }

    const r = id
      ? await salApi('PUT', `/staff-groups/${id}`, { name, member_ids })
      : await salApi('POST', '/staff-groups', { name, member_ids });
    if (!r.ok) {
      errEl.textContent = r.data?.error || 'Ошибка сохранения';
      errEl.hidden = false;
      return;
    }
    salGroupCloseModal();
    await salLoadStaffGroups();
    renderStaffGroups();
  });

  document.getElementById('salGroupDelete')?.addEventListener('click', async () => {
    const id = document.getElementById('salGroupId').value;
    if (!id) return;
    // Правила, начисляющие на эту группу, удалятся вместе с ней — предупреждаем.
    if (!confirm('Удалить группу? Правила начисления на неё тоже будут удалены.')) return;
    const r = await salApi('DELETE', `/staff-groups/${id}`);
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    salGroupCloseModal();
    await Promise.all([salLoadStaffGroups(), salLoadCommissions()]);
    renderStaffGroups();
    renderSalaryCommissions();
  });

  // ── Проценты группы по услугам: «2% с одних аппаратных, 3% с других» ──
  let grpRatesMap = new Map();
  let grpRatesGroupId = null;

  async function openGrpRates(groupId) {
    grpRatesGroupId = groupId;
    if (!cachedServices.length) await loadServices();
    grpRatesMap = new Map();
    const r = await salApi('GET', `/commissions/group/${groupId}`);
    if (r.ok) for (const it of (r.data?.items || [])) grpRatesMap.set(it.service_id, Number(it.percent));
    const g = cachedStaffGroups.find((x) => x.id === groupId);
    const title = document.getElementById('grpRatesTitle');
    if (title) title.textContent = `Проценты группы «${g ? g.name : ''}» по услугам`;
    renderGrpRates('');
    document.getElementById('grpRatesSearch').value = '';
    document.getElementById('grpRatesBackdrop').hidden = false;
    document.getElementById('grpRatesModal').hidden = false;
    setTimeout(() => document.getElementById('grpRatesSearch')?.focus(), 50);
  }

  function renderGrpRates(query) {
    const host = document.getElementById('grpRatesList');
    if (!host) return;
    const q = (query || '').trim().toLowerCase();
    const items = cachedServices.filter((sv) => sv.is_active && (!q || sv.name.toLowerCase().includes(q)));
    host.innerHTML = items.map((sv) => `
      <div class="msr-row msr-row--2">
        <span class="msr-name">${escapeHtml(sv.name)}
          <span class="muted">${sv.duration_minutes} м · ${formatPrice(sv.price)}</span></span>
        <input type="number" class="grp-pct" data-service-id="${sv.id}" min="0" max="100" step="0.1"
               value="${grpRatesMap.has(sv.id) ? grpRatesMap.get(sv.id) : ''}" placeholder="—" aria-label="Процент" />
      </div>`).join('') || '<div class="empty">Услуги не найдены</div>';
  }

  function collectGrpRates() {
    document.querySelectorAll('#grpRatesList .grp-pct').forEach((inp) => {
      const id = inp.dataset.serviceId;
      if (inp.value === '' || Number(inp.value) <= 0) grpRatesMap.delete(id);
      else grpRatesMap.set(id, Number(inp.value));
    });
  }

  document.getElementById('grpRatesSearch')?.addEventListener('input', (e) => {
    collectGrpRates();
    renderGrpRates(e.target.value);
  });
  const closeGrpRates = () => {
    document.getElementById('grpRatesBackdrop').hidden = true;
    document.getElementById('grpRatesModal').hidden = true;
  };
  document.getElementById('grpRatesClose')?.addEventListener('click', closeGrpRates);
  document.getElementById('grpRatesBackdrop')?.addEventListener('click', closeGrpRates);
  document.getElementById('grpRatesReset')?.addEventListener('click', () => {
    if (!confirm('Убрать все проценты группы по услугам?')) return;
    grpRatesMap = new Map();
    renderGrpRates(document.getElementById('grpRatesSearch')?.value || '');
  });
  document.getElementById('grpRatesSave')?.addEventListener('click', async () => {
    collectGrpRates();
    if (!grpRatesGroupId) return;
    const items = [...grpRatesMap.entries()].map(([service_id, percent]) => ({ service_id, percent }));
    const btn = document.getElementById('grpRatesSave');
    btn.disabled = true;
    const r = await salApi('PUT', `/commissions/group/${grpRatesGroupId}`, { items });
    btn.disabled = false;
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    toast(`Сохранено правил: ${r.data?.saved ?? items.length}`);
    closeGrpRates();
    await salLoadCommissions();
    renderSalaryCommissions();
  });

  function salCommOpenModal() {
    const back = document.getElementById('salCommModalBackdrop');
    if (!back) return;
    document.getElementById('salCommForm')?.reset();
    document.getElementById('salCommError').hidden = true;
    // Заполняем услуги
    const sel = document.getElementById('salCommService');
    if (sel) {
      sel.innerHTML = '<option value="">— все услуги —</option>' +
        cachedServices.filter((s) => s.is_active).map((s) =>
          `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    }
    // Группы услуг (категории) и группы сотрудников
    const catSel = document.getElementById('salCommCategory');
    if (catSel) {
      catSel.innerHTML = '<option value="">— не выбрана —</option>' +
        cachedServiceCategories.map((c) =>
          `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
    const grpSel = document.getElementById('salCommGroup');
    if (grpSel) {
      grpSel.innerHTML = '<option value="">— всем в общем пуле —</option>' +
        cachedStaffGroups.map((g) =>
          `<option value="${g.id}">${escapeHtml(g.name)} (${(g.members || []).length})</option>`).join('');
    }
    // Дефолтная дата — сегодня
    const fromField = document.getElementById('salCommFrom');
    if (fromField && !fromField.value) fromField.value = todayLocalISO();
    // Обновляем label Amount при смене типа
    const typeEl = document.getElementById('salCommType');
    const amtLabel = document.getElementById('salCommAmountLabel');
    const updateLabel = () => {
      if (amtLabel) amtLabel.textContent = (typeEl?.value === 'percent') ? 'Размер (%)' : 'Сумма (₽)';
    };
    typeEl?.removeEventListener('change', updateLabel);
    typeEl?.addEventListener('change', updateLabel);
    updateLabel();
    back.hidden = false;
  }

  function salCommCloseModal() {
    const back = document.getElementById('salCommModalBackdrop');
    if (back) back.hidden = true;
  }

  document.getElementById('salCommAddBtn')?.addEventListener('click', salCommOpenModal);
  document.getElementById('salCommModalClose')?.addEventListener('click', salCommCloseModal);
  document.getElementById('salCommModalCancel')?.addEventListener('click', salCommCloseModal);
  document.getElementById('salCommModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'salCommModalBackdrop') salCommCloseModal();
  });
  document.getElementById('salCommForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('salCommError');
    errEl.hidden = true;
    const fd = new FormData(document.getElementById('salCommForm'));
    const payload = {
      service_id: fd.get('service_id') || null,
      category_id: fd.get('category_id') || null,
      staff_group_id: fd.get('staff_group_id') || null,
      commission_type: fd.get('commission_type'),
      amount: parseFloat(fd.get('amount')),
      effective_from: fd.get('effective_from') || undefined,
      notes: fd.get('notes') || null,
    };
    const r = await salApi('POST', '/commissions', payload);
    if (!r.ok) {
      errEl.textContent = r.data?.error || 'Ошибка сохранения';
      errEl.hidden = false;
      return;
    }
    salCommCloseModal();
    await salLoadCommissions();
    renderSalaryCommissions();
  });

  // ===== Settings (Sprint C — backed by salon-service /company + /schedule-templates) =====
  let settingsTab = 'company';
  let cachedCompanyProfile = null;
  let cachedScheduleTemplates = [];

  async function setApi(method, path, body) {
    return apiCall(method, '/api/salons' + path, body);
  }

  async function loadCompanyProfile() {
    const r = await setApi('GET', '/company');
    cachedCompanyProfile = r.ok ? r.data : null;
  }

  async function loadScheduleTemplates() {
    const r = await setApi('GET', '/schedule-templates');
    cachedScheduleTemplates = r.ok ? (r.data?.items || []) : [];
  }

  function setSwitchTab(tab) {
    settingsTab = tab;
    ['company', 'services', 'masters', 'templates', 'notifications', 'integrations', 'access'].forEach((t) => {
      const panel = document.getElementById('setTab' + t.charAt(0).toUpperCase() + t.slice(1));
      if (panel) panel.hidden = (t !== tab);
    });
    document.querySelectorAll('#settingsSubnav .subnav-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.setTab === tab);
    });
    if (tab === 'company') renderCompanyForm();
    if (tab === 'templates') renderScheduleTemplates();
    if (tab === 'notifications') renderNotificationsForm();
    // Карточка WhatsApp живёт во вкладке «Уведомления», и её статус надо
    // запрашивать при каждом открытии: QR живёт минуты, а не вечно.
    // Раньше это висело на отдельном слушателе с селектором [data-tab],
    // которого в разметке нет (там data-set-tab) — обработчик не
    // навешивался никогда, и QR не появлялся без ручного «Обновить».
    if (tab === 'notifications' || tab === 'integrations') void loadWaStatus();
    if (tab === 'integrations') void loadIntegrations();
    if (tab === 'access') void loadAccessUsers();
    if (tab === 'services') void loadSvcGroups();
  }

  // ===== Настройки → Интеграции: токен Instagram =====
  //
  // Значение токена сюда никогда не приходит: сервер отдаёт только маску,
  // имя подключённого аккаунта и срок годности. Поэтому состояние кнопок
  // строится по признаку connected, а поле ввода всегда пустое — его
  // заполняют только когда меняют токен.

  function igIntEls() {
    return {
      status: document.getElementById('igIntStatus'),
      info: document.getElementById('igIntInfo'),
      input: document.getElementById('igIntToken'),
      save: document.getElementById('igIntSave'),
      del: document.getElementById('igIntDelete'),
      msg: document.getElementById('igIntMsg'),
      confirm: document.getElementById('igIntConfirm'),
    };
  }

  function igIntSetMsg(text, kind) {
    const { msg } = igIntEls();
    if (!msg) return;
    msg.textContent = text || '';
    msg.style.color = kind === 'error' ? '#b91c1c' : (kind === 'ok' ? '#16a34a' : '');
  }

  function renderIntegration(st) {
    const { status, info, del } = igIntEls();
    if (!status || !info) return;

    if (!st || !st.connected) {
      status.textContent = 'не подключено';
      status.className = 'pill pill-mute';
      info.hidden = true;
      if (del) del.hidden = true;
      return;
    }

    // Истёкший токен — отдельное состояние: «подключено» с мёртвым токеном
    // выглядит рабочим, а бот при этом молчит.
    status.textContent = st.expired ? 'токен истёк' : 'подключено';
    status.className = st.expired ? 'pill pill-warn' : 'pill pill-ok';

    const m = st.meta || {};
    const parts = [];
    if (m.username) parts.push(`Аккаунт: @${m.username}`);
    if (m.page_name) parts.push(`Страница Facebook: ${m.page_name}`);
    if (m.transport) {
      parts.push(m.transport === 'facebook_page'
        ? 'Подключение: через страницу Facebook'
        : 'Подключение: Instagram Login');
    }
    // Если ввели токен пользователя, сохранён не он, а токен страницы.
    // Без этой строки маска не совпадёт с тем, что вставляли, и выглядит
    // как будто сохранилось что-то не то.
    if (m.exchanged_from === 'user_token') {
      parts.push('Введён токен пользователя — сохранён токен страницы (им и отправляются сообщения)');
    }
    if (st.token_mask) parts.push(`Токен: ${st.token_mask}`);
    if (st.expires_at) {
      const d = new Date(st.expires_at);
      const days = Math.round((d - new Date()) / 86400000);
      parts.push(st.expired
        ? `Истёк ${d.toLocaleDateString('ru-RU')}`
        : `Действует до ${d.toLocaleDateString('ru-RU')} (${days} дн.)`);
    } else {
      parts.push('Срок: бессрочный');
    }
    info.innerHTML = parts.map(p => `<div>${escapeHtml(p)}</div>`).join('');
    info.hidden = false;
    if (del) del.hidden = false;
  }

  async function loadIntegrations() {
    const { status } = igIntEls();
    if (status) { status.textContent = 'проверяю…'; status.className = 'pill pill-mute'; }
    const r = await apiCall('GET', '/api/salons/integrations');
    if (!r.ok) {
      if (status) { status.textContent = 'нет доступа'; status.className = 'pill pill-mute'; }
      return;
    }
    const list = Array.isArray(r.data) ? r.data : [];
    renderIntegration(list.find(x => x.provider === 'instagram'));
  }

  document.getElementById('igIntSave')?.addEventListener('click', async () => {
    const { input, save } = igIntEls();
    const token = (input?.value || '').trim();
    if (!token) { igIntSetMsg('Вставьте токен', 'error'); return; }

    if (save) { save.disabled = true; save.textContent = 'Проверяю…'; }
    igIntSetMsg('');
    const r = await apiCall('PUT', '/api/salons/integrations/instagram', { token });
    if (save) { save.disabled = false; save.textContent = 'Сохранить токен'; }

    if (!r.ok) {
      igIntSetMsg(r.data?.error || r.data?.message || 'Не удалось сохранить', 'error');
      return;
    }
    // Поле чистим сразу: токен сохранён, держать его в DOM незачем.
    if (input) input.value = '';
    igIntSetMsg('Токен сохранён', 'ok');
    renderIntegration(r.data);
    toast('Instagram подключён');
  });

  document.getElementById('igIntCheck')?.addEventListener('click', async () => {
    igIntSetMsg('Проверяю…');
    const r = await apiCall('POST', '/api/salons/integrations/instagram/check');
    if (!r.ok) {
      igIntSetMsg(r.data?.error || 'Токен не сохранён', 'error');
      return;
    }
    if (r.data?.ok === false) {
      igIntSetMsg(`Meta отклонила токен: ${r.data.error}`, 'error');
      return;
    }
    igIntSetMsg('Токен действителен', 'ok');
    void loadIntegrations();
  });

  document.getElementById('igIntDelete')?.addEventListener('click', () => {
    const { confirm } = igIntEls();
    if (confirm) confirm.hidden = false;
  });

  document.getElementById('igIntConfirmNo')?.addEventListener('click', () => {
    const { confirm } = igIntEls();
    if (confirm) confirm.hidden = true;
  });

  document.getElementById('igIntConfirmYes')?.addEventListener('click', async () => {
    const { confirm } = igIntEls();
    if (confirm) confirm.hidden = true;
    const r = await apiCall('DELETE', '/api/salons/integrations/instagram');
    if (!r.ok) { igIntSetMsg('Не удалось отключить', 'error'); return; }
    igIntSetMsg('Интеграция отключена');
    renderIntegration(null);
    toast('Instagram отключён');
  });

  // ===== Управление группами услуг (Настройки → Услуги) =====
  // Раскрытая группа, у которой показан подбор услуг (null — ни одна).
  let svcGrpPickId = null;

  // Состав группы: чекбоксы по всем активным услугам, отмечены входящие в неё.
  // Услуга принадлежит ровно одной группе, поэтому отметка = перенос из прежней.
  function svcGrpPickHtml(cat) {
    const items = cachedServices.filter((s) => s.is_active);
    return `
      <div class="svc-grp-pick">
        <div class="svc-grp-pick-list">
          ${items.map((s) => `
            <label class="svc-grp-pick-row">
              <input type="checkbox" class="svc-grp-svc" data-svc="${escapeHtml(s.id)}"
                     ${s.category_id === cat.id ? 'checked' : ''} />
              <span>${escapeHtml(s.name)}</span>
              <span class="muted">${s.category_name && s.category_id !== cat.id ? escapeHtml(s.category_name) : ''}</span>
            </label>`).join('')}
        </div>
        <div class="svc-grp-pick-foot">
          <button type="button" class="btn-primary btn-xs svc-grp-pick-save">Сохранить состав</button>
          <button type="button" class="btn-ghost btn-xs svc-grp-pick-cancel">Отмена</button>
        </div>
      </div>`;
  }

  function bindSvcGrpPick(listEl, groups) {
    listEl.querySelectorAll('[data-grp-pick]').forEach((b) => {
      b.addEventListener('click', () => {
        svcGrpPickId = svcGrpPickId === b.dataset.grpPick ? null : b.dataset.grpPick;
        void loadSvcGroups();
      });
    });
    const pick = listEl.querySelector('.svc-grp-pick');
    if (!pick) return;
    const cat = groups.find((g) => g.id === svcGrpPickId);
    pick.querySelector('.svc-grp-pick-cancel').addEventListener('click', () => {
      svcGrpPickId = null;
      void loadSvcGroups();
    });
    pick.querySelector('.svc-grp-pick-save').addEventListener('click', async () => {
      // Шлём только изменившееся: PATCH на каждую из 90 услуг — лишняя нагрузка.
      const changes = [];
      pick.querySelectorAll('.svc-grp-svc').forEach((cb) => {
        const s = cachedServices.find((x) => x.id === cb.dataset.svc);
        if (!s) return;
        const was = s.category_id === cat.id;
        if (cb.checked && !was) changes.push({ id: s.id, category_id: cat.id });
        else if (!cb.checked && was) changes.push({ id: s.id, category_id: null });
      });
      if (!changes.length) { svcGrpPickId = null; void loadSvcGroups(); return; }
      const btn = pick.querySelector('.svc-grp-pick-save');
      btn.disabled = true;
      let failed = 0;
      for (const ch of changes) {
        const r = await apiCall('PATCH', `/api/salons/services/${ch.id}`, { category_id: ch.category_id });
        if (!r.ok) failed++;
      }
      svcGrpPickId = null;
      await loadServices();
      await loadSvcGroups();
      toast(failed
        ? `Перенесено ${changes.length - failed} из ${changes.length}, ошибок: ${failed}`
        : `Услуг перенесено: ${changes.length}`);
    });
  }

  async function loadSvcGroups() {
    const listEl = document.getElementById('svcGroupsList');
    if (listEl) listEl.innerHTML = '<div class="empty">Загрузка…</div>';
    const r = await setApi('GET', '/categories');
    const groups = r.ok ? (r.data?.items || []) : [];
    cachedServiceCategories = groups; // синхронизируем кэш для модалки услуги
    const cnt = document.getElementById('svcGroupsCounter');
    if (cnt) cnt.textContent = String(groups.length);
    if (!listEl) return;
    if (!groups.length) { listEl.innerHTML = '<div class="empty">Групп пока нет. Добавьте первую выше.</div>'; return; }
    // Состав группы набирается из списка услуг — он нужен и для счётчиков.
    if (!cachedServices.length) await loadServices();
    const countBy = new Map();
    for (const s of cachedServices) {
      if (!s.is_active || !s.category_id) continue;
      countBy.set(s.category_id, (countBy.get(s.category_id) || 0) + 1);
    }
    listEl.innerHTML = groups.map((g) => {
      const n = countBy.get(g.id) || 0;
      return `
      <div class="row-item svc-grp-item">
        <div class="row-main"><div class="row-name">${escapeHtml(g.name)}</div></div>
        <span class="svc-grp-count">${n} ${plural(n, ['услуга', 'услуги', 'услуг'])}</span>
        <button type="button" class="btn-ghost btn-xs" data-grp-pick="${escapeHtml(g.id)}">Состав</button>
        <button type="button" class="btn-ghost btn-xs" data-grp-rename="${escapeHtml(g.id)}" data-grp-name="${escapeHtml(g.name)}">Переименовать</button>
        <button type="button" class="btn-ghost btn-xs" data-grp-del="${escapeHtml(g.id)}">Удалить</button>
        ${svcGrpPickId === g.id ? svcGrpPickHtml(g) : ''}
      </div>`;
    }).join('');
    bindSvcGrpPick(listEl, groups);
    listEl.querySelectorAll('[data-grp-rename]').forEach((b) => {
      b.addEventListener('click', async () => {
        const name = prompt('Новое название группы:', b.dataset.grpName || '');
        if (name == null) return;
        const v = name.trim();
        if (!v) return;
        const r2 = await setApi('PATCH', `/categories/${b.dataset.grpRename}`, { name: v });
        if (!r2.ok) { toast(r2.status === 409 ? 'Группа с таким названием уже есть' : `Ошибка: ${r2.data?.error || r2.status}`); return; }
        cachedServiceCategories = [];
        toast('Группа переименована');
        await loadServices(); // подписи групп в списке услуг приходят тем же запросом
        await loadSvcGroups();
      });
    });
    listEl.querySelectorAll('[data-grp-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        const n = cachedServices.filter((s) => s.is_active && s.category_id === b.dataset.grpDel).length;
        const tail = n
          ? ` ${n} ${plural(n, ['услуга останется', 'услуги останутся', 'услуг останутся'])} без группы.`
          : ' Услуг в ней нет.';
        if (!confirm(`Удалить группу? Сами услуги не удаляются.${tail}`)) return;
        const r2 = await setApi('DELETE', `/categories/${b.dataset.grpDel}`);
        if (!r2.ok) { toast(`Ошибка: ${r2.data?.error || r2.status}`); return; }
        cachedServiceCategories = [];
        svcGrpPickId = null;
        toast('Группа удалена');
        await loadServices(); // у услуг снялась группа — перерисовываем список
        await loadSvcGroups();
      });
    });
  }
  async function svcGroupAdd() {
    const inp = document.getElementById('svcGroupNewName');
    const name = (inp?.value || '').trim();
    if (!name) { toast('Введите название группы'); inp?.focus(); return; }
    const r = await setApi('POST', '/categories', { name });
    if (!r.ok) { toast(r.status === 409 ? 'Группа с таким названием уже есть' : `Ошибка: ${r.data?.error || r.status}`); return; }
    if (inp) inp.value = '';
    cachedServiceCategories = [];
    toast('Группа добавлена');
    await loadSvcGroups();
  }
  document.getElementById('svcGroupAddBtn')?.addEventListener('click', svcGroupAdd);
  document.getElementById('svcGroupNewName')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); svcGroupAdd(); }
  });

  // ===== RBAC: Доступ к проекту =====
  let accessCatalog = null;   // { modules, role_defaults }
  let accessUsers = [];
  const ROLE_LABELS = { owner: 'Владелец', admin: 'Администратор', master: 'Сотрудник', client: 'Клиент' };

  async function loadAccessUsers() {
    const listEl = document.getElementById('accessUsersList');
    if (listEl) listEl.innerHTML = '<div class="empty">Загрузка…</div>';
    if (!accessCatalog) {
      const c = await apiCall('GET', '/api/auth/permissions-catalog');
      accessCatalog = c.ok ? c.data : { modules: [], role_defaults: {} };
    }
    const r = await apiCall('GET', '/api/auth/users');
    if (!r.ok) {
      if (listEl) listEl.innerHTML = `<div class="empty">${r.status === 403 ? 'Недостаточно прав для управления доступом.' : 'Ошибка загрузки.'}</div>`;
      return;
    }
    accessUsers = r.data?.items || [];
    renderAccessUsers();
  }

  function permSummary(u) {
    const perms = u.permissions || {};
    const total = Object.keys(perms).length;
    const on = Object.values(perms).filter(Boolean).length;
    return `${on}/${total} прав`;
  }

  function renderAccessUsers() {
    const listEl = document.getElementById('accessUsersList');
    const cnt = document.getElementById('accessCounter');
    if (cnt) cnt.textContent = String(accessUsers.length);
    if (!listEl) return;
    if (!accessUsers.length) { listEl.innerHTML = '<div class="empty">Сотрудников нет.</div>'; return; }
    listEl.innerHTML = accessUsers.map((u) => `
      <div class="row-item ${u.is_active ? '' : 'inactive'}">
        <div class="row-main">
          <div class="row-name">${escapeHtml(u.full_name || u.email || u.phone || '—')}</div>
          <div class="row-meta">${escapeHtml(ROLE_LABELS[u.role] || u.role)} · ${escapeHtml(permSummary(u))}${u.is_active ? '' : ' · отключён'}</div>
        </div>
        <button type="button" class="btn-ghost btn-sm" data-access-edit="${escapeHtml(u.id)}">Настроить</button>
      </div>`).join('');
    listEl.querySelectorAll('[data-access-edit]').forEach((b) => {
      b.addEventListener('click', () => openAccessModal(b.dataset.accessEdit));
    });
  }

  function renderPermGroups(perms) {
    const wrap = document.getElementById('accessPermGroups');
    if (!wrap || !accessCatalog) return;
    wrap.innerHTML = (accessCatalog.modules || []).map((m) => `
      <div class="perm-group">
        <div class="perm-group-title">${escapeHtml(m.label)}</div>
        <div class="perm-actions">
          ${m.actions.map((a) => {
            const key = `${m.key}.${a.key}`;
            return `<label class="perm-item">
              <input type="checkbox" class="perm-check" data-key="${escapeHtml(key)}" ${perms[key] ? 'checked' : ''} />
              <span>${escapeHtml(a.label)}</span>
            </label>`;
          }).join('')}
        </div>
      </div>`).join('');
  }

  function openAccessModal(userId) {
    const u = accessUsers.find((x) => x.id === userId);
    if (!u) return;
    document.getElementById('accessUserId').value = u.id;
    document.getElementById('accessModalTitle').textContent = u.full_name || u.email || u.phone || 'Сотрудник';
    document.getElementById('accessRole').value = u.role;
    document.getElementById('accessModalError').hidden = true;
    // Поле пароля не переносим между сотрудниками — иначе легко задать пароль не тому.
    const pwdInput = document.getElementById('accessNewPassword');
    if (pwdInput) pwdInput.value = '';
    renderPermGroups(u.permissions || {});
    document.getElementById('accessModalBackdrop').hidden = false;
  }

  // Смена роли → подставить дефолтные права роли (с сервера)
  document.getElementById('accessRole')?.addEventListener('change', (e) => {
    const defaults = accessCatalog?.role_defaults?.[e.target.value];
    if (defaults) renderPermGroups(defaults);
  });

  document.getElementById('accessModalSave')?.addEventListener('click', async () => {
    const errEl = document.getElementById('accessModalError');
    errEl.hidden = true;
    const userId = document.getElementById('accessUserId').value;
    const role = document.getElementById('accessRole').value;
    const permissions = {};
    document.querySelectorAll('#accessPermGroups .perm-check').forEach((cb) => {
      permissions[cb.dataset.key] = cb.checked;
    });
    const r = await apiCall('PATCH', `/api/auth/users/${userId}`, { role, permissions });
    if (!r.ok) {
      errEl.textContent = r.data?.error || (r.status === 403 ? 'Недостаточно прав' : 'Ошибка сохранения');
      errEl.hidden = false;
      return;
    }
    document.getElementById('accessModalBackdrop').hidden = true;
    toast('Доступ обновлён');
    await loadAccessUsers();
  });
  // Задать пароль сотруднику — отдельной кнопкой, а не вместе с правами:
  // случайно сохранить непустое поле и разлогинить человека слишком легко.
  document.getElementById('accessPasswordSave')?.addEventListener('click', async () => {
    const errEl = document.getElementById('accessModalError');
    const input = document.getElementById('accessNewPassword');
    errEl.hidden = true;
    const userId = document.getElementById('accessUserId').value;
    const password = (input?.value || '').trim();
    if (password.length < 8) {
      errEl.textContent = 'Пароль — минимум 8 символов';
      errEl.hidden = false;
      return;
    }
    const r = await apiCall('PATCH', `/api/auth/users/${userId}/password`, { password });
    if (!r.ok) {
      errEl.textContent = r.data?.error || (r.status === 403 ? 'Недостаточно прав' : 'Ошибка смены пароля');
      errEl.hidden = false;
      return;
    }
    if (input) input.value = '';
    toast('Пароль изменён — сотрудник разлогинен на всех устройствах');
  });

  document.getElementById('accessModalClose')?.addEventListener('click', () => { document.getElementById('accessModalBackdrop').hidden = true; });
  document.getElementById('accessModalCancel')?.addEventListener('click', () => { document.getElementById('accessModalBackdrop').hidden = true; });
  document.getElementById('accessModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'accessModalBackdrop') document.getElementById('accessModalBackdrop').hidden = true;
  });

  async function activateSettingsView() {
    await Promise.all([loadCompanyProfile(), loadScheduleTemplates()]);
    setSwitchTab(settingsTab);
  }

  function renderCompanyForm() {
    if (!cachedCompanyProfile) return;
    const c = cachedCompanyProfile;
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v ?? ''; };
    set('setCompanyName', c.name);
    set('setCompanyPhone', c.phone);
    set('setCompanyEmail', c.email);
    set('setCompanyWebsite', c.website);
    set('setCompanyOpen', (c.default_open || '10:00:00').slice(0, 5));
    set('setCompanyClose', (c.default_close || '20:00:00').slice(0, 5));
    set('setCompanyTz', c.timezone);
    set('setCompanyLogo', c.logo_url);
    set('setCompanyAddress', c.address);
    set('setCompanyDescription', c.description);
  }

  function renderNotificationsForm() {
    const s = cachedCompanyProfile?.settings_jsonb || {};
    const n = s.notifications || {};
    const setChk = (id, k) => { const e = document.getElementById(id); if (e) e.checked = !!n[k]; };
    setChk('setNotifyWaReminder', 'wa_reminder');
    setChk('setNotifySmsConfirm', 'sms_confirm');
    setChk('setNotifyTgMaster', 'tg_master');
    setChk('setNotifyEmailOwner', 'email_owner');
    setChk('setNotifyEmailReminder', 'email_reminder');
    setChk('setNotifyMasterWa', 'notify_master_wa');
    setChk('setNotifyMasterEmail', 'notify_master_email');
    setChk('setNotifyBirthdayWa', 'birthday_wa');
    setChk('setNotifyBirthdayEmail', 'birthday_email');
    const bTplEl = document.getElementById('setNotifyBirthdayTpl');
    if (bTplEl) bTplEl.value = n.birthday_tpl || '';
    const tplBlock = document.getElementById('setReminderTplBlock');
    const cb = document.getElementById('setNotifyWaReminder');
    if (tplBlock && cb) {
      tplBlock.style.display = cb.checked ? 'flex' : 'none';
      cb.addEventListener('change', () => { tplBlock.style.display = cb.checked ? 'flex' : 'none'; });
    }
    const emailHint = document.getElementById('setEmailHint');
    const emailCb = document.getElementById('setNotifyEmailReminder');
    if (emailHint && emailCb) {
      emailHint.style.display = emailCb.checked ? 'flex' : 'none';
      emailCb.addEventListener('change', () => { emailHint.style.display = emailCb.checked ? 'flex' : 'none'; });
    }
    const t24 = document.getElementById('setReminderTpl24h');
    const t2h = document.getElementById('setReminderTpl2h');
    if (t24) t24.value = n.wa_reminder_tpl_24h || '';
    if (t2h) t2h.value = n.wa_reminder_tpl_2h || '';
  }

  const DOW_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  function dowMaskToString(mask) {
    const days = [];
    [1, 2, 4, 8, 16, 32, 64].forEach((bit, i) => { if (mask & bit) days.push(DOW_LABELS[i]); });
    if (days.length === 7) return 'каждый день';
    if (days.length === 5 && (mask & 31) === 31) return 'будни';
    if (days.length === 2 && (mask & 96) === 96) return 'выходные';
    return days.join(', ');
  }

  function renderScheduleTemplates() {
    const list = document.getElementById('setTemplatesList');
    const counter = document.getElementById('setTemplatesCounter');
    if (counter) counter.textContent = String(cachedScheduleTemplates.length);
    if (!list) return;
    if (!cachedScheduleTemplates.length) {
      list.innerHTML = '<div class="empty">Шаблонов пока нет. Нажмите «+ Шаблон».</div>';
      return;
    }
    list.innerHTML = cachedScheduleTemplates.map((t) => `
      <div class="row-item">
        <div class="row-main">
          <div class="row-name">${escapeHtml(t.name)}${t.is_default ? ' <span class="row-meta">(по умолчанию)</span>' : ''}</div>
          <div class="row-meta">${escapeHtml((t.start_time || '').slice(0, 5))}–${escapeHtml((t.end_time || '').slice(0, 5))} · ${escapeHtml(dowMaskToString(t.dow_mask))}</div>
        </div>
        <button type="button" class="btn-ghost btn-xs set-tmpl-edit" data-tmpl-id="${escapeHtml(t.id)}">Изм.</button>
        <button type="button" class="fin-del-btn set-tmpl-del" data-tmpl-id="${escapeHtml(t.id)}" aria-label="Удалить">×</button>
      </div>
    `).join('');
    list.querySelectorAll('.set-tmpl-edit').forEach((btn) => {
      btn.addEventListener('click', () => openTemplateModal(btn.dataset.tmplId));
    });
    list.querySelectorAll('.set-tmpl-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Удалить шаблон?')) return;
        const r = await setApi('DELETE', `/schedule-templates/${btn.dataset.tmplId}`);
        if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
        await loadScheduleTemplates();
        renderScheduleTemplates();
      });
    });
  }

  function openTemplateModal(id) {
    const back = document.getElementById('setTemplateBackdrop');
    const modal = document.getElementById('setTemplateModal');
    const titleEl = document.getElementById('setTemplateModalTitle');
    const errEl = document.getElementById('setTemplateError');
    if (errEl) errEl.hidden = true;
    document.getElementById('setTemplateForm').reset();
    if (id) {
      const t = cachedScheduleTemplates.find((x) => x.id === id);
      if (!t) return;
      titleEl.textContent = 'Изменить шаблон';
      document.getElementById('setTemplateId').value = t.id;
      document.getElementById('setTemplateName').value = t.name;
      document.getElementById('setTemplateStart').value = (t.start_time || '').slice(0, 5);
      document.getElementById('setTemplateEnd').value = (t.end_time || '').slice(0, 5);
      document.getElementById('setTemplateDefault').checked = !!t.is_default;
      modal.querySelectorAll('[data-dow-bit]').forEach((cb) => {
        cb.checked = !!(t.dow_mask & Number(cb.dataset.dowBit));
      });
    } else {
      titleEl.textContent = 'Новый шаблон';
      document.getElementById('setTemplateId').value = '';
      document.getElementById('setTemplateStart').value = '10:00';
      document.getElementById('setTemplateEnd').value = '20:00';
      document.getElementById('setTemplateDefault').checked = false;
      modal.querySelectorAll('[data-dow-bit]').forEach((cb) => { cb.checked = true; });
    }
    back.hidden = false;
    modal.hidden = false;
  }

  function closeTemplateModal() {
    document.getElementById('setTemplateBackdrop').hidden = true;
    document.getElementById('setTemplateModal').hidden = true;
  }

  // Wiring (один раз на загрузке страницы)
  document.querySelectorAll('#settingsSubnav .subnav-item').forEach((b) => {
    b.addEventListener('click', () => setSwitchTab(b.dataset.setTab));
  });

  // Company form save
  document.getElementById('setCompanyForm')?.addEventListener('submit', (e) => e.preventDefault());
  document.getElementById('setCompanySave')?.addEventListener('click', async () => {
    const errEl = document.getElementById('setCompanyError');
    const okEl = document.getElementById('setCompanySaved');
    if (errEl) errEl.hidden = true;
    if (okEl) okEl.hidden = true;
    const get = (id) => document.getElementById(id)?.value?.trim() || null;
    const payload = {
      name: get('setCompanyName'),
      phone: get('setCompanyPhone'),
      email: get('setCompanyEmail'),
      website: get('setCompanyWebsite'),
      default_open: get('setCompanyOpen'),
      default_close: get('setCompanyClose'),
      timezone: get('setCompanyTz'),
      logo_url: get('setCompanyLogo'),
      address: get('setCompanyAddress'),
      description: get('setCompanyDescription'),
    };
    Object.keys(payload).forEach((k) => { if (payload[k] === null || payload[k] === '') payload[k] = null; });
    const r = await setApi('PUT', '/company', payload);
    if (!r.ok) {
      if (errEl) { errEl.hidden = false; errEl.textContent = 'Ошибка: ' + (r.data?.error || r.status); }
      return;
    }
    cachedCompanyProfile = r.data;
    if (okEl) { okEl.hidden = false; setTimeout(() => { okEl.hidden = true; }, 2000); }
  });

  // Notifications save (settings_jsonb.notifications)
  document.getElementById('setNotificationsSave')?.addEventListener('click', async () => {
    const okEl = document.getElementById('setNotificationsSaved');
    if (okEl) okEl.hidden = true;
    const settings = { ...(cachedCompanyProfile?.settings_jsonb || {}) };
    settings.notifications = {
      wa_reminder: document.getElementById('setNotifyWaReminder')?.checked || false,
      sms_confirm: document.getElementById('setNotifySmsConfirm')?.checked || false,
      tg_master: document.getElementById('setNotifyTgMaster')?.checked || false,
      email_owner: document.getElementById('setNotifyEmailOwner')?.checked || false,
      email_reminder: document.getElementById('setNotifyEmailReminder')?.checked || false,
      notify_master_wa: document.getElementById('setNotifyMasterWa')?.checked || false,
      notify_master_email: document.getElementById('setNotifyMasterEmail')?.checked || false,
      birthday_wa: document.getElementById('setNotifyBirthdayWa')?.checked || false,
      birthday_email: document.getElementById('setNotifyBirthdayEmail')?.checked || false,
      birthday_tpl: (document.getElementById('setNotifyBirthdayTpl')?.value || '').trim() || null,
      wa_reminder_tpl_24h: (document.getElementById('setReminderTpl24h')?.value || '').trim() || null,
      wa_reminder_tpl_2h: (document.getElementById('setReminderTpl2h')?.value || '').trim() || null,
    };
    const r = await setApi('PUT', '/company', { settings_jsonb: settings });
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    cachedCompanyProfile = r.data;
    if (okEl) { okEl.hidden = false; setTimeout(() => { okEl.hidden = true; }, 2000); }
  });

  // Templates: add / edit / delete
  document.getElementById('setTemplateAddBtn')?.addEventListener('click', () => openTemplateModal(null));
  document.getElementById('setTemplateClose')?.addEventListener('click', closeTemplateModal);
  document.getElementById('setTemplateCancel')?.addEventListener('click', closeTemplateModal);
  document.getElementById('setTemplateBackdrop')?.addEventListener('click', closeTemplateModal);
  document.getElementById('setTemplateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('setTemplateError');
    if (errEl) errEl.hidden = true;
    const id = document.getElementById('setTemplateId').value;
    let dowMask = 0;
    document.getElementById('setTemplateModal').querySelectorAll('[data-dow-bit]').forEach((cb) => {
      if (cb.checked) dowMask |= Number(cb.dataset.dowBit);
    });
    if (dowMask === 0) { if (errEl) { errEl.hidden = false; errEl.textContent = 'Выберите хотя бы один день недели'; } return; }
    const payload = {
      name: document.getElementById('setTemplateName').value.trim(),
      start_time: document.getElementById('setTemplateStart').value,
      end_time: document.getElementById('setTemplateEnd').value,
      dow_mask: dowMask,
      is_default: document.getElementById('setTemplateDefault').checked,
    };
    const r = id
      ? await setApi('PATCH', `/schedule-templates/${id}`, payload)
      : await setApi('POST', '/schedule-templates', payload);
    if (!r.ok) {
      if (errEl) { errEl.hidden = false; errEl.textContent = 'Ошибка: ' + (r.data?.error || r.status); }
      return;
    }
    closeTemplateModal();
    await loadScheduleTemplates();
    renderScheduleTemplates();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const back = document.getElementById('setTemplateBackdrop');
      if (back && !back.hidden) closeTemplateModal();
    }
  });

  // ===== Master Card Modal (Sprint Step 3 — full employee card) =====
  // 4 active tabs (Профиль/График/Услуги/Схемы ЗП) + 4 stub tabs (Phase 2/3).
  let mcCurrentMaster = null;
  // Одного id недостаточно: до ответа можно заново открыть того же сотрудника.
  let mcCardGeneration = 0;
  let mcCurrentTab = 'profile';
  let mcProfileClean = '';
  let mcProfileMessageTimer = null;
  let mcProfileSaving = false;

  function mcProfileSnapshot() {
    return JSON.stringify([...new FormData(document.getElementById('mcProfileForm')).entries()]);
  }

  function mcProfileDirty() {
    return !!mcProfileClean && mcProfileSnapshot() !== mcProfileClean;
  }

  async function openMasterCard(masterId) {
    if (mcProfileSaving) return;
    const generation = ++mcCardGeneration;
    const session = store.session;
    inventoryLowStock.setStaffCard(null);
    const r = await apiCall('GET', `/api/salons/masters/${masterId}`, null, session);
    if (session !== store.session || generation !== mcCardGeneration || (r.ok && r.data?.id !== masterId)) return;
    if (!r.ok) { toast('Не удалось загрузить сотрудника: ' + (r.data?.error || r.status)); return; }
    mcCurrentMaster = r.data;
    document.getElementById('mcBackdrop').hidden = false;
    document.getElementById('mcModal').hidden = false;
    // Защита от race-condition: первые 300мс игнорируем клик по backdrop
    // (исходный клик по строке мастера может всплыть до backdrop'а после async/await)
    const backdrop = document.getElementById('mcBackdrop');
    backdrop.dataset.justOpened = '1';
    setTimeout(() => { delete backdrop.dataset.justOpened; }, 300);
    mcCurrentTab = 'profile';
    mcSwitchTab('profile');
    mcRenderProfile();
    mcRenderHead();
  }

  function closeMasterCard(discard = false) {
    if (mcProfileSaving) return;
    if (discard !== true && mcProfileDirty()) {
      mcSwitchTab('profile');
      document.getElementById('mcProfileDiscard').hidden = false;
      return;
    }
    document.getElementById('mcBackdrop').hidden = true;
    document.getElementById('mcModal').hidden = true;
    ++mcCardGeneration;
    mcCurrentMaster = null;
    inventoryLowStock.setStaffCard(null);
    mcProfileClean = '';
    document.getElementById('mcProfileDiscard').hidden = true;
    const errEl = document.getElementById('mcProfileError');
    if (errEl) errEl.hidden = true;
  }

  function mcRenderHead() {
    if (!mcCurrentMaster) return;
    const m = mcCurrentMaster;
    inventoryLowStock.setStaffCard({ generation: mcCardGeneration, userId: m.user_id, active: m.is_active });
    const name = m.display_name || `${m.last_name || ''} ${m.first_name || ''}`.trim() || '—';
    const initials = (name[0] || '?').toUpperCase();
    const headAv = document.getElementById('mcHeadAvatar');
    const largeAv = document.getElementById('mcAvatarLarge');
    applyAvatar(headAv, m, initials);
    applyAvatar(largeAv, m, initials);
    const delBtn = document.getElementById('mcAvatarDelBtn');
    if (delBtn) delBtn.hidden = !m.avatar_url;
    document.getElementById('mcTitle').textContent = name;
    document.getElementById('mcHeadSub').textContent = m.position || m.specialization || '';
  }

  // Показать аватар-картинку (если есть avatar_url) или инициалы на цветном фоне.
  function applyAvatar(el, m, initials) {
    if (!el) return;
    if (m.avatar_url) {
      el.textContent = '';
      el.style.backgroundImage = `url("${m.avatar_url}")`;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
    } else {
      el.textContent = initials;
      el.style.backgroundImage = 'none';
      el.style.background = stringToColor(m.id);
    }
  }

  // Сжать выбранное изображение до max px по большей стороне → data-URL (jpeg).
  function resizeImageToDataURL(file, max) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          let { width: w, height: h } = img;
          if (w > h && w > max) { h = Math.round(h * max / w); w = max; }
          else if (h > max) { w = Math.round(w * max / h); h = max; }
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  document.getElementById('mcAvatarUploadBtn')?.addEventListener('click', () => {
    document.getElementById('mcAvatarFile')?.click();
  });
  document.getElementById('mcAvatarFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !mcCurrentMaster) return;
    if (!file.type.startsWith('image/')) { toast('Выберите изображение'); return; }
    try {
      const dataUrl = await resizeImageToDataURL(file, 256);
      const r = await apiCall('PATCH', `/api/salons/masters/${mcCurrentMaster.id}`, { avatar_url: dataUrl });
      if (!r.ok) { toast('Ошибка загрузки фото: ' + (r.data?.error || r.status)); return; }
      mcCurrentMaster.avatar_url = dataUrl;
      mcRenderHead();
      toast('Фото обновлено');
      await loadMasters({ force: true });
    } catch { toast('Не удалось обработать изображение'); }
  });
  document.getElementById('mcAvatarDelBtn')?.addEventListener('click', async () => {
    if (!mcCurrentMaster) return;
    const r = await apiCall('PATCH', `/api/salons/masters/${mcCurrentMaster.id}`, { avatar_url: '' });
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    mcCurrentMaster.avatar_url = null;
    mcRenderHead();
    await loadMasters({ force: true });
  });

  function mcSwitchTab(tab) {
    mcCurrentTab = tab;
    document.querySelectorAll('#mcTabs .mc-tab').forEach((b) => {
      if (!b.classList.contains('disabled')) {
        b.classList.toggle('active', b.dataset.mcTab === tab);
      }
    });
    ['profile', 'schedule', 'services', 'schemes', 'access'].forEach((t) => {
      const panel = document.getElementById('mcPanel' + t.charAt(0).toUpperCase() + t.slice(1));
      if (panel) panel.hidden = (t !== tab);
    });
    if (tab === 'profile' && !mcProfileDirty()) mcRenderProfile();
    if (tab === 'schedule') void mcLoadSchedule();
    if (tab === 'services') void mcLoadServices();
    if (tab === 'schemes') void mcLoadSchemes();
    if (tab === 'access') void mcLoadAccess();
  }

  // Создание учётной записи сотруднику: аккаунт в user-service + привязка к карточке.
  // Пока аккаунта нет, сотрудник не может войти и не виден в «Доступе к проекту».
  function mcRenderCreateAccount(el) {
    const m = mcCurrentMaster;
    const phone = m.phone || '';
    // Заводить учётки может владелец и тот, кому он выдал «Управление доступом»
    const jwt = decodeJwt(store.access) || {};
    if (jwt.role !== 'owner' && jwt.permissions?.['settings.access'] !== true) {
      el.innerHTML = `<div class="empty">У сотрудника нет учётной записи для входа.<br>
        Создать её может владелец или сотрудник с правом «Настройки → Управление доступом».</div>`;
      return;
    }
    el.innerHTML = `
      <div class="muted" style="font-size:var(--fs-sm);margin-bottom:12px;">
        У сотрудника нет учётной записи — он не может войти в систему.
        Создайте логин и пароль, затем настройте права.
      </div>
      <div class="form-grid" style="max-width:520px;">
        <div>
          <label for="mcAccPhone">Телефон для входа</label>
          <input id="mcAccPhone" type="tel" value="${escapeHtml(phone)}" placeholder="+7 999 000-00-00" />
        </div>
        <div>
          <label for="mcAccEmail">Или email</label>
          <input id="mcAccEmail" type="email" value="${escapeHtml(m.email || '')}" placeholder="не обязательно" />
        </div>
        <div>
          <label for="mcAccPassword">Пароль</label>
          <input id="mcAccPassword" type="text" autocomplete="new-password" minlength="8" placeholder="минимум 8 символов" />
        </div>
        <div>
          <label for="mcAccRole">Роль</label>
          <select id="mcAccRole">
            <option value="master">Сотрудник</option>
            <option value="admin">Администратор</option>
            ${jwt.role === 'owner' ? '<option value="owner">Владелец</option>' : ''}
          </select>
        </div>
      </div>
      <div class="error" id="mcAccError" hidden></div>
      <div class="mc-actions"><button type="button" class="btn-primary" id="mcAccCreate">Создать доступ</button></div>`;

    document.getElementById('mcAccCreate').addEventListener('click', async () => {
      const errEl = document.getElementById('mcAccError');
      errEl.hidden = true;
      const btn = document.getElementById('mcAccCreate');
      const body = {
        password: document.getElementById('mcAccPassword').value.trim(),
        role: document.getElementById('mcAccRole').value,
        full_name: m.display_name,
      };
      const ph = document.getElementById('mcAccPhone').value.trim();
      const em = document.getElementById('mcAccEmail').value.trim();
      if (ph) body.phone = ph;
      if (em) body.email = em;
      if (!ph && !em) { errEl.textContent = 'Нужен телефон или email для входа'; errEl.hidden = false; return; }
      if (body.password.length < 8) { errEl.textContent = 'Пароль — минимум 8 символов'; errEl.hidden = false; return; }

      btn.disabled = true; btn.textContent = 'Создаём…';
      const r = await apiCall('POST', '/api/auth/register', body);
      if (!r.ok) {
        btn.disabled = false; btn.textContent = 'Создать доступ';
        errEl.textContent = r.data?.code === 'USER_EXISTS' || r.status === 409
          ? 'Пользователь с таким телефоном/email уже есть'
          : (r.data?.error || 'Не удалось создать учётную запись');
        errEl.hidden = false;
        return;
      }
      const newUserId = r.data?.user?.id || r.data?.id;
      const link = await apiCall('PUT', `/api/salons/masters/${m.id}/account`, { user_id: newUserId });
      btn.disabled = false; btn.textContent = 'Создать доступ';
      if (!link.ok) {
        errEl.textContent = link.data?.error || 'Учётка создана, но не привязалась к сотруднику';
        errEl.hidden = false;
        return;
      }
      mcCurrentMaster.user_id = newUserId;
      mcRenderHead();
      toast('Доступ создан — сотрудник может войти');
      await loadMasters({ force: true });
      void mcLoadAccess();
    });
  }

  // ===== Карточка мастера: вкладка «Доступ» (роль + права связанного аккаунта) =====
  async function mcLoadAccess() {
    const el = document.getElementById('mcAccessContent');
    if (!el || !mcCurrentMaster) return;
    const userId = mcCurrentMaster.user_id;
    if (!userId) { mcRenderCreateAccount(el); return; }
    el.innerHTML = '<div class="empty">Загрузка…</div>';
    if (!accessCatalog) {
      const c = await apiCall('GET', '/api/auth/permissions-catalog');
      accessCatalog = c.ok ? c.data : { modules: [], role_defaults: {} };
    }
    const r = await apiCall('GET', '/api/auth/users');
    if (!r.ok) {
      el.innerHTML = `<div class="empty">${r.status === 403 ? 'Недостаточно прав для управления доступом.' : 'Ошибка загрузки.'}</div>`;
      return;
    }
    const u = (r.data?.items || []).find((x) => x.id === userId);
    if (!u) { el.innerHTML = '<div class="empty">Учётная запись сотрудника не найдена.</div>'; return; }
    const perms = u.permissions || {};
    const groupsHtml = (accessCatalog.modules || []).map((m) => `
      <div class="perm-group">
        <div class="perm-group-title">${escapeHtml(m.label)}</div>
        <div class="perm-actions">
          ${m.actions.map((a) => {
            const key = `${m.key}.${a.key}`;
            return `<label class="perm-item"><input type="checkbox" class="mc-perm-check" data-key="${escapeHtml(key)}" ${perms[key] ? 'checked' : ''} /><span>${escapeHtml(a.label)}</span></label>`;
          }).join('')}
        </div>
      </div>`).join('');
    el.innerHTML = `
      <div style="margin-bottom:14px;max-width:320px;">
        <label for="mcAccessRole">Роль доступа</label>
        <select id="mcAccessRole">
          <option value="master">Сотрудник</option>
          <option value="admin">Администратор</option>
          <option value="owner">Владелец</option>
        </select>
      </div>
      <div id="mcAccessPermGroups">${groupsHtml}</div>
      <p class="muted">Изменения прав вступают в силу при обновлении токена доступа: сотруднику можно выйти и войти снова. Уже выданный токен не меняется мгновенно.</p>

      <div class="access-password">
        <label for="mcNewPassword">Новый пароль</label>
        <div class="access-password-row">
          <input id="mcNewPassword" type="text" autocomplete="new-password" minlength="8" placeholder="минимум 8 символов" />
          <button type="button" class="btn-outline btn-sm" id="mcPasswordSave">Задать</button>
        </div>
        <div class="muted" style="font-size:var(--fs-xs);margin-top:4px;">
          Старый пароль знать не нужно. После смены сотрудник будет разлогинен на всех устройствах.
        </div>
      </div>

      <div class="error" id="mcAccessError" hidden></div>
      <div class="mc-actions"><button type="button" class="btn-primary" id="mcAccessSave">Сохранить доступ</button></div>`;

    // Пароль — отдельной кнопкой, как в «Настройки → Доступ»: случайно
    // разлогинить человека общим «Сохранить» слишком легко.
    document.getElementById('mcPasswordSave').addEventListener('click', async () => {
      const errEl = document.getElementById('mcAccessError');
      const input = document.getElementById('mcNewPassword');
      errEl.hidden = true;
      const password = (input?.value || '').trim();
      if (password.length < 8) {
        errEl.textContent = 'Пароль — минимум 8 символов';
        errEl.hidden = false;
        return;
      }
      const pr = await apiCall('PATCH', `/api/auth/users/${userId}/password`, { password });
      if (!pr.ok) {
        errEl.textContent = pr.data?.error || (pr.status === 403 ? 'Недостаточно прав' : 'Ошибка смены пароля');
        errEl.hidden = false;
        return;
      }
      input.value = '';
      toast('Пароль изменён — сотрудник разлогинен на всех устройствах');
    });
    document.getElementById('mcAccessRole').value = u.role;
    document.getElementById('mcAccessRole').addEventListener('change', (e) => {
      const defaults = accessCatalog?.role_defaults?.[e.target.value];
      if (!defaults) return;
      document.querySelectorAll('#mcAccessPermGroups .mc-perm-check').forEach((cb) => {
        cb.checked = !!defaults[cb.dataset.key];
      });
    });
    document.getElementById('mcAccessSave').addEventListener('click', async () => {
      const errEl = document.getElementById('mcAccessError');
      errEl.hidden = true;
      const role = document.getElementById('mcAccessRole').value;
      const permissions = {};
      document.querySelectorAll('#mcAccessPermGroups .mc-perm-check').forEach((cb) => {
        permissions[cb.dataset.key] = cb.checked;
      });
      const rr = await apiCall('PATCH', `/api/auth/users/${userId}`, { role, permissions });
      if (!rr.ok) {
        errEl.textContent = rr.data?.error || (rr.status === 403 ? 'Недостаточно прав' : 'Ошибка сохранения');
        errEl.hidden = false;
        return;
      }
      toast('Доступ обновлён');
    });
  }

  function mcRenderProfile() {
    if (!mcCurrentMaster) return;
    const m = mcCurrentMaster;
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v ?? ''; };
    set('mcFirstName', m.first_name);
    set('mcLastName', m.last_name);
    set('mcPosition', m.position || m.specialization);
    set('mcCategory', m.category);
    set('mcPhone', m.phone);
    set('mcEmail', m.email);
    set('mcNotes', m.notes);
    set('mcWorkCities', m.work_cities?.length === 2 ? 'both' : m.work_cities?.[0]);
    document.getElementById('mcWorkCities').disabled = !['owner', 'admin'].includes(store.user?.role);
    const cb = document.getElementById('mcProvidesServices');
    if (cb) cb.checked = !!m.provides_services;
    // Status toggle
    const isWorking = m.is_active && !m.dismissed_at;
    document.querySelectorAll('.mc-status-btn').forEach((b) => {
      const want = b.dataset.mcStatus === 'active';
      b.classList.toggle('active', want === isWorking);
    });
    mcProfileClean = mcProfileSnapshot();
    document.getElementById('mcProfileDiscard').hidden = true;
  }

  async function mcSaveProfile(e) {
    e.preventDefault();
    if (!mcCurrentMaster || mcProfileSaving) return;
    const errEl = document.getElementById('mcProfileError');
    clearTimeout(mcProfileMessageTimer);
    errEl.style.color = ''; errEl.style.background = ''; errEl.style.borderColor = '';
    errEl.hidden = true;
    const get = (id) => document.getElementById(id)?.value?.trim() || '';
    const payload = {
      first_name: get('mcFirstName'),
      last_name: get('mcLastName') || null,
      position: get('mcPosition'),
      category: get('mcCategory'),
      phone: get('mcPhone') || null,
      email: get('mcEmail') || null,
      notes: get('mcNotes') || null,
      work_cities: get('mcWorkCities') === 'both' ? ['Москва', 'Каспийск'] : get('mcWorkCities') ? [get('mcWorkCities')] : null,
      provides_services: document.getElementById('mcProvidesServices').checked,
    };
    if (!payload.first_name) {
      errEl.hidden = false; errEl.textContent = 'Имя обязательно'; return;
    }
    if (!payload.position) {
      errEl.hidden = false; errEl.textContent = 'Должность обязательна'; return;
    }
    if (!payload.category) {
      errEl.hidden = false; errEl.textContent = 'Выберите категорию'; return;
    }
    const masterId = mcCurrentMaster.id;
    const submittedSnapshot = mcProfileSnapshot();
    const controls = [...document.querySelectorAll('#mcModal button, #mcModal input, #mcModal select, #mcModal textarea')]
      .map((el) => [el, el.disabled]);
    mcProfileSaving = true;
    controls.forEach(([el]) => { el.disabled = true; });
    try {
      const r = await apiCall('PATCH', `/api/salons/masters/${masterId}`, payload);
      if (mcCurrentMaster?.id !== masterId) return;
      if (!r.ok) {
        errEl.hidden = false;
        errEl.textContent = 'Ошибка: ' + (r.data?.error || r.status);
        return;
      }
      const readback = await apiCall('GET', `/api/salons/masters/${masterId}`);
      if (mcCurrentMaster?.id !== masterId) return;
      if (!readback.ok || r.data?.id !== masterId || readback.data?.id !== masterId ||
          Object.entries(payload).some(([key, value]) => JSON.stringify(readback.data[key]) !== JSON.stringify(value))) {
        errEl.hidden = false;
        errEl.textContent = 'Не удалось подтвердить сохранение. Введённые данные оставлены в форме.';
        return;
      }
      // Статус меняется отдельно: снимок профиля может предшествовать его обновлению.
      mcCurrentMaster = { ...readback.data, is_active: mcCurrentMaster.is_active, dismissed_at: mcCurrentMaster.dismissed_at };
      mcProfileClean = submittedSnapshot;
      mcRenderHead();
      await loadMasters({ force: true });
      // Успех показываем только после чтения сохранённого профиля.
      errEl.style.color = '#16a34a'; errEl.style.background = '#f0fdf4'; errEl.style.borderColor = '#bbf7d0';
      errEl.textContent = 'Сохранено ✓'; errEl.hidden = false;
      mcProfileMessageTimer = setTimeout(() => {
        errEl.hidden = true;
        errEl.style.color = ''; errEl.style.background = ''; errEl.style.borderColor = '';
      }, 1800);
    } catch {
      errEl.hidden = false;
      errEl.textContent = 'Не удалось подтвердить сохранение. Введённые данные оставлены в форме.';
    } finally {
      controls.forEach(([el, disabled]) => { el.disabled = disabled; });
      mcProfileSaving = false;
    }
  }

  async function mcDeleteMaster() {
    if (!mcCurrentMaster) return;
    if (!confirm(`Удалить сотрудника «${mcCurrentMaster.display_name}»? Записи и история останутся.`)) return;
    const r = await apiCall('DELETE', `/api/salons/masters/${mcCurrentMaster.id}`);
    if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
    closeMasterCard();
    await loadMasters();
  }

  let mcStatusPending = null;
  async function mcSetStatus(active) {
    if (!mcCurrentMaster || mcProfileSaving) return;
    const masterId = mcCurrentMaster.id;
    const generation = mcCardGeneration;
    if (mcStatusPending === generation) return;
    mcStatusPending = generation;
    const payload = active
      ? { is_active: true, dismissed_at: null }
      : { is_active: false, dismissed_at: new Date().toISOString() };
    try {
      const r = await apiCall('PATCH', `/api/salons/masters/${masterId}`, payload);
      if (generation !== mcCardGeneration || mcCurrentMaster?.id !== masterId) return;
      if (!r.ok || r.data?.id !== masterId || r.data.is_active !== active || Boolean(r.data.dismissed_at) === active) {
        toast(r.data?.error || 'Не удалось подтвердить статус сотрудника');
        return;
      }
      // Поздний ответ статуса не должен возвращать старый город или стирать черновик.
      mcCurrentMaster.is_active = r.data.is_active;
      mcCurrentMaster.dismissed_at = r.data.dismissed_at;
      document.querySelectorAll('.mc-status-btn').forEach((button) => {
        button.classList.toggle('active', (button.dataset.mcStatus === 'active') === active);
      });
      await loadMasters({ force: true });
    } catch {
      if (generation === mcCardGeneration) toast('Не удалось подтвердить статус. Проверьте карточку сотрудника.');
    } finally {
      if (mcStatusPending === generation) mcStatusPending = null;
    }
  }

  // ----- Tab: График (preview расписания мастера) -----
  async function mcLoadSchedule() {
    if (!mcCurrentMaster) return;
    const content = document.getElementById('mcScheduleContent');
    const today = todayLocalISO();
    const monthStart = today.slice(0, 7) + '-01';
    const r = await apiCall('GET', `/api/salons/schedule/${mcCurrentMaster.id}?from=${monthStart}&to=${addDaysISO(monthStart, 30)}`);
    if (!r.ok) {
      content.innerHTML = '<div class="empty">Не удалось загрузить расписание.</div>';
      return;
    }
    const items = r.data?.items || [];
    if (!items.length) {
      content.innerHTML = `
        <div class="empty">Расписание на текущий месяц не задано.
          <div class="empty-hint">Откройте раздел «График работы» в левом меню чтобы заполнить.</div>
        </div>
        <div style="margin-top:16px;text-align:center;">
          <a href="#schedule" class="btn-primary btn-sm">Открыть График работы</a>
        </div>
      `;
      return;
    }
    // Сводка по дням недели за текущий месяц
    const byDow = [0, 0, 0, 0, 0, 0, 0]; // Mon..Sun count
    const hoursByDow = ['', '', '', '', '', '', ''];
    items.forEach((it) => {
      if (it.is_day_off) return;
      const [y, m, d] = it.work_date.split('-').map(Number);
      const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Mon=0
      byDow[dow]++;
      if (!hoursByDow[dow] && it.start_time && it.end_time) {
        hoursByDow[dow] = `${it.start_time.slice(0, 5)}–${it.end_time.slice(0, 5)}`;
      }
    });
    const dowNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    const summary = `
      <div class="mc-schedule-summary">
        ${dowNames.map((nm, i) => {
          const works = byDow[i] > 0;
          return `
            <div class="mc-sched-day ${works ? 'work' : 'off'}">
              <div class="mc-sched-day-label">${nm}</div>
              <div class="mc-sched-day-hours">${works ? escapeHtml(hoursByDow[i] || '—') : 'выходной'}</div>
              <div class="mc-sched-day-hours">${byDow[i]} дн.</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="empty-hint" style="margin-top: 12px;">Всего рабочих дней в этом месяце: ${items.filter((it) => !it.is_day_off).length} из ${items.length}.</div>
      <div style="margin-top:16px;text-align:center;">
        <a href="#schedule" class="btn-primary btn-sm">Изменить в разделе «График работы»</a>
      </div>
    `;
    content.innerHTML = summary;
  }

  // ----- Tab: Услуги (чекбоксы) -----
  async function mcLoadServices() {
    if (!mcCurrentMaster) return;
    const content = document.getElementById('mcServicesContent');
    if (!cachedServices.length) await loadServices();
    const masterServiceIds = new Set(mcCurrentMaster.service_ids || []);
    const items = cachedServices.filter((s) => s.is_active);
    if (!items.length) {
      content.innerHTML = '<div class="empty">У компании нет активных услуг.</div>';
      return;
    }
    const html = items.map((s) => {
      const checked = masterServiceIds.has(s.id);
      return `
        <label class="mc-service-row" data-service-id="${escapeHtml(s.id)}">
          <input type="checkbox" ${checked ? 'checked' : ''} />
          <span class="mc-service-name">${escapeHtml(s.name)}</span>
          <span class="mc-service-meta">${s.duration_minutes} мин · ${formatPrice(s.price)}</span>
        </label>
      `;
    }).join('');
    content.innerHTML = `
      <div class="mc-services-list">${html}</div>
      <div class="mc-actions" style="border-top: 1px solid var(--border); margin-top: 16px; padding-top: 16px;">
        <div class="empty-hint" id="mcServicesCount">Выбрано: ${masterServiceIds.size}</div>
        <button type="button" class="btn-primary" id="mcServicesSave">Сохранить услуги</button>
      </div>
    `;
    content.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const sel = content.querySelectorAll('input[type="checkbox"]:checked').length;
        document.getElementById('mcServicesCount').textContent = `Выбрано: ${sel}`;
      });
    });
    document.getElementById('mcServicesSave').addEventListener('click', async () => {
      const ids = Array.from(content.querySelectorAll('.mc-service-row'))
        .filter((r) => r.querySelector('input').checked)
        .map((r) => r.dataset.serviceId);
      const r = await apiCall('PUT', `/api/salons/masters/${mcCurrentMaster.id}/services`, { service_ids: ids });
      if (!r.ok) { toast('Ошибка: ' + (r.data?.error || r.status)); return; }
      mcCurrentMaster.service_ids = ids;
      await loadMasters();
      toast(`Сохранено: ${ids.length} услуг`);
    });
  }

  // ----- Tab: Схемы ЗП -----
  async function mcLoadSchemes() {
    if (!mcCurrentMaster) return;
    const content = document.getElementById('mcSchemesContent');
    const r = await apiCall('GET', `/api/salary/schemes?master_id=${mcCurrentMaster.id}`);
    const schemes = r.ok ? (r.data?.items || []) : [];
    const TYPE_LABEL = {
      rate: 'Ставка',
      fixed: 'Ставка',
      rate_plus_percent: 'Ставка + %',
      fixed_plus_pct: 'Ставка + %',
      percent_only: '% с продаж',
      pct: '% с продаж',
    };
    if (!schemes.length) {
      content.innerHTML = `
        <div class="empty">У сотрудника пока нет схем расчёта зарплаты.
          <div class="empty-hint">Откройте раздел «Зарплата → Схемы расчёта» чтобы создать.</div>
        </div>
        <div style="margin-top:16px;text-align:center;">
          <a href="#salary" class="btn-primary btn-sm">Перейти в Зарплату</a>
        </div>
      `;
      return;
    }
    content.innerHTML = `
      <div class="mc-schemes-list">
        ${schemes.map((s) => `
          <div class="mc-scheme-row">
            <div class="mc-scheme-type">${escapeHtml(TYPE_LABEL[s.scheme_type] || s.scheme_type)}</div>
            <div class="mc-scheme-period">с ${escapeHtml(String(s.effective_from || '').slice(0, 10))}${s.effective_to ? ' по ' + String(s.effective_to).slice(0, 10) : ' (актуальная)'}</div>
            <div class="mc-scheme-period">${s.rate_amount > 0 ? formatPrice(s.rate_amount) + '/' + (s.rate_period === 'day' ? 'день' : s.rate_period === 'week' ? 'нед' : 'мес') : ''}${s.percent_services > 0 ? ' · ' + s.percent_services + '%' : ''}</div>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:16px;text-align:center;">
        <a href="#salary" class="btn-primary btn-sm">Управлять в разделе «Зарплата»</a>
      </div>
    `;
  }

  // ----- Wiring -----
  document.querySelectorAll('#mcTabs .mc-tab[data-mc-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      if (!b.classList.contains('disabled')) mcSwitchTab(b.dataset.mcTab);
    });
  });
  document.getElementById('mcClose')?.addEventListener('click', closeMasterCard);
  document.getElementById('mcBackdrop')?.addEventListener('click', (e) => {
    const backdrop = e.currentTarget;
    if (backdrop.dataset.justOpened) return; // игнорим случайный bubble в первые 300мс
    if (e.target === backdrop) closeMasterCard(); // только по самому backdrop, не bubble
  });
  document.getElementById('mcProfileForm')?.addEventListener('submit', mcSaveProfile);
  document.getElementById('mcProfileKeep')?.addEventListener('click', () => {
    document.getElementById('mcProfileDiscard').hidden = true;
  });
  document.getElementById('mcProfileDiscardConfirm')?.addEventListener('click', () => closeMasterCard(true));
  document.getElementById('mcDelete')?.addEventListener('click', mcDeleteMaster);
  document.querySelectorAll('.mc-status-btn').forEach((b) => {
    b.addEventListener('click', () => mcSetStatus(b.dataset.mcStatus === 'active'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const mod = document.getElementById('mcModal');
      if (mod && !mod.hidden) closeMasterCard();
    }
  });

  // ===== Inventory: Сменное списание + Инвентаризация =====
  let invShiftSession = null;
  let invShiftBusy = false;
  let invShiftResultSession = null;
  const isCurrentInvShift = (ctx) => !!ctx?.identity && ctx.identity === currentReceiptIdentity() && ctx.session === store.session;

  function resetShiftAfterAuthChange() {
    if (invShiftSession && !isCurrentInvShift(invShiftSession)) {
      invShiftBusy = false;
      document.querySelector('#invShiftForm button[type="submit"]').disabled = false;
      closeInvShiftModal();
    }
    if (invShiftResultSession && !isCurrentInvShift(invShiftResultSession)) {
      const result = document.getElementById('invShiftResult');
      result.hidden = true;
      result.textContent = '';
      invShiftResultSession = null;
    }
  }
  window.addEventListener('inventory-auth-change', resetShiftAfterAuthChange);
  window.addEventListener('storage', (e) => { if (!e.key || e.key === 'access_token' || e.key === 'auth_session') resetShiftAfterAuthChange(); });

  function invShiftRowHtml(idx) {
    const productOpts = '<option value="">— выберите —</option>'
      + cachedProducts.filter((p) => p.is_active && p.tracking_mode !== 'expense_only')
        .map((p) => `<option value="${p.id}" data-unit="${escapeHtml(p.unit)}">${escapeHtml(p.name)} (есть ${Number(p.stock_qty || 0)} ${escapeHtml(p.unit)})</option>`).join('');
    return `
      <div class="receipt-item" data-shift-idx="${idx}">
        <select class="shift-product" name="product_id"><div>${productOpts}</div></select>
        <input type="number" class="shift-qty" name="qty" min="0" step="any" placeholder="0" />
        <input type="text" class="shift-note" name="note" placeholder="Заметка (опц.)" style="flex:2"/>
        <button type="button" class="btn-ghost btn-xs shift-remove" aria-label="Убрать">×</button>
      </div>
    `;
  }

  function invShiftAddRow() {
    const list = document.getElementById('invShiftItems');
    if (!list) return;
    const idx = list.children.length;
    list.insertAdjacentHTML('beforeend', invShiftRowHtml(idx));
    // Восстановить опции у нового select (раз innerHTML с <div>опций даёт битый разметку — переделаем)
    const newRow = list.lastElementChild;
    const sel = newRow.querySelector('.shift-product');
    sel.innerHTML = '<option value="">— выберите —</option>'
      + cachedProducts.filter((p) => p.is_active && p.tracking_mode !== 'expense_only')
        .map((p) => `<option value="${p.id}" data-unit="${escapeHtml(p.unit)}">${escapeHtml(p.name)} (есть ${Number(p.stock_qty || 0)} ${escapeHtml(p.unit)})</option>`).join('');
    newRow.querySelector('.shift-remove').addEventListener('click', () => newRow.remove());
  }

  async function openInvShiftModal() {
    if (invShiftBusy || !store.access) return;
    const ctx = { session: store.session, identity: currentReceiptIdentity() };
    if (!cachedProducts.length) await loadProducts();
    if (!cachedMasters.length) await loadMasters();
    if (!isCurrentInvShift(ctx) || invShiftBusy) return;
    invShiftSession = ctx;
    document.getElementById('invShiftBackdrop').hidden = false;
    document.getElementById('invShiftModal').hidden = false;
    document.getElementById('invShiftDate').value = todayLocalISO();
    document.getElementById('invShiftNote').value = '';
    document.getElementById('invShiftItems').innerHTML = '';
    invShiftAddRow();
    // Master select
    const ms = document.getElementById('invShiftMaster');
    ms.innerHTML = '<option value="">— общая смена —</option>'
      + cachedMasters.filter((m) => m.is_active).map((m) =>
        `<option value="${m.id}">${escapeHtml(m.display_name || '—')}</option>`).join('');
    document.getElementById('invShiftError').hidden = true;
  }

  function closeInvShiftModal() {
    if (invShiftBusy) return;
    invShiftSession = null;
    document.getElementById('invShiftBackdrop').hidden = true;
    document.getElementById('invShiftModal').hidden = true;
  }

  async function submitInvShift(e) {
    e.preventDefault();
    const ctx = invShiftSession;
    if (invShiftBusy || !isCurrentInvShift(ctx)) return;
    const errEl = document.getElementById('invShiftError');
    errEl.hidden = true;
    const items = [];
    for (const row of document.querySelectorAll('#invShiftItems .receipt-item')) {
      const productId = row.querySelector('.shift-product').value;
      const inputQty = row.querySelector('.shift-qty').value;
      const qty = Number(inputQty);
      const note = row.querySelector('.shift-note').value.trim();
      if (!productId || !(qty > 0)) continue;
      if (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(inputQty) || !Number.isSafeInteger(Math.round(qty * 1000))) {
        errEl.hidden = false;
        errEl.textContent = 'Укажите количество обычным числом: не более трёх знаков после запятой.';
        return;
      }
      items.push({ product_id: productId, qty, note: note || undefined });
    }
    if (!items.length) {
      errEl.hidden = false; errEl.textContent = 'Добавьте хотя бы одну позицию с количеством > 0';
      return;
    }
    const masterId = document.getElementById('invShiftMaster').value || null;
    const amounts = items.map((item) => cachedProducts.find((p) => p.id === item.product_id));
    const submit = e.currentTarget.querySelector('button[type="submit"]');
    invShiftBusy = submit.disabled = true;
    let r;
    try {
      r = await apiCall('POST', '/api/inventory/stock/consumption', {
        items,
        master_id: masterId || undefined,
        consumed_at: document.getElementById('invShiftDate').value || undefined,
        shift_note: document.getElementById('invShiftNote').value.trim() || undefined,
      }, ctx.session);
    } finally {
      if (invShiftSession === ctx || invShiftSession === null) invShiftBusy = submit.disabled = false;
    }
    if (invShiftSession !== ctx || !isCurrentInvShift(ctx)) return;
    if (!r.ok) {
      errEl.hidden = false;
      errEl.textContent = r.status === 0
        ? 'Не удалось подтвердить списание. Перед повтором проверьте журнал движений.'
        : 'Ошибка: ' + (r.data?.error || r.status);
      return;
    }
    closeInvShiftModal();
    const outcome = document.getElementById('invShiftResult');
    const actual = r.data?.items;
    // Бэкенд подтверждает фактический расход, а не количество строк в форме.
    // Партии хранятся с точностью 0,001: сравниваем целые тысячные, чтобы не показать «не хватило 0».
    const toMilli = (qty) => Math.round(qty * 1000);
    const valid = Array.isArray(actual) && actual.length === items.length && actual.every((row, i) =>
      row?.product_id === items[i].product_id && Number.isFinite(row.consumed)
      && row.consumed >= 0 && toMilli(row.consumed) <= toMilli(items[i].qty));
    const fmtQty = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
    const lines = valid ? actual.map((row, i) => {
      const { name = 'Расходник', unit = 'шт' } = amounts[i] || {};
      const missing = (toMilli(items[i].qty) - toMilli(row.consumed)) / 1000;
      return `${name}: списано ${fmtQty.format(row.consumed)} из ${fmtQty.format(items[i].qty)} ${unit}`
        + (missing > 0 ? `, не хватило ${fmtQty.format(missing)} ${unit}` : '');
    }) : [];
    outcome.textContent = valid
      ? `${lines.join(' · ')}. Стоимость: ${formatPrice(r.data.total_cost || 0)}`
      : 'Не удалось подтвердить объём списания. Перед повтором проверьте журнал движений.';
    outcome.hidden = false;
    invShiftResultSession = ctx;
    await Promise.all([loadProducts(), loadMovements()]);
  }

  async function openInvCheckModal() {
    if (!cachedProducts.length) await loadProducts();
    document.getElementById('invCheckBackdrop').hidden = false;
    document.getElementById('invCheckModal').hidden = false;
    document.getElementById('invCheckDate').value = todayLocalISO();
    document.getElementById('invCheckNote').value = '';
    document.getElementById('invCheckError').hidden = true;
    // Render rows: только активные товары на складе
    const tbody = document.getElementById('invCheckRows');
    const products = cachedProducts.filter((p) => p.is_active && p.tracking_mode !== 'expense_only');
    if (!products.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty">Нет товаров для инвентаризации.</td></tr>';
      return;
    }
    tbody.innerHTML = products.map((p) => `
      <tr data-product-id="${p.id}" data-stock="${Number(p.stock_qty || 0)}">
        <td>${escapeHtml(p.name)} <span class="row-meta">${escapeHtml(p.unit)}</span></td>
        <td class="row-meta">${Number(p.stock_qty || 0)}</td>
        <td><input type="number" class="check-actual" min="0" step="any" placeholder="${Number(p.stock_qty || 0)}" /></td>
        <td class="check-variance">—</td>
      </tr>
    `).join('');
    // Live variance calc
    tbody.querySelectorAll('.check-actual').forEach((inp) => {
      inp.addEventListener('input', () => {
        const tr = inp.closest('tr');
        const stock = Number(tr.dataset.stock);
        const actual = parseFloat(inp.value);
        const cell = tr.querySelector('.check-variance');
        if (isNaN(actual)) { cell.textContent = '—'; cell.className = 'check-variance variance-zero'; return; }
        const v = actual - stock;
        cell.textContent = (v > 0 ? '+' : '') + v.toFixed(2);
        cell.className = 'check-variance ' + (Math.abs(v) < 0.001 ? 'variance-zero' : v > 0 ? 'variance-positive' : 'variance-negative');
      });
    });
  }

  function closeInvCheckModal() {
    document.getElementById('invCheckBackdrop').hidden = true;
    document.getElementById('invCheckModal').hidden = true;
  }

  async function submitInvCheck(e) {
    e.preventDefault();
    const errEl = document.getElementById('invCheckError');
    errEl.hidden = true;
    const items = [];
    document.querySelectorAll('#invCheckRows tr[data-product-id]').forEach((tr) => {
      const inp = tr.querySelector('.check-actual');
      const v = parseFloat(inp.value);
      if (!isNaN(v) && v >= 0) items.push({ product_id: tr.dataset.productId, actual_qty: v });
    });
    if (!items.length) {
      errEl.hidden = false; errEl.textContent = 'Введите факт хотя бы для одной позиции';
      return;
    }
    if (!confirm(`Применить инвентаризацию: ${items.length} позиций? Расхождения будут списаны/добавлены.`)) return;
    const r = await apiCall('POST', '/api/inventory/stock/inventory-check', {
      items,
      checked_at: document.getElementById('invCheckDate').value || undefined,
      note: document.getElementById('invCheckNote').value.trim() || undefined,
    });
    if (!r.ok) {
      errEl.hidden = false; errEl.textContent = 'Ошибка: ' + (r.data?.error || r.status);
      return;
    }
    closeInvCheckModal();
    await loadProducts();
    toast(`Инвентаризация применена. Изменено позиций: ${r.data.total_changes || 0}`);
  }

  // Wiring
  document.getElementById('invShiftWriteoffBtn')?.addEventListener('click', () => void openInvShiftModal());
  document.getElementById('invInventoryCheckBtn')?.addEventListener('click', () => void openInvCheckModal());
  document.getElementById('invShiftClose')?.addEventListener('click', closeInvShiftModal);
  document.getElementById('invShiftCancel')?.addEventListener('click', closeInvShiftModal);
  document.getElementById('invShiftBackdrop')?.addEventListener('click', closeInvShiftModal);
  document.getElementById('invShiftAddItem')?.addEventListener('click', invShiftAddRow);
  document.getElementById('invShiftForm')?.addEventListener('submit', submitInvShift);
  document.getElementById('invCheckClose')?.addEventListener('click', closeInvCheckModal);
  document.getElementById('invCheckCancel')?.addEventListener('click', closeInvCheckModal);
  document.getElementById('invCheckBackdrop')?.addEventListener('click', closeInvCheckModal);
  document.getElementById('invCheckForm')?.addEventListener('submit', submitInvCheck);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const sm = document.getElementById('invShiftModal'); if (sm && !sm.hidden) closeInvShiftModal();
    const cm = document.getElementById('invCheckModal'); if (cm && !cm.hidden) closeInvCheckModal();
  });

  // ===== ANALYTICS =====

  let analyticsPeriod = 'month';


  // ===== Today Dashboard =====
  let todayClockTimer = null;

  function startTodayClock() {
    const el = document.getElementById('todayClock');
    if (!el) return;
    const tick = () => {
      const now = new Date();
      el.textContent = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    tick();
    if (todayClockTimer) clearInterval(todayClockTimer);
    todayClockTimer = setInterval(tick, 1000);
  }

  async function loadTodayDashboard() {
    const today = todayLocalISO();

    // header
    const dayEl = document.getElementById('todayDayLabel');
    const dateEl = document.getElementById('todayDateFull');
    // Приветствие по имени вместо слова «Сегодня»: дата и так стоит строкой
    // выше, а обращение задаёт тон рабочего дня — так в макете.
    if (dayEl) {
      const h = new Date().getHours();
      const part = h < 6 ? 'Доброй ночи' : h < 12 ? 'Доброе утро'
        : h < 18 ? 'Добрый день' : 'Добрый вечер';
      const name = (store.user?.full_name || '').trim().split(/\s+/)[0] || '';
      dayEl.textContent = name ? `${part}, ${name}` : part;
    }
    if (dateEl) {
      dateEl.textContent = new Date(today + 'T12:00:00').toLocaleDateString('ru-RU', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });
    }
    startTodayClock();

    // fetch bookings for today
    let bookings = [];
    try {
      const r = await apiFetch(`/api/bookings?from=${today}&to=${today}&limit=200`);
      bookings = r.items || [];
    } catch { /* show empty state */ }

    // KPIs
    const total = bookings.length;
    const completed = bookings.filter((b) => b.status === 'completed').length;
    const active = bookings.filter((b) => b.status === 'pending' || b.status === 'confirmed').length;
    const canceled = bookings.filter((b) => b.status === 'canceled' || b.status === 'no_show').length;
    const revenue = bookings
      .filter((b) => b.status === 'completed')
      .reduce((s, b) => s + (b.total_price || 0), 0);

    const set = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val; };
    set('tdTotal', total);
    set('tdCompleted', completed);
    set('tdActive', active);
    set('tdCanceled', canceled);
    set('tdRevenue', formatPrice(revenue));

    // Timeline
    const tlEl = document.getElementById('todayTimeline');
    if (tlEl) {
      if (!bookings.length) {
        tlEl.innerHTML = '<div class="today-empty">Записей на сегодня нет</div>';
      } else {
        const STATUS_RU = { pending: 'Ожидает', confirmed: 'Подтверждена', completed: 'Выполнена', canceled: 'Отменена', no_show: 'Не пришёл' };
        const nowMs = Date.now();
        tlEl.innerHTML = bookings.map((b) => {
          const start = new Date(b.starts_at);
          const end = new Date(b.ends_at);
          const isActive = nowMs >= start.getTime() && nowMs < end.getTime() && b.status !== 'canceled' && b.status !== 'completed';
          const svcNames = (b.services || []).map((s) => s.service_name).join(', ');
          const masterName = b.master_name || '';
          return `<div class="today-bk status-${b.status}${isActive ? ' status-active' : ''}">
            <div class="today-bk-time">
              ${start.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
              <small>${end.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</small>
            </div>
            <div class="today-bk-info">
              <div class="today-bk-client">${escapeHtml(b.client_name || b.client_phone)}</div>
              ${masterName ? `<div class="today-bk-master">${escapeHtml(masterName)}</div>` : ''}
              <div class="today-bk-services">${escapeHtml(svcNames)}</div>
            </div>
            <div style="text-align:right">
              <div class="today-bk-price">${formatPrice(b.total_price)}</div>
              <div class="today-bk-status">${STATUS_RU[b.status] || b.status}</div>
            </div>
          </div>`;
        }).join('');
      }
    }

    // Masters load
    const mastersEl = document.getElementById('todayMasters');
    if (mastersEl) {
      const byMaster = {};
      for (const b of bookings) {
        if (b.status === 'canceled' || b.status === 'no_show') continue;
        const key = b.master_id || 'unknown';
        const name = b.master_name || b.master_id || 'Не назначен';
        if (!byMaster[key]) byMaster[key] = { name, count: 0 };
        byMaster[key].count++;
      }
      const entries = Object.values(byMaster).sort((a, b) => b.count - a.count);
      const maxCount = entries[0]?.count || 1;
      if (!entries.length) {
        mastersEl.innerHTML = '<div class="today-empty">Нет активных мастеров</div>';
      } else {
        mastersEl.innerHTML = entries.map((m) => {
          const pct = Math.round((m.count / maxCount) * 100);
          return `<div class="today-master-row">
            <div class="today-master-name">${escapeHtml(m.name)}</div>
            <div class="today-master-count">${m.count} зап.</div>
            <div class="today-master-bar-wrap"><div class="today-master-bar" style="width:${pct}%"></div></div>
          </div>`;
        }).join('');
      }
    }

    // Refresh button
    document.getElementById('todayRefreshBtn')?.addEventListener('click', () => loadTodayDashboard(), { once: true });
  }

  async function activateAnalyticsView() {
    await loadAnalytics();
  }

  let analyticsTab = 'overview';

  async function loadAnalytics() {
    const { from, to } = rollingRange(analyticsPeriod);
    if (analyticsTab === 'overview') {
      const [main, retention, reviews] = await Promise.all([
        apiCall('GET', `/api/bookings/analytics?from=${from}&to=${to}`),
        apiCall('GET', '/api/bookings/retention'),
        apiCall('GET', '/api/bookings/reviews'),
      ]);
      if (main.ok) {
        renderAnalyticsKpi(main.data.kpi);
        renderAnalyticsByDay(main.data.by_day);
        renderAnalyticsTopServices(main.data.top_services);
        renderAnalyticsByMaster(main.data.by_master);
      }
      if (retention.ok) renderRetention(retention.data);
      if (reviews.ok) renderReviews(reviews.data);
    } else if (analyticsTab === 'services') {
      const res = await apiCall('GET', `/api/bookings/analytics/services?from=${from}&to=${to}`);
      if (res.ok) renderAnServices(res.data.services);
    } else if (analyticsTab === 'retention') {
      const groupBy = document.getElementById('retGroupBy')?.value || 'category';
      const churn = document.getElementById('retChurnDays')?.value || '180';
      // Период не передаём: возвращаемость считается по всей истории, иначе
      // «вернулся» будет означать «вернулся в пределах выбранного месяца».
      const res = await apiCall(
        'GET',
        `/api/bookings/analytics/retention-by-service?group_by=${groupBy}&churn_days=${churn}`,
      );
      if (res.ok) renderAnRetention(res.data.items);
    } else if (analyticsTab === 'suspicious') {
      const res = await apiCall('GET', `/api/bookings/analytics/suspicious?from=${from}&to=${to}`);
      if (res.ok) renderAnSuspicious(res.data);
    } else if (analyticsTab === 'products') {
      const res = await apiCall('GET', `/api/inventory/stock/consumption-report?from=${from}&to=${to}`);
      if (res.ok) renderAnProducts(res.data.items);
    } else if (analyticsTab === 'topups') {
      const res = await apiCall('GET', `/api/clients/balance/topups-report?from=${from}&to=${to}`);
      if (res.ok) renderAnTopups(res.data);
    } else {
      const res = await apiCall('GET', `/api/bookings/analytics/masters?from=${from}&to=${to}`);
      if (res.ok) renderMastersReport(res.data.masters);
    }
  }

  function renderAnSuspicious(data) {
    const tbody = document.querySelector('#anSuspiciousTable tbody');
    const totalEl = document.getElementById('anSuspTotal');
    if (!tbody) return;
    const items = data?.items || [];
    if (totalEl) {
      const d = Number(data?.total_delta || 0);
      totalEl.textContent = items.length
        ? `Итого изменение: ${d > 0 ? '+' : ''}${formatPrice(d)}`
        : '';
      totalEl.className = 'susp-total' + (d < 0 ? ' is-minus' : d > 0 ? ' is-plus' : '');
    }
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Оплаченные записи за период не изменяли</td></tr>';
      return;
    }
    tbody.innerHTML = items.map((x) => {
      const when = new Date(x.created_at);
      const visit = new Date(x.starts_at);
      const delta = Number(x.delta || 0);
      return `
        <tr>
          <td>${when.toLocaleDateString('ru-RU')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}</td>
          <td>${escapeHtml(x.actor_name || 'Система')}<div class="muted" style="font-size:var(--fs-sm)">${escapeHtml(x.actor_role || '')}</div></td>
          <td>${visit.toLocaleDateString('ru-RU')}<div class="muted" style="font-size:var(--fs-sm)">${escapeHtml(x.master_name || '')}</div></td>
          <td>${escapeHtml(x.client_name || '—')}</td>
          <td style="text-align:right;">${formatPrice(x.was_due)}</td>
          <td style="text-align:right;">${formatPrice(x.now_due)}</td>
          <td style="text-align:right;font-weight:700;" class="${delta < 0 ? 'susp-minus' : delta > 0 ? 'susp-plus' : ''}">${delta > 0 ? '+' : ''}${formatPrice(delta)}</td>
        </tr>`;
    }).join('');
  }

  function renderAnRetention(items) {
    const tbody = document.querySelector('#anRetentionTable tbody');
    if (!tbody) return;
    if (!items || !items.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Нет завершённых записей — статистика появится после первых оформленных продаж</td></tr>';
      return;
    }
    // Цветовая шкала: возвращаемость ниже 30% — повод разобраться.
    const rateClass = (r) => (r >= 60 ? 'ret-good' : r >= 30 ? 'ret-mid' : 'ret-low');
    tbody.innerHTML = items.map((x) => `
      <tr>
        <td>${escapeHtml(x.group_name || '—')}</td>
        <td style="text-align:right;">${x.clients}</td>
        <td style="text-align:right;">${x.returned_clients}</td>
        <td style="text-align:right;"><span class="ret-badge ${rateClass(x.return_rate || 0)}">${(x.return_rate ?? 0).toFixed(1)}%</span></td>
        <td style="text-align:right;">${(x.avg_visits ?? 0).toFixed(1)}</td>
        <td style="text-align:right;">${x.avg_days_between != null ? Math.round(x.avg_days_between) : '—'}</td>
        <td style="text-align:right;">${x.churned_clients}</td>
        <td style="text-align:right;font-weight:600;">${formatPrice(x.revenue)}</td>
      </tr>`).join('');
  }

  document.getElementById('retGroupBy')?.addEventListener('change', () => void loadAnalytics());
  document.getElementById('retChurnDays')?.addEventListener('change', () => void loadAnalytics());

  function renderAnServices(services) {
    const tbody = document.querySelector('#anServicesTable tbody');
    if (!tbody) return;
    if (!services || !services.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="table-empty">Нет данных за период</td></tr>';
      return;
    }
    const totalRev = services.reduce((s, x) => s + (x.revenue || 0), 0);
    const totalCnt = services.reduce((s, x) => s + (x.count || 0), 0);
    tbody.innerHTML = services.map((s) => `
      <tr>
        <td>${escapeHtml(s.service_name || '—')}</td>
        <td style="text-align:right;">${s.count}</td>
        <td style="text-align:right;">${formatPrice(s.avg_price)}</td>
        <td style="text-align:right;font-weight:600;">${formatPrice(s.revenue)}</td>
      </tr>`).join('')
      + `<tr style="border-top:2px solid var(--border);font-weight:700;">
           <td>Итого</td><td style="text-align:right;">${totalCnt}</td><td></td>
           <td style="text-align:right;">${formatPrice(totalRev)}</td>
         </tr>`;
  }

  function renderAnProducts(items) {
    const tbody = document.querySelector('#anProductsTable tbody');
    if (!tbody) return;
    if (!items || !items.length) {
      tbody.innerHTML = '<tr><td colspan="3" class="table-empty">Расхода за период нет</td></tr>';
      return;
    }
    const totalCost = items.reduce((s, x) => s + (x.cost || 0), 0);
    tbody.innerHTML = items.map((p) => `
      <tr>
        <td>${escapeHtml(p.product_name || '—')}</td>
        <td style="text-align:right;">${(Number(p.qty) || 0).toLocaleString('ru-RU')} ${escapeHtml(p.unit || '')}</td>
        <td style="text-align:right;font-weight:600;">${formatPrice(p.cost)}</td>
      </tr>`).join('')
      + `<tr style="border-top:2px solid var(--border);font-weight:700;">
           <td>Итого</td><td></td><td style="text-align:right;">${formatPrice(totalCost)}</td>
         </tr>`;
  }

  function renderAnTopups(data) {
    const t = (data && data.totals) || { cash: 0, cashless: 0, total: 0, count: 0 };
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('anTopupsTotal', formatPrice(t.total));
    set('anTopupsCash', formatPrice(t.cash));
    set('anTopupsCashless', formatPrice(t.cashless));
    set('anTopupsCount', String(t.count || 0));
    const tbody = document.querySelector('#anTopupsTable tbody');
    if (!tbody) return;
    const days = (data && data.by_day) || [];
    if (!days.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="table-empty">Пополнений за период нет</td></tr>';
      return;
    }
    tbody.innerHTML = days.map((d) => `
      <tr>
        <td>${escapeHtml(String(d.day).slice(0, 10))}</td>
        <td style="text-align:right;">${formatPrice(d.cash)}</td>
        <td style="text-align:right;">${formatPrice(d.cashless)}</td>
        <td style="text-align:right;font-weight:600;">${formatPrice(d.total)}</td>
      </tr>`).join('')
      + `<tr style="border-top:2px solid var(--border);font-weight:700;">
           <td>Итого</td>
           <td style="text-align:right;">${formatPrice(t.cash)}</td>
           <td style="text-align:right;">${formatPrice(t.cashless)}</td>
           <td style="text-align:right;">${formatPrice(t.total)}</td>
         </tr>`;
  }

  function renderMastersReport(masters) {
    const tbody = document.getElementById('mastersTableBody');
    const emptyEl = document.getElementById('mastersEmpty');
    if (!masters || masters.length === 0) {
      tbody.innerHTML = '';
      emptyEl.style.display = '';
      return;
    }
    emptyEl.style.display = 'none';

    // Summary KPIs
    const totalVisits = masters.reduce((s, m) => s + (m.visits || 0), 0);
    const totalRevenue = masters.reduce((s, m) => s + (m.revenue || 0), 0);
    const totalClients = masters.reduce((s, m) => s + (m.unique_clients || 0), 0);
    const overallAvgCheck = totalVisits > 0 ? Math.round(totalRevenue / totalVisits) : 0;
    document.getElementById('mkpiVisits').textContent = totalVisits;
    document.getElementById('mkpiRevenue').textContent = formatPrice(totalRevenue);
    document.getElementById('mkpiAvgCheck').textContent = formatPrice(overallAvgCheck);
    document.getElementById('mkpiClients').textContent = totalClients;

    tbody.innerHTML = masters.map((m, idx) => {
      const name = m.master_name || 'Без имени';
      const rating = m.avg_rating ? `${m.avg_rating} ★` : '—';
      const ratingColor = m.avg_rating >= 4 ? '#22c55e' : m.avg_rating >= 3 ? '#eab308' : m.avg_rating ? '#dc2626' : '#9ca3af';
      const serviceRows = (m.services || []).slice(0, 8).map(s =>
        `<tr style="background:#f8fafc;">
           <td style="padding:6px 16px 6px 32px;color:#6b7280;font-size:13px;">— ${escapeHtml(s.service_name)}</td>
           <td style="padding:6px 16px;text-align:right;color:#6b7280;font-size:13px;">${s.count}</td>
           <td style="padding:6px 16px;text-align:right;color:#6b7280;font-size:13px;">${formatPrice(s.revenue)}</td>
           <td colspan="4"></td>
         </tr>`
      ).join('');
      const detailId = `mdetail-${idx}`;
      return `
        <tr style="border-top:1px solid #f3f4f6;cursor:pointer;" onclick="toggleMasterDetail('${detailId}')">
          <td style="padding:13px 16px;font-weight:600;color:#1a1a2e;">
            <span style="margin-right:6px;font-size:11px;color:#9ca3af;" id="${detailId}-arrow">▶</span>
            ${escapeHtml(name)}
          </td>
          <td style="padding:13px 16px;text-align:right;">${m.visits}</td>
          <td style="padding:13px 16px;text-align:right;font-weight:600;color:#93494b;">${formatPrice(m.revenue)}</td>
          <td style="padding:13px 16px;text-align:right;">${formatPrice(m.avg_check)}</td>
          <td style="padding:13px 16px;text-align:right;">${m.unique_clients}</td>
          <td style="padding:13px 16px;text-align:right;color:${ratingColor};font-weight:600;">${rating}</td>
          <td style="padding:13px 8px;text-align:center;color:#6b7280;font-size:13px;">${m.no_shows}/${m.cancels}</td>
        </tr>
        <tbody id="${detailId}" style="display:none;">${serviceRows}</tbody>
      `;
    }).join('');
  }

  window.toggleMasterDetail = function(id) {
    const el = document.getElementById(id);
    const arrow = document.getElementById(id + '-arrow');
    if (!el) return;
    const open = el.style.display !== 'none';
    el.style.display = open ? 'none' : '';
    if (arrow) arrow.textContent = open ? '▶' : '▼';
  };

  document.getElementById('analyticsPeriodPills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.period-pill');
    if (!pill) return;
    analyticsPeriod = pill.dataset.period;
    document.querySelectorAll('#analyticsPeriodPills .period-pill').forEach((p) =>
      p.classList.toggle('active', p === pill));
    void loadAnalytics();
  });

  document.getElementById('analyticsTabPills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.tab-pill');
    if (!pill) return;
    analyticsTab = pill.dataset.tab;
    document.querySelectorAll('#analyticsTabPills .tab-pill').forEach((p) =>
      p.classList.toggle('active', p === pill));
    ['overview', 'masters', 'services', 'retention', 'suspicious', 'products', 'topups'].forEach((t) => {
      const el = document.getElementById('anTab' + t.charAt(0).toUpperCase() + t.slice(1));
      if (el) el.style.display = analyticsTab === t ? '' : 'none';
    });
    void loadAnalytics();
  });

  function renderReviews({ items, stats }) {
    const listEl = document.getElementById('reviewsList');
    const emptyEl = document.getElementById('reviewsEmpty');
    const statsRow = document.getElementById('reviewsStatsRow');
    const avgBadge = document.getElementById('reviewsAvgBadge');

    if (stats && stats.total > 0) {
      statsRow.style.display = '';
      avgBadge.style.display = '';
      document.getElementById('rvStatTotal').textContent = stats.total;
      document.getElementById('rvStatAvg').textContent = stats.avg_rating ? `${stats.avg_rating} ★` : '—';
      document.getElementById('rvStatFive').textContent = stats.five_star;
      document.getElementById('rvStatLow').textContent = stats.low_star;
      avgBadge.textContent = `★ ${stats.avg_rating ?? '—'}`;
    }

    if (!items || items.length === 0) {
      listEl.innerHTML = '';
      emptyEl.style.display = '';
      return;
    }
    emptyEl.style.display = 'none';

    const STARS = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
    const starColor = (n) => n >= 4 ? '#22c55e' : n === 3 ? '#eab308' : '#dc2626';

    listEl.innerHTML = items.map((r, idx) => {
      const borderTop = idx > 0 ? 'border-top:1px solid #f3f4f6;' : '';
      const replied = r.reply
        ? `<div style="margin-top:8px;padding:8px 12px;background:#f5f3ff;border-radius:8px;font-size:13px;">
             <span style="color:#93494b;font-weight:600;">Ответ владельца:</span>
             <span style="color:#374151;"> ${escapeHtml(r.reply)}</span>
           </div>` : '';
      const replyBtn = !r.reply && (currentUser?.role === 'owner' || currentUser?.role === 'admin')
        ? `<button onclick="openReviewReply('${r.id}')" style="margin-top:8px;font-size:12px;color:#93494b;background:none;border:none;cursor:pointer;padding:0;">Ответить</button>`
        : '';
      return `
        <div style="padding:16px 20px;${borderTop}">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
            <span style="font-size:16px;color:${starColor(r.rating)};font-weight:700;">${STARS(r.rating)}</span>
            <span style="font-size:13px;font-weight:600;color:#1a1a2e;">${escapeHtml(r.client_name || 'Клиент')}</span>
            <span style="font-size:12px;color:#9ca3af;margin-left:auto;">${new Date(r.created_at).toLocaleDateString('ru-RU')}</span>
          </div>
          ${r.master_name ? `<div style="font-size:12px;color:#6b7280;margin-bottom:4px;">Мастер: ${escapeHtml(r.master_name)}</div>` : ''}
          ${r.comment ? `<div style="font-size:14px;color:#374151;">${escapeHtml(r.comment)}</div>` : ''}
          ${replied}
          ${replyBtn}
        </div>`;
    }).join('');
  }

  // Reply modal (inline)
  window.openReviewReply = function(reviewId) {
    const reply = prompt('Введите ответ клиенту:');
    if (!reply || !reply.trim()) return;
    apiCall('PATCH', `/api/bookings/reviews/${reviewId}/reply`, { reply: reply.trim() })
      .then(r => { if (r.ok) loadAnalytics(); });
  };

  function renderRetention({ summary, at_risk }) {
    if (!summary) return;
    const pct = (n) => `${n ?? 0}%`;
    document.getElementById('anReturnRate').textContent = pct(summary.return_rate);
    document.getElementById('anAvgVisits').textContent = summary.avg_visits ?? '—';
    document.getElementById('anTotalClients').textContent = summary.total ?? 0;

    const total = Number(summary.total) || 1;
    const funnel = [
      { label: '1 визит (разовые)', count: summary.one_time, cls: 'an-bar-fill--red' },
      { label: '2–3 визита', count: summary.two_three, cls: 'an-bar-fill--yellow' },
      { label: '4+ визитов (лояльные)', count: summary.loyal, cls: '' },
    ];
    document.getElementById('anFunnel').innerHTML = funnel.map(({ label, count, cls }) => {
      const n = Number(count) || 0;
      const pctW = Math.round((n / total) * 100);
      return `<div class="an-bar-row" title="${label}: ${n}">
        <div class="an-bar-label">${label}</div>
        <div class="an-bar-track"><div class="an-bar-fill ${cls}" style="width:${pctW}%"></div></div>
        <div class="an-bar-val">${n} <span style="color:var(--muted);font-size:11px;">(${pctW}%)</span></div>
      </div>`;
    }).join('');

    const list = document.getElementById('anAtRiskList');
    const countEl = document.getElementById('anAtRiskCount');
    if (countEl) countEl.textContent = String(summary.at_risk_30 ?? 0);
    if (!at_risk || !at_risk.length) {
      list.innerHTML = '<div class="empty" style="padding:16px;">Все клиенты активны</div>';
      return;
    }
    list.innerHTML = at_risk.map((c) => {
      const phone = c.client_phone || '';
      const days = c.days_since;
      const urgency = days >= 90 ? 'badge-red' : days >= 60 ? 'badge-yellow' : 'badge-gray';
      return `<div class="row-item" style="gap:10px;">
        <div style="flex:1">
          <div class="row-name">${escapeHtml(c.client_name || phone)}</div>
          <div class="row-meta">${phone} · ${c.visits} визитов</div>
        </div>
        <span class="badge ${urgency}">${days} дн. назад</span>
        ${phone ? `<a href="https://wa.me/${phone.replace(/\D/g,'')}" target="_blank" rel="noopener" class="btn-ghost btn-xs" style="flex-shrink:0;">WA</a>` : ''}
      </div>`;
    }).join('');
  }

  function renderAnalyticsKpi(kpi) {
    if (!kpi) return;
    const revenue = Number(kpi.revenue) || 0;
    const sales = Number(kpi.sales_count) || 0;
    document.getElementById('anKpiRevenue').textContent = formatPrice(revenue);
    document.getElementById('anKpiSales').textContent = sales;
    document.getElementById('anKpiAvg').textContent = sales ? formatPrice(revenue / sales) : '—';
    document.getElementById('anKpiStatus').textContent =
      `${kpi.active_count} / ${kpi.canceled_count} отмен`;
  }

  function renderAnalyticsByDay(rows) {
    const el = document.getElementById('anByDay');
    if (!rows || !rows.length) { el.innerHTML = '<div class="an-empty">Нет данных</div>'; return; }
    const maxRev = Math.max(...rows.map((r) => r.revenue), 1);
    el.innerHTML = rows.map((r) => {
      const pct = Math.round((r.revenue / maxRev) * 100);
      // День приходит строкой YYYY-MM-DD; берём первые 10 символов, чтобы
      // метка времени (если бэкенд отдал её) не превращалась в Invalid Date.
      const d = new Date(String(r.day).slice(0, 10) + 'T00:00:00');
      const label = `${d.getDate()} ${MONTHS_RU_SHORT[d.getMonth()]}`;
      return `<div class="an-bar-row" title="${label}: ${formatPrice(r.revenue)} (${r.sales} продаж)">
        <div class="an-bar-label">${label}</div>
        <div class="an-bar-track"><div class="an-bar-fill" style="width:${pct}%"></div></div>
        <div class="an-bar-val">${formatPrice(r.revenue)}</div>
      </div>`;
    }).join('');
  }

  function renderAnalyticsTopServices(rows) {
    const tbody = document.querySelector('#anTopServices tbody');
    if (!rows || !rows.length) {
      tbody.innerHTML = '<tr><td colspan="3" class="table-empty">Нет данных</td></tr>'; return;
    }
    tbody.innerHTML = rows.map((r) => `<tr>
      <td>${escapeHtml(r.service_name)}</td>
      <td class="text-right" style="color:var(--text-dim)">${r.bookings_count}×</td>
      <td class="text-right"><strong>${formatPrice(r.revenue)}</strong></td>
    </tr>`).join('');
  }

  function renderAnalyticsByMaster(rows) {
    const el = document.getElementById('anByMaster');
    if (!rows || !rows.length) { el.innerHTML = '<div class="an-empty">Нет данных</div>'; return; }
    const maxRev = Math.max(...rows.map((r) => r.revenue), 1);
    const masterMap = new Map(cachedMasters.map((m) => [m.id, m.display_name]));
    el.innerHTML = rows.map((r) => {
      const pct = Math.round((r.revenue / maxRev) * 100);
      const name = masterMap.get(r.master_id) || 'Неизвестный';
      return `<div class="an-master-row" title="${name}: ${formatPrice(r.revenue)}">
        <div class="an-master-name">${escapeHtml(name)}</div>
        <div class="an-bar-track" style="flex:1"><div class="an-bar-fill" style="width:${pct}%"></div></div>
        <div class="an-bar-val">${formatPrice(r.revenue)}</div>
      </div>`;
    }).join('');
  }

  // ===== SALES =====

  const PAYMENT_LABELS = { cash: 'Наличные', card: 'Карта', online: 'Онлайн', balance: 'С баланса' };

  let salesPeriod = 'today';
  let salesCurrentBookingId = null;
  let salesCurrentBookingPrice = 0;
  let salesCurrentClientId = null;
  let salesCurrentClientPhone = null;
  let salesCurrentBonusBalance = 0;


  async function activateSalesView() {
    await loadSales();
  }

  async function loadSales() {
    const { from, to } = rollingRange(salesPeriod);
    const { ok, data } = await apiCall('GET', `/api/bookings/sales?from=${from}&to=${to}`);
    if (!ok) return;
    renderSalesKpi(data.totals, data.items);
    renderSalesTable(data.items);
  }

  function renderSalesKpi(totals, items) {
    const revenue = totals?.revenue || 0;
    const count = totals?.count || 0;
    document.getElementById('salesKpiRevenue').textContent = formatPrice(revenue);
    document.getElementById('salesKpiCount').textContent = count;
    document.getElementById('salesKpiAvg').textContent = count ? formatPrice(revenue / count) : '—';
    const byCash   = items.filter((i) => i.payment_method === 'cash').reduce((a, i) => a + i.paid_amount, 0);
    const byCard   = items.filter((i) => i.payment_method === 'card').reduce((a, i) => a + i.paid_amount, 0);
    const byOnline = items.filter((i) => i.payment_method === 'online').reduce((a, i) => a + i.paid_amount, 0);
    document.getElementById('salesKpiMethods').textContent =
      `${formatPrice(byCash)} / ${formatPrice(byCard)} / ${formatPrice(byOnline)}`;
  }

  function renderSalesTable(items) {
    const tbody = document.getElementById('salesTableBody');
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Продаж за период нет</td></tr>';
      return;
    }
    tbody.innerHTML = items.map((s) => {
      const services = (s.services || []).map((sv) => escapeHtml(sv.service_name)).join(', ');
      const dt = new Date(s.completed_at);
      const dateStr = dt.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
      const timeStr = `${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`;
      const client = escapeHtml(s.client_name || s.client_phone || '—');
      const method = PAYMENT_LABELS[s.payment_method] || s.payment_method || '—';
      const discount = s.discount_pct > 0 ? `${s.discount_pct}%` : '—';
      return `<tr>
        <td style="white-space:nowrap">${dateStr} ${timeStr}</td>
        <td>${client}</td>
        <td style="color:var(--text-dim);font-size:13px">${services || '—'}</td>
        <td><span class="pill pill-${s.payment_method === 'cash' ? 'ok' : s.payment_method === 'card' ? 'info' : 'warn'}">${method}</span></td>
        <td class="text-right">${discount}</td>
        <td class="text-right"><strong>${formatPrice(s.paid_amount)}</strong></td>
      </tr>`;
    }).join('');
  }

  // ===== Sale modal (complete booking) =====
  let _saleModalRequest = 0;

  function requireBookingPaymentPermission() {
    if (canAcceptBookingPayment(decodeJwt(store.access))) return true;
    toast(BOOKING_PAYMENT_PERMISSION_MESSAGE);
    return false;
  }

  function updateSaleTotal() {
    const pct = Math.min(100, Math.max(0, Number(document.getElementById('saleDiscount')?.value) || 0));
    const afterDiscount = salesCurrentBookingPrice * (1 - pct / 100);
    const bonusSpend = Math.min(
      Number(els.saleBonusSpend?.value) || 0,
      salesCurrentBonusBalance,
      salesCurrentBookingPrice * (loadBonusSettings().max_spend_pct / 100),
    );
    const finalTotal = Math.max(0, afterDiscount - bonusSpend);
    document.getElementById('saleTotalDisplay').textContent = formatPrice(finalTotal);
    if (els.saleBonusHint && salesCurrentBonusBalance > 0) {
      const maxBonus = Math.floor(salesCurrentBookingPrice * loadBonusSettings().max_spend_pct / 100);
      els.saleBonusHint.textContent = `Доступно: ${formatPrice(salesCurrentBonusBalance)} · Макс. ${loadBonusSettings().max_spend_pct}% от чека = ${formatPrice(Math.min(maxBonus, salesCurrentBonusBalance))}`;
    }
  }

  async function openSaleModal(bookingId, bookingPrice, servicesHtml, clientId, clientPhone, discountAmount = 0) {
    if (!requireBookingPaymentPermission()) return;
    const request = ++_saleModalRequest;
    const identity = paymentIdentity();
    _saleIdentity = identity;
    _paySaleCtx = null;
    salesCurrentCouponId = null;
    salesCurrentCouponPromoCode = null;
    salesCurrentBookingId = bookingId;
    salesCurrentBookingPrice = bookingPrice;
    salesCurrentClientId = clientId || null;
    salesCurrentClientPhone = clientPhone || null;
    salesCurrentBonusBalance = 0;
    document.getElementById('saleModalServices').innerHTML = servicesHtml;
    // В окне оплаты показываем ту же скидку, что уже сохранена в записи.
    // Не округляем процент: для скидки в рублях это могло изменить чек на копейки.
    const discountInput = document.getElementById('saleDiscount');
    discountInput.step = 'any';
    discountInput.value = String(bookingPrice > 0
      ? Math.min(100, Math.max(0, Number(discountAmount) / bookingPrice * 100)) : 0);
    if (els.salePromoCode) els.salePromoCode.value = '';
    if (els.salePromoMsg) els.salePromoMsg.textContent = '';
    if (els.saleBonusSpend) els.saleBonusSpend.value = '0';
    // Hide bonus section by default, show if client has bonuses
    if (els.saleBonusSection) els.saleBonusSection.hidden = true;
    const bonusSettings = loadBonusSettings();
    if (bonusSettings.accrual_rate > 0 || bonusSettings.max_spend_pct > 0) {
      // Try to find client bonus balance
      let balance = 0;
      if (clientId) {
        const found = clientsState.items.find((c) => c.id === clientId);
        if (found) balance = Number(found.bonus_balance || 0);
      }
      if (!balance && clientPhone) {
        const r = await apiCall('GET', `/api/clients?search=${encodeURIComponent(clientPhone)}&limit=1`);
        if (request !== _saleModalRequest || identity !== paymentIdentity() || !requireBookingPaymentPermission()) return;
        if (r.ok && r.data?.items?.length) balance = Number(r.data.items[0].bonus_balance || 0);
        if (balance > 0 && !salesCurrentClientId) salesCurrentClientId = r.data.items[0].id;
      }
      salesCurrentBonusBalance = balance;
      if (balance > 0 && bonusSettings.max_spend_pct > 0) {
        if (els.saleBonusSection) els.saleBonusSection.hidden = false;
        if (els.saleBonusBalance) els.saleBonusBalance.textContent = formatPrice(balance) + ' бонусов';
      }
    }
    updateSaleTotal();
    document.getElementById('saleModalBackdrop').hidden = false;
    document.getElementById('saleModal').hidden = false;
  }

  function closeSaleModal() {
    ++_saleModalRequest;
    closePayModal();
    document.getElementById('saleModalBackdrop').hidden = true;
    document.getElementById('saleModal').hidden = true;
    salesCurrentBookingId = null;
    salesCurrentClientId = null;
    salesCurrentBonusBalance = 0;
  }

  document.getElementById('saleDiscount')?.addEventListener('input', updateSaleTotal);
  els.saleBonusSpend?.addEventListener('input', updateSaleTotal);

  // ── Шаг 2: оплата частями (как в DIKIDI) ─────────────────────────────
  // Шаг 1 собирает чек (скидка, промокод, бонусы), шаг 2 — способы оплаты:
  // часть картой, часть наличными, с баланса, сертификатом.
  let _payParts = [];
  let _payDue = 0;
  let _payClientBalance = 0;
  let _paySaleCtx = null;
  // Pending принадлежит операции, а не окну: close/reopen и новый шаг 2
  // не означают, что предыдущий POST уже завершился.
  const _payPendingOperations = new Map();
  let _saleIdentity = null;

  function paymentIdentity() {
    const claims = decodeJwt(store.access);
    return JSON.stringify([claims?.company_id ?? null, claims?.sub ?? store.user?.id ?? null]);
  }
  // Одноразовый индивидуальный купон, активированный в этой продаже
  let salesCurrentCouponId = null;
  let salesCurrentCouponPromoCode = null;

  const PAY_METHOD_RU = {
    cash: 'Наличные', card: 'Карта', online: 'QR-код',
    balance: 'С баланса', certificate: 'Сертификат',
  };

  document.getElementById('saleForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireBookingPaymentPermission()) return;
    if (!salesCurrentBookingId || _saleIdentity !== paymentIdentity()) return;
    const identity = _saleIdentity;
    const request = ++_saleModalRequest;
    const bookingId = salesCurrentBookingId;
    _paySaleCtx = null;
    const discountPct = Number(document.getElementById('saleDiscount').value) || 0;
    // Для купона в чек уходит код самой акции (KOD-XXXX сервер не знает)
    const promoCode = salesCurrentCouponPromoCode
      || els.salePromoCode?.value?.trim().toUpperCase() || undefined;
    const bonusSettings = loadBonusSettings();
    const bonusSpend = Math.round(Math.min(
      Number(els.saleBonusSpend?.value) || 0,
      salesCurrentBonusBalance,
      salesCurrentBookingPrice * (bonusSettings.max_spend_pct / 100),
    ) * 100) / 100;
    _payDue = Math.round(Math.max(0, salesCurrentBookingPrice * (1 - discountPct / 100) - bonusSpend) * 100) / 100;

    // Баланс клиента — лимит для способа «С баланса».
    _payClientBalance = 0;
    if (salesCurrentClientId) {
      const r = await apiCall('GET', `/api/clients/${salesCurrentClientId}`, null);
      if (request !== _saleModalRequest || identity !== paymentIdentity() || !requireBookingPaymentPermission()) return;
      if (r.ok && r.data) _payClientBalance = Number(r.data.balance || 0);
    }

    _paySaleCtx = { discountPct, promoCode, bonusSpend, bookingId, request, identity };
    _payParts = [];
    document.getElementById('payConfirm').textContent = 'Сохранить';
    renderPayParts();
    document.getElementById('payDue').textContent = formatPrice(_payDue);
    document.getElementById('payError').hidden = true;
    // Сертификат доступен только после проверки кода на шаге 1: иначе нечем
    // подтвердить номинал.
    const certTile = document.querySelector('#payTiles [data-method="certificate"]');
    if (certTile) {
      certTile.disabled = !_saleCertId;
      certTile.title = _saleCertId ? '' : 'Сначала проверьте код сертификата в форме продажи';
    }
    const balTile = document.querySelector('#payTiles [data-method="balance"]');
    if (balTile) {
      balTile.disabled = _payClientBalance <= 0;
      balTile.title = _payClientBalance > 0
        ? `На счету: ${formatPrice(_payClientBalance)}`
        : 'На лицевом счету клиента нет средств';
    }
    document.getElementById('salePayBackdrop').hidden = false;
    document.getElementById('salePayModal').hidden = false;
  });

  function payGivenSum() {
    return Math.round(_payParts.reduce((a, pp) => a + (Number(pp.amount) || 0), 0) * 100) / 100;
  }

  function renderPayParts() {
    const host = document.getElementById('payParts');
    if (!host) return;
    host.innerHTML = _payParts.map((pp, i) => `
      <div class="pay-part">
        <span class="pay-part-name">${PAY_METHOD_RU[pp.method]}</span>
        <input type="number" class="pay-part-amount" data-idx="${i}" min="0" step="1" value="${pp.amount}" />
        <button type="button" class="bk-svc-del" data-del="${i}" aria-label="Убрать способ">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M5 12h14" stroke-linecap="round"/></svg>
        </button>
      </div>`).join('');
    updatePaySummary();
  }

  function updatePaySummary() {
    const given = payGivenSum();
    const rest = Math.round((_payDue - given) * 100) / 100;
    document.getElementById('payGiven').textContent = formatPrice(given);
    const restEl = document.getElementById('payRest');
    if (restEl) {
      restEl.hidden = rest === 0;
      restEl.textContent = rest > 0 ? `Осталось внести: ${formatPrice(rest)}` : `Лишние: ${formatPrice(-rest)}`;
      restEl.classList.toggle('is-over', rest < 0);
    }
    // Лимиты источников: с баланса не больше баланса, сертификатом не больше номинала.
    const balPart = _payParts.filter((pp) => pp.method === 'balance').reduce((a, pp) => a + Number(pp.amount || 0), 0);
    const certPart = _payParts.filter((pp) => pp.method === 'certificate').reduce((a, pp) => a + Number(pp.amount || 0), 0);
    const err = document.getElementById('payError');
    let msg = '';
    if (balPart > _payClientBalance + 0.001) msg = `С баланса доступно только ${formatPrice(_payClientBalance)}`;
    if (certPart > _saleCertBalance + 0.001) msg = `На сертификате только ${formatPrice(_saleCertBalance)}`;
    if (err) { err.textContent = msg; err.hidden = !msg; }
    const btn = document.getElementById('payConfirm');
    if (btn) btn.disabled = !!msg || rest !== 0 || (_payDue > 0 && _payParts.length === 0);
  }

  document.getElementById('payTiles')?.addEventListener('click', (e) => {
    const tile = e.target.closest('.pay-tile');
    if (!tile || tile.disabled) return;
    const method = tile.dataset.method;
    const existing = _payParts.findIndex((pp) => pp.method === method);
    if (existing >= 0) {
      document.querySelector(`.pay-part-amount[data-idx="${existing}"]`)?.focus();
      return;
    }
    // Новая часть получает весь остаток — чаще всего платят одним способом,
    // а при разбивке сумму корректируют руками.
    const rest = Math.max(0, Math.round((_payDue - payGivenSum()) * 100) / 100);
    let amount = rest;
    if (method === 'balance') amount = Math.min(amount, _payClientBalance);
    if (method === 'certificate') amount = Math.min(amount, _saleCertBalance);
    _payParts.push({ method, amount });
    renderPayParts();
  });

  document.getElementById('payParts')?.addEventListener('input', (e) => {
    const inp = e.target.closest('.pay-part-amount');
    if (!inp) return;
    const part = _payParts[Number(inp.dataset.idx)];
    if (part) part.amount = Math.max(0, Number(inp.value) || 0);
    updatePaySummary();
  });

  document.getElementById('payParts')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del]');
    if (!btn) return;
    _payParts.splice(Number(btn.dataset.del), 1);
    renderPayParts();
  });

  function closePayModal() {
    document.getElementById('salePayBackdrop').hidden = true;
    document.getElementById('salePayModal').hidden = true;
  }
  document.getElementById('payClose')?.addEventListener('click', closePayModal);
  document.getElementById('payCancel')?.addEventListener('click', closePayModal);
  document.getElementById('salePayClose')?.addEventListener('click', closePayModal);

  document.getElementById('payConfirm')?.addEventListener('click', async () => {
    if (!requireBookingPaymentPermission()) return;
    if (!salesCurrentBookingId || !_paySaleCtx
      || _paySaleCtx.request !== _saleModalRequest || _paySaleCtx.bookingId !== salesCurrentBookingId
      || _paySaleCtx.identity !== paymentIdentity()) return;
    const request = _saleModalRequest;
    const identity = _paySaleCtx.identity;
    const operationKey = JSON.stringify([identity, salesCurrentBookingId]);
    if (_payPendingOperations.has(operationKey)) return;
    const operation = {};
    _payPendingOperations.set(operationKey, operation);
    const isCurrentRender = () => request === _saleModalRequest
      && identity === paymentIdentity() && canAcceptBookingPayment(decodeJwt(store.access));
    const bookingId = salesCurrentBookingId;
    const certId = _saleCertId;
    const couponId = salesCurrentCouponId;
    const btn = document.getElementById('payConfirm');
    btn.disabled = true; btn.textContent = 'Проводим…';

    const parts = _payParts.filter((pp) => Number(pp.amount) > 0)
      .map((pp) => ({ method: pp.method, amount: Math.round(Number(pp.amount) * 100) / 100 }));
    const { ok, data, status } = await apiCall('POST', `/api/bookings/${bookingId}/complete`, {
      payments: parts.length ? parts : undefined,
      payment_method: parts[0]?.method === 'certificate' ? 'cash' : (parts[0]?.method || 'cash'),
      discount_pct: _paySaleCtx.discountPct,
      ...(_paySaleCtx.promoCode ? { promo_code: _paySaleCtx.promoCode } : {}),
      bonus_spend: _paySaleCtx.bonusSpend,
      ...(parts.some((p) => p.method === 'certificate') && certId ? { certificate_id: certId } : {}),
      ...(couponId ? { coupon_id: couponId } : {}),
    });
    // Потерянный ответ/5xx не доказывает отсутствие записи на сервере.
    // Это только защита текущей страницы, не durable recovery или идемпотентность.
    const uncertain = !ok && (!status || status >= 500);
    if (!uncertain && _payPendingOperations.get(operationKey) === operation) _payPendingOperations.delete(operationKey);
    if (isCurrentRender()) { btn.disabled = uncertain; btn.textContent = 'Сохранить'; }
    if (!ok) {
      if (!isCurrentRender()) return;
      const err = document.getElementById('payError');
      err.textContent = data?.code === 'PAYMENT_PERMISSION_DENIED'
        ? BOOKING_PAYMENT_PERMISSION_MESSAGE
        : (data?.message || data?.error || 'Ошибка проведения оплаты');
      err.hidden = false;
      return;
    }

    // Нельзя продолжать старую операцию с токеном другого пользователя/компании.
    if (identity !== paymentIdentity() || !canAcceptBookingPayment(decodeJwt(store.access))) return;

    // Сертификат и одноразовый купон уже погашены сервером в транзакции продажи.
    // Поздний ответ принадлежит старому чеку, а не вновь открытому окну.
    if (!isCurrentRender()) return;
    if (couponId) {
      salesCurrentCouponId = null;
      salesCurrentCouponPromoCode = null;
    }
    // Бонусный баланс клиента обновляет сервер в той же транзакции.
    closePayModal();
    closeSaleModal();
    closeBookingModal();
    resetBookingForm();
    closeAddBookingModal();
    toast('Продажа проведена');
    void loadBookings();
    if (currentView === 'sales') void loadSales();
  });

  document.getElementById('saleModalClose')?.addEventListener('click', closeSaleModal);
  document.getElementById('saleModalCancel')?.addEventListener('click', closeSaleModal);
  document.getElementById('saleModalBackdrop')?.addEventListener('click', closeSaleModal);

  // Wire "Оформить продажу" button inside bk-modal
  document.getElementById('bkModalComplete')?.addEventListener('click', () => openSaleFor(_bkModalCurrent));

  function openSaleFor(b) {
    if (!requireBookingPaymentPermission()) return;
    if (!b || !['pending', 'confirmed'].includes(b.status)) return;
    const servicesHtml = (b.services || [])
      .map((s) => `<div>${escapeHtml(s.service_name)} — <strong>${formatPrice(s.price)}</strong></div>`)
      .join('') || '<div>Услуги не указаны</div>';
    void openSaleModal(b.id, b.total_price || 0, servicesHtml, b.client_id, b.client_phone, Number(b.discount_amount || 0));
  }

  // Sales period pills
  document.getElementById('salesPeriodPills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.period-pill');
    if (!pill) return;
    salesPeriod = pill.dataset.period;
    document.querySelectorAll('#salesPeriodPills .period-pill').forEach((p) =>
      p.classList.toggle('active', p === pill));
    void loadSales();
  });

  // ===== Promotion (promo codes) =====
  let cachedPromos = [];

  async function activatePromotionView() {
    await loadPromos();
  }

  async function loadPromos() {
    const { ok, data } = await apiCall('GET', '/api/bookings/promos');
    if (!ok) return;
    cachedPromos = data.items || [];
    renderPromos();
  }

  function renderPromos() {
    if (!els.promosCounter) return;
    els.promosCounter.textContent = String(cachedPromos.length);
    if (!cachedPromos.length) {
      els.promosList.innerHTML = '<div class="empty">Промокодов пока нет. Создайте первый!</div>';
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    els.promosList.innerHTML = cachedPromos.map((p) => {
      const expired = p.valid_to && p.valid_to < today;
      const notStarted = p.valid_from && p.valid_from > today;
      const exhausted = p.max_uses != null && p.used_count >= p.max_uses;
      const inactive = !p.is_active;
      const statusCls = (expired || notStarted || exhausted || inactive) ? 'pill-mute' : 'pill-ok';
      const statusLabel = inactive ? 'выкл' : expired ? 'истёк' : notStarted ? 'не начат' : exhausted ? 'исчерпан' : 'активен';
      const period = [p.valid_from, p.valid_to].filter(Boolean).join(' — ') || 'бессрочно';
      const uses = p.max_uses != null ? `${p.used_count}/${p.max_uses}` : p.used_count;
      const discount = p.discount_amount != null ? `${fmtMoney(p.discount_amount)} ₽` : `${p.discount_pct}%`;
      const funnel = p.coupons_issued
        ? ` &middot; ссылки: ${p.coupons_issued} / откр. ${p.coupons_opened} / тел. ${p.coupons_claimed} / исп. ${p.coupons_used}`
        : '';
      const views = p.page_opens
        ? ` &middot; открытий: ${p.page_opens} (${p.page_views} чел.)`
        : '';
      const svcScope = (p.service_ids || []).length ? ` &middot; услуг: ${p.service_ids.length}` : '';
      return `<div class="data-row promo-row" data-promo-id="${p.id}">
        <div class="promo-code-badge">${escapeHtml(p.code)}</div>
        <div class="promo-info">
          <div class="promo-name">${escapeHtml(p.name)}</div>
          <div class="promo-meta">${period} &middot; использований: ${uses}${svcScope}${views}${funnel}</div>
        </div>
        <div class="promo-discount">−${discount}</div>
        <span class="pill ${statusCls}">${statusLabel}</span>
        <button class="btn-ghost btn-sm promo-edit-btn" data-id="${p.id}">Изменить</button>
      </div>`;
    }).join('');
    els.promosList.querySelectorAll('.promo-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => openPromoModal(btn.dataset.id));
    });
  }

  // Тип скидки: сумма в ₽ (купон) или процент
  function applyPromoDiscountType(type) {
    const isAmount = type === 'amount';
    const typeSel = document.getElementById('promoDiscountType');
    const label = document.getElementById('promoDiscountLabel');
    if (typeSel) typeSel.value = type;
    if (label) label.textContent = isAmount ? 'Скидка, ₽' : 'Скидка, %';
    els.promoDiscount.max = isAmount ? '' : '100';
    els.promoDiscount.step = isAmount ? '1' : '0.5';
    els.promoDiscount.placeholder = isAmount ? '1000' : '10';
  }
  document.getElementById('promoDiscountType')?.addEventListener('change', (e) => {
    applyPromoDiscountType(e.target.value);
  });

  // Чеклист услуг акции (пусто = любая услуга)
  function renderPromoServices(selectedIds) {
    const box = document.getElementById('promoServicesBox');
    if (!box) return;
    const sel = new Set(selectedIds || []);
    const active = cachedServices.filter((s) => s.is_active);
    if (!active.length) {
      box.innerHTML = '<div class="muted" style="font-size:var(--fs-sm);">Услуги ещё не загружены</div>';
      return;
    }
    box.innerHTML = active.map((s) => `
      <label class="promo-svc-item">
        <input type="checkbox" class="promo-svc-check" value="${s.id}" ${sel.has(s.id) ? 'checked' : ''} />
        <span>${escapeHtml(s.name)}</span>
        <span class="promo-svc-price">${formatPrice(s.price)}</span>
      </label>`).join('');
  }

  function openPromoModal(id) {
    els.promoFormError.hidden = true;
    els.promoForm.reset();
    if (!cachedServices.length) void loadServices().then(() => {
      const p = id ? cachedPromos.find((x) => x.id === id) : null;
      renderPromoServices(p?.service_ids);
    });
    if (id) {
      const p = cachedPromos.find((x) => x.id === id);
      if (!p) return;
      els.promoModalTitle.textContent = 'Редактировать акцию';
      els.promoId.value = p.id;
      els.promoCode.value = p.code;
      els.promoName.value = p.name;
      applyPromoDiscountType(p.discount_amount != null ? 'amount' : 'percent');
      els.promoDiscount.value = p.discount_amount != null ? p.discount_amount : p.discount_pct;
      els.promoFrom.value = p.valid_from || '';
      els.promoTo.value = p.valid_to || '';
      els.promoMaxUses.value = p.max_uses ?? '';
      els.promoDelete.hidden = false;
      els.promoSubmit.textContent = 'Сохранить';
      renderPromoServices(p.service_ids);
      document.getElementById('promoCouponsBlock').hidden = false;
      document.getElementById('promoPageLink').value = `${location.origin}/promo/a/${p.public_token}`;
      const opens = p.page_opens || 0; const uniq = p.page_views || 0;
      document.getElementById('promoPageViews').textContent =
        `Открытий: ${opens} · уникальных посетителей: ${uniq}`
        + (opens > uniq ? ` (ссылку пересматривали ${opens - uniq} раз)` : '');
      void loadPromoAnalytics(p.id);
      void loadPromoCoupons(p.id);
    } else {
      els.promoModalTitle.textContent = 'Новая акция';
      els.promoId.value = '';
      els.promoDelete.hidden = true;
      els.promoSubmit.textContent = 'Создать';
      applyPromoDiscountType('amount');
      renderPromoServices([]);
      document.getElementById('promoCouponsBlock').hidden = true;
    }
    els.promoModalBackdrop.hidden = false;
    els.promoModal.hidden = false;
    setTimeout(() => els.promoCode.focus(), 50);
  }

  // ----- Индивидуальные купоны-ссылки -----
  const COUPON_STATUS = {
    issued: ['выдан', 'pill-mute'],
    opened: ['открыт', 'pill-warn'],
    claimed: ['оставил телефон', 'pill-ok'],
    used: ['использован', 'pill-ok'],
  };
  function couponLink(token) { return `${location.origin}/promo/${token}`; }

  async function loadPromoCoupons(promoId) {
    const listEl = document.getElementById('promoCouponsList');
    const statsEl = document.getElementById('promoCouponsStats');
    const r = await apiCall('GET', `/api/bookings/promos/${promoId}/coupons`);
    if (!r.ok) { listEl.innerHTML = '<div class="empty">Не удалось загрузить купоны</div>'; return; }
    const items = r.data?.items || [];
    const cnt = (st) => items.filter((c) => c.status === st).length;
    statsEl.textContent = items.length
      ? `Всего ${items.length} · не открыт ${cnt('issued')} · открыт ${cnt('opened')} · оставили телефон ${cnt('claimed')} · использовано ${cnt('used')}`
      : 'Ссылок пока нет — сгенерируйте первую партию.';
    listEl.innerHTML = items.map((c) => {
      const [label, cls] = COUPON_STATUS[c.status] || [c.status, 'pill-mute'];
      const who = c.client_name || c.client_phone
        ? `<span class="coupon-who">${escapeHtml([c.client_name, c.client_phone].filter(Boolean).join(' · '))}</span>`
        : (c.label ? `<span class="coupon-who muted">${escapeHtml(c.label)}</span>` : '');
      const useBtn = (c.status === 'claimed' || c.status === 'opened')
        ? `<button type="button" class="btn-ghost btn-xs coupon-use" data-cid="${c.id}">Погасить</button>` : '';
      const delBtn = (c.status === 'issued' || c.status === 'opened')
        ? `<button type="button" class="btn-ghost btn-xs coupon-del" data-cid="${c.id}" title="Удалить">×</button>` : '';
      return `<div class="coupon-row">
        <button type="button" class="btn-ghost btn-xs coupon-copy" data-token="${escapeHtml(c.token)}" title="Скопировать ссылку">🔗</button>
        <code class="coupon-token">…/${escapeHtml(c.token)}</code>
        <span class="pill ${cls}">${label}</span>
        ${who}
        <span class="coupon-actions">${useBtn}${delBtn}</span>
      </div>`;
    }).join('');
    listEl.querySelectorAll('.coupon-copy').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(couponLink(b.dataset.token)); toast('Ссылка скопирована'); }
      catch (_e) { toast(couponLink(b.dataset.token)); }
    }));
    listEl.querySelectorAll('.coupon-use').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Погасить купон (клиент воспользовался скидкой)?')) return;
      const r2 = await apiCall('POST', `/api/bookings/promos/coupons/${b.dataset.cid}/use`);
      if (r2.ok) { toast('Купон погашен'); await loadPromoCoupons(promoId); await loadPromos(); }
      else toast(r2.data?.error || 'Ошибка');
    }));
    listEl.querySelectorAll('.coupon-del').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Удалить купон-ссылку?')) return;
      const r2 = await apiCall('DELETE', `/api/bookings/promos/coupons/${b.dataset.cid}`);
      if (r2.ok) { await loadPromoCoupons(promoId); await loadPromos(); }
      else toast(r2.data?.error || 'Ошибка');
    }));
  }

  // Аналитика по конкретной акции: воронка + продажи и выручка
  async function loadPromoAnalytics(promoId) {
    const box = document.getElementById('promoAnalytics');
    if (!box) return;
    box.innerHTML = '<div class="muted" style="font-size:var(--fs-sm);">Загрузка…</div>';
    const r = await apiCall('GET', `/api/bookings/promos/${promoId}/analytics`);
    if (!r.ok) { box.innerHTML = '<div class="muted">Не удалось загрузить аналитику</div>'; return; }
    const a = r.data;
    const leadsBase = (a.page_views || 0) + (a.coupons_opened || 0);
    const convLead = leadsBase ? Math.round((a.leads / leadsBase) * 100) : 0;
    const convUse = a.leads ? Math.round((a.coupons_used / a.leads) * 100) : 0;
    const tile = (val, label, extra) => `
      <div class="promo-an-tile">
        <div class="promo-an-val">${val}</div>
        <div class="promo-an-label">${label}${extra ? `<span class="promo-an-extra">${extra}</span>` : ''}</div>
      </div>`;
    box.innerHTML = [
      tile(a.page_opens || 0, 'открытий страницы', `${a.page_views || 0} уникальных`),
      tile(a.leads || 0, 'оставили телефон', leadsBase ? `${convLead}% конверсия` : ''),
      tile(a.coupons_used || 0, 'купонов использовано', a.leads ? `${convUse}% от лидов` : ''),
      tile(a.sales_count || 0, 'продаж по акции'),
      tile(`${fmtMoney(a.sales_revenue || 0)} ₽`, 'выручка', a.sales_discount ? `скидок на ${fmtMoney(a.sales_discount)} ₽` : ''),
    ].join('');
  }

  // QR-код ссылки акции: рендер в canvas + скачивание PNG (для печати/сторис)
  document.getElementById('promoPageQrBtn')?.addEventListener('click', async () => {
    const wrap = document.getElementById('promoQrWrap');
    const link = document.getElementById('promoPageLink').value;
    if (!link) return;
    if (!wrap.hidden) { wrap.hidden = true; return; }
    const canvas = document.getElementById('promoQrCanvas');
    try {
      await QRCode.toCanvas(canvas, link, { width: 220, margin: 1, color: { dark: '#5e2b2d', light: '#ffffff' } });
      const dl = document.getElementById('promoQrDownload');
      dl.href = canvas.toDataURL('image/png');
      const p = cachedPromos.find((x) => x.id === els.promoId.value);
      dl.download = `qr-${(p?.code || 'promo').toLowerCase()}.png`;
      wrap.hidden = false;
    } catch (_e) { toast('Не удалось построить QR'); }
  });

  document.getElementById('promoPageLinkCopy')?.addEventListener('click', async () => {
    const link = document.getElementById('promoPageLink').value;
    if (!link) return;
    try { await navigator.clipboard.writeText(link); toast('Ссылка акции скопирована'); }
    catch (_e) { document.getElementById('promoPageLink').select(); toast('Скопируйте вручную'); }
  });

  document.getElementById('promoCouponsGenerate')?.addEventListener('click', async () => {
    const promoId = els.promoId.value.trim();
    if (!promoId) return;
    const count = parseInt(document.getElementById('promoCouponCount').value, 10) || 1;
    const label = document.getElementById('promoCouponLabel').value.trim() || null;
    const r = await apiCall('POST', `/api/bookings/promos/${promoId}/coupons`, { count, label });
    if (!r.ok) { toast(r.data?.error || 'Ошибка генерации'); return; }
    toast(`Создано ссылок: ${r.data.items.length}`);
    // Одну ссылку — сразу в буфер, удобно для единичной выдачи
    if (r.data.items.length === 1) {
      try { await navigator.clipboard.writeText(couponLink(r.data.items[0].token)); toast('Ссылка скопирована'); } catch (_e) { /* ignore */ }
    }
    await loadPromoCoupons(promoId);
    await loadPromos();
  });

  function closePromoModal() {
    els.promoModalBackdrop.hidden = true;
    els.promoModal.hidden = true;
  }

  async function submitPromoForm(e) {
    e.preventDefault();
    els.promoFormError.hidden = true;
    const id = els.promoId.value.trim();
    const isAmount = document.getElementById('promoDiscountType').value === 'amount';
    const discountVal = parseFloat(els.promoDiscount.value);
    const serviceIds = Array.from(document.querySelectorAll('#promoServicesBox .promo-svc-check'))
      .filter((cb) => cb.checked).map((cb) => cb.value);
    const body = {
      code: els.promoCode.value.trim().toUpperCase(),
      name: els.promoName.value.trim(),
      discount_pct: isAmount ? null : discountVal,
      discount_amount: isAmount ? discountVal : null,
      valid_from: els.promoFrom.value || null,
      valid_to: els.promoTo.value || null,
      max_uses: els.promoMaxUses.value ? parseInt(els.promoMaxUses.value, 10) : null,
      service_ids: serviceIds,
    };
    const res = id
      ? await apiCall('PATCH', `/api/bookings/promos/${id}`, body)
      : await apiCall('POST', '/api/bookings/promos', body);
    if (!res.ok) {
      const msg = res.data?.code === 'PROMO_CODE_EXISTS' ? 'Промокод с таким кодом уже существует'
                : res.data?.error || 'Ошибка сохранения';
      els.promoFormError.textContent = msg;
      els.promoFormError.hidden = false;
      return;
    }
    closePromoModal();
    await loadPromos();
  }

  async function deletePromo() {
    const id = els.promoId.value.trim();
    if (!id) return;
    if (!confirm('Удалить акцию вместе со всеми её ссылками и купонами?')) return;
    await apiCall('DELETE', `/api/bookings/promos/${id}`);
    closePromoModal();
    await loadPromos();
  }

  // Toggle promo in sale modal
  if (els.salePromoApply) {
    els.salePromoApply.addEventListener('click', async () => {
      const code = els.salePromoCode.value.trim().toUpperCase();
      const discountInput = document.getElementById('saleDiscount');
      if (!code || !discountInput) return;
      // Код с суффиксом (KOD-XXXX) — одноразовый индивидуальный купон
      if (/-[A-Z0-9_-]{4}$/i.test(code)) {
        const rc = await apiCall('GET', `/api/bookings/promos/coupon-check?code=${encodeURIComponent(code)}`);
        if (rc.ok) {
          const p = rc.data;
          salesCurrentCouponId = p.coupon_id;
          salesCurrentCouponPromoCode = p.code;
          const total = salesCurrentBookingPrice || 0;
          let pct;
          if (p.discount_amount != null) {
            if (!total) {
              els.salePromoMsg.style.color = 'var(--danger)';
              els.salePromoMsg.textContent = 'Сначала выберите услуги — купон на сумму считается от итога';
              salesCurrentCouponId = null; salesCurrentCouponPromoCode = null;
              return;
            }
            pct = Math.min(100, Math.round((p.discount_amount / total) * 10000) / 100);
          } else {
            pct = p.discount_pct;
          }
          discountInput.value = Math.max(parseFloat(discountInput.value) || 0, pct);
          els.salePromoMsg.style.color = 'var(--success, #16a34a)';
          els.salePromoMsg.textContent = `✓ Купон «${p.name}» активирован (одноразовый) — ${p.discount_amount != null ? `−${fmtMoney(p.discount_amount)} ₽` : `${p.discount_pct}%`}`;
          discountInput.dispatchEvent(new Event('input'));
          return;
        }
        const cmsg = rc.data?.code === 'COUPON_USED' ? 'Купон уже использован'
                   : rc.data?.code === 'COUPON_NOT_FOUND' ? 'Купон не найден'
                   : rc.data?.code === 'PROMO_EXPIRED' ? 'Срок купона истёк'
                   : rc.data?.code === 'PROMO_INACTIVE' ? 'Акция выключена'
                   : null;
        if (cmsg) {
          els.salePromoMsg.style.color = 'var(--danger)';
          els.salePromoMsg.textContent = cmsg;
          return;
        }
        // формат не купонный — пробуем как обычный промокод ниже
      }
      salesCurrentCouponId = null;
      salesCurrentCouponPromoCode = null;
      const res = await apiCall('GET', `/api/bookings/promos/check?code=${encodeURIComponent(code)}`);
      if (!res.ok) {
        const msg = res.data?.code === 'PROMO_NOT_FOUND' ? 'Промокод не найден'
                  : res.data?.code === 'PROMO_EXPIRED'   ? 'Промокод истёк'
                  : res.data?.code === 'PROMO_INACTIVE'  ? 'Промокод неактивен'
                  : res.data?.code === 'PROMO_EXHAUSTED' ? 'Лимит использований исчерпан'
                  : res.data?.code === 'PROMO_NOT_STARTED' ? 'Акция ещё не началась'
                  : 'Промокод недействителен';
        els.salePromoMsg.style.color = 'var(--danger)';
        els.salePromoMsg.textContent = msg;
        return;
      }
      const p = res.data;
      if (p.discount_amount != null) {
        // Купон суммой: переводим в % от стоимости записи в продаже
        const total = salesCurrentBookingPrice || 0;
        if (!total) {
          els.salePromoMsg.style.color = 'var(--danger)';
          els.salePromoMsg.textContent = 'Сначала выберите услуги — купон на сумму считается от итога';
          return;
        }
        const pct = Math.min(100, Math.round((p.discount_amount / total) * 10000) / 100);
        discountInput.value = Math.max(parseFloat(discountInput.value) || 0, pct);
        els.salePromoMsg.style.color = 'var(--success, #16a34a)';
        els.salePromoMsg.textContent = `✓ «${p.name}» — купон −${fmtMoney(p.discount_amount)} ₽ (${pct}%) применён`;
      } else {
        discountInput.value = Math.max(parseFloat(discountInput.value) || 0, p.discount_pct);
        els.salePromoMsg.style.color = 'var(--success, #16a34a)';
        els.salePromoMsg.textContent = `✓ «${p.name}» — скидка ${p.discount_pct}% применена`;
      }
      discountInput.dispatchEvent(new Event('input'));
    });
  }

  if (els.promoAddBtn) els.promoAddBtn?.addEventListener('click', () => openPromoModal(null));
  if (els.promoModalClose) els.promoModalClose.addEventListener('click', closePromoModal);
  if (els.promoModalBackdrop) els.promoModalBackdrop.addEventListener('click', closePromoModal);
  if (els.promoCancel) els.promoCancel.addEventListener('click', closePromoModal);
  if (els.promoDelete) els.promoDelete.addEventListener('click', deletePromo);
  if (els.promoForm) els.promoForm.addEventListener('submit', submitPromoForm);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.promoModal && !els.promoModal.hidden) closePromoModal();
  });

  // Also send promo_code when completing booking via sale modal
  // (handled inside submitSaleForm — need to pass salePromoCode.value)

  // ===== WhatsApp Settings Panel =====
  let waPollingTimer = null;

  async function loadWaStatus() {
    // Карточка WhatsApp есть в двух вкладках: «Уведомления» и
    // «Интеграции». Обновляем обе одним запросом — дублировать опрос
    // статуса на каждую нельзя, puppeteer-сеанс один.
    const slots = [
      {
        badge: document.getElementById('waStatusBadge'),
        qrWrap: document.getElementById('waQrWrap'),
        qrImg: document.getElementById('waQrImg'),
        readyMsg: document.getElementById('waReadyMsg'),
        testMode: document.getElementById('waTestMode'),
      },
      {
        badge: document.getElementById('waIntStatusBadge'),
        qrWrap: document.getElementById('waIntQrWrap'),
        qrImg: document.getElementById('waIntQrImg'),
        readyMsg: document.getElementById('waIntReadyMsg'),
        testMode: document.getElementById('waIntTestMode'),
      },
    ].filter((s) => s.badge);
    if (!slots.length) return;

    const apply = (fn) => slots.forEach(fn);

    const r = await apiCall('GET', '/api/whatsapp/status');
    if (!r.ok) {
      apply((s) => {
        s.badge.className = 'pill pill-danger';
        s.badge.textContent = 'Ошибка';
      });
      return;
    }
    const s0 = r.data;

    if (s0.test_mode) {
      apply((s) => {
        s.badge.className = 'pill pill-mute';
        s.badge.textContent = 'Тест-режим';
        if (s.qrWrap) s.qrWrap.hidden = true;
        if (s.readyMsg) s.readyMsg.hidden = true;
        if (s.testMode) s.testMode.hidden = false;
      });
      return;
    }

    if (s0.ready) {
      apply((s) => {
        s.badge.className = 'pill pill-success';
        s.badge.textContent = 'Подключён';
        if (s.qrWrap) s.qrWrap.hidden = true;
        if (s.readyMsg) s.readyMsg.hidden = false;
        if (s.testMode) s.testMode.hidden = true;
      });
      clearInterval(waPollingTimer);
      waPollingTimer = null;
      return;
    }

    apply((s) => {
      s.badge.className = 'pill pill-warn';
      s.badge.textContent = s0.status === 'qr_pending' ? 'Ожидание QR' : s0.status || 'Инициализация';
      if (s.readyMsg) s.readyMsg.hidden = true;
      if (s.testMode) s.testMode.hidden = true;
    });

    // fetch QR
    const qrRes = await apiCall('GET', '/api/whatsapp/qr');
    if (qrRes.ok) {
      const qd = qrRes.data;
      apply((s) => {
        if (qd.qr && s.qrWrap && s.qrImg) {
          s.qrImg.src = qd.qr;
          s.qrWrap.hidden = false;
        } else if (s.qrWrap) {
          s.qrWrap.hidden = true;
        }
      });
    }

    // start polling if not already
    if (!waPollingTimer) {
      waPollingTimer = setInterval(() => { void loadWaStatus(); }, 5000);
    }
  }

  // Обе копии карточки (Уведомления и Интеграции) управляют одним сеансом.
  ['waRefreshBtn', 'waIntRefreshBtn'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => { void loadWaStatus(); });
  });

  ['waRestartBtn', 'waIntRestartBtn'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', async () => {
      const btn = document.getElementById(id);
      if (btn) { btn.disabled = true; btn.textContent = 'Перезапуск…'; }
      try {
        await apiCall('POST', '/api/whatsapp/restart');
        clearInterval(waPollingTimer);
        waPollingTimer = null;
        await loadWaStatus();
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Перезапустить'; }
      }
    });
  });

  // load WA status when navigating to notifications tab
  // (selector fixed: разметка использует data-set-tab, не data-tab)
  document.querySelectorAll('[data-set-tab="notifications"]').forEach((btn) => {
    btn.addEventListener('click', () => { void loadWaStatus(); });
  });

  // ===== Messages / WhatsApp Broadcast =====
  const SEGMENT_LABELS = {
    sleeping: 'Спящие (3+ мес.)',
    missing:  'Пропавшие (6+ мес.)',
    regular:  'Постоянные',
    new:      'Новые',
    never:    'Не посещали',
    all:      'Все клиенты',
  };

  let _broadcastRecipients = []; // [{phone, name}]
  // Загруженное вложение: {media_id, kind, name}. Файл уходит на сервер сразу
  // при выборе, а не при отправке: видео на десятки мегабайт грузится заметное
  // время, и делать это в момент запуска рассылки — значит держать человека
  // перед замершей кнопкой.
  let _broadcastMedia = null;

  // Ограничение WhatsApp: 16 МБ на фото, 64 МБ на видео. Проверяем до
  // загрузки, чтобы не гонять зря большой файл по сети.
  const MEDIA_LIMITS = { image: 16 * 1024 * 1024, video: 64 * 1024 * 1024 };

  function resetBroadcastMedia() {
    _broadcastMedia = null;
    const input = document.getElementById('broadcastMediaInput');
    if (input) input.value = '';
    const nameEl = document.getElementById('broadcastMediaName');
    if (nameEl) nameEl.textContent = '';
    const wrap = document.getElementById('broadcastMediaPreviewWrap');
    if (wrap) wrap.hidden = true;
    const clearBtn = document.getElementById('broadcastMediaClearBtn');
    if (clearBtn) clearBtn.hidden = true;
    const btn = document.getElementById('broadcastMediaBtn');
    if (btn) { btn.disabled = false; btn.textContent = 'Прикрепить фото или видео'; }
  }

  async function onBroadcastMediaPicked(file) {
    if (!file) return;
    const kind = file.type.startsWith('video') ? 'video' : 'image';
    const nameEl = document.getElementById('broadcastMediaName');
    const btn = document.getElementById('broadcastMediaBtn');

    if (file.size > MEDIA_LIMITS[kind]) {
      toast(`Файл слишком большой: ${(file.size / 1048576).toFixed(1)} МБ, `
        + `предел WhatsApp — ${MEDIA_LIMITS[kind] / 1048576} МБ для ${kind === 'video' ? 'видео' : 'фото'}`);
      resetBroadcastMedia();
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Загрузка…'; }
    if (nameEl) nameEl.textContent = `${file.name} — загружается…`;

    const { ok, data } = await apiUpload('/api/whatsapp/upload', file);
    if (!ok) {
      toast(data?.message || data?.error || 'Не удалось загрузить файл');
      resetBroadcastMedia();
      return;
    }

    _broadcastMedia = { media_id: data.media_id, kind: data.kind, name: file.name };
    if (nameEl) nameEl.textContent = `${file.name} — ${(file.size / 1048576).toFixed(1)} МБ`;
    if (btn) { btn.disabled = false; btn.textContent = 'Заменить файл'; }
    const clearBtn = document.getElementById('broadcastMediaClearBtn');
    if (clearBtn) clearBtn.hidden = false;

    // Превью только для фото: кадр из видео пришлось бы тянуть через canvas,
    // а польза от него мала — имя файла уже видно.
    const wrap = document.getElementById('broadcastMediaPreviewWrap');
    const img = document.getElementById('broadcastMediaPreview');
    const hint = document.getElementById('broadcastMediaHint');
    if (wrap && img) {
      if (data.kind === 'image') {
        img.src = URL.createObjectURL(file);
        img.hidden = false;
      } else {
        img.hidden = true;
      }
      if (hint) {
        hint.textContent = data.kind === 'video'
          ? 'Видео: WhatsApp загружает файл заново в каждый чат — рассылка пойдёт значительно медленнее. '
            + 'Для акции обычно быстрее фото со ссылкой на видео в тексте.'
          : 'Текст сообщения уйдёт подписью к фото — одним сообщением.';
      }
      wrap.hidden = false;
    }
  }


  // Параметры фильтра по дате последнего визита. Пустые значения в запрос не
  // идут: пустая граница означает «не ограничивать», а не «с начала времён».
  function visitFilterParams() {
    if (!document.getElementById('broadcastByVisit')?.checked) return {};
    const from = document.getElementById('broadcastVisitFrom')?.value || '';
    const to = document.getElementById('broadcastVisitTo')?.value || '';
    return { from, to };
  }

  async function loadBroadcastSegment() {
    const seg = document.getElementById('broadcastSegment')?.value || 'sleeping';
    const countEl = document.getElementById('broadcastCount');
    if (countEl) countEl.textContent = '…';

    const { from, to } = visitFilterParams();
    if (from && to && from > to) {
      toast('Дата «с» позже даты «по»');
      if (countEl) countEl.textContent = '—';
      return;
    }
    // limit 5000 — сервер отдаёт столько же; при 2000 часть клиентов молча
    // не попадала бы в рассылку.
    const qs = new URLSearchParams({ segment: seg, limit: '5000' });
    if (from) qs.set('last_visit_from', from);
    if (to) qs.set('last_visit_to', to);

    const { ok, data } = await apiCall('GET', `/api/clients?${qs.toString()}`);
    if (!ok) { if (countEl) countEl.textContent = '?'; return; }

    const clients = data?.items || [];
    _broadcastRecipients = clients
      .filter((c) => c.phone)
      .map((c) => ({ phone: c.phone, name: (c.full_name || '').split(' ')[0] || 'клиент' }));

    if (countEl) countEl.textContent = String(_broadcastRecipients.length);
    // Сколько записей отсеялось из-за отсутствия телефона — иначе разница
    // между «в сегменте 120» и «получателей 84» выглядит потерей данных.
    const skipped = clients.length - _broadcastRecipients.length;
    if (skipped > 0) toast(`${skipped} клиентов без телефона — им рассылка не уйдёт`);
    updateBroadcastPreview();
    updateBroadcastEta();
  }

  function updateBroadcastPreview() {
    const msg = document.getElementById('broadcastMessage')?.value || '';
    const charEl = document.getElementById('broadcastCharCount');
    if (charEl) charEl.textContent = `${msg.length} символов`;

    const wrap = document.getElementById('broadcastPreviewWrap');
    const textEl = document.getElementById('broadcastPreviewText');
    if (!wrap || !textEl) return;
    if (!msg.trim() || _broadcastRecipients.length === 0) { wrap.hidden = true; return; }
    const first = _broadcastRecipients[0];
    textEl.textContent = msg.replace(/\{name\}/g, first?.name || 'клиент');
    wrap.hidden = false;
  }

  // Пресеты темпа. Подбор тут важнее, чем кажется: именно скорость отправки
  // по большой базе приводит к блокировке номера WhatsApp.
  const BROADCAST_PACE = {
    safe:   { daily_limit: 50,  min_delay_ms: 60_000, max_delay_ms: 180_000, batch_size: 10 },
    normal: { daily_limit: 200, min_delay_ms: 25_000, max_delay_ms: 75_000,  batch_size: 20 },
    fast:   { daily_limit: 400, min_delay_ms: 10_000, max_delay_ms: 30_000,  batch_size: 30 },
  };

  function currentPace() {
    const key = document.getElementById('broadcastPace')?.value || 'normal';
    return { key, ...BROADCAST_PACE[key] };
  }

  // Срок рассылки показываем до запуска: при безопасном темпе база в тысячи
  // номеров растягивается на недели, и узнавать это на второй день поздно.
  function updateBroadcastEta() {
    const el = document.getElementById('broadcastEta');
    if (!el) return;
    const p = currentPace();
    const n = _broadcastRecipients.length;
    if (!n) { el.textContent = 'Выберите получателей'; return; }
    const days = Math.ceil(n / p.daily_limit);
    const avgSec = Math.round((p.min_delay_ms + p.max_delay_ms) / 2000);
    el.textContent = `${n} получателей · ~${avgSec} с между сообщениями · `
      + (days > 1 ? `примерно ${days} дн. (по ${p.daily_limit} в сутки)` : 'уложится за день');
  }

  async function sendBroadcast() {
    const msg = document.getElementById('broadcastMessage')?.value?.trim();
    const segEl = document.getElementById('broadcastSegment');
    const seg = segEl?.value || 'sleeping';
    const btn = document.getElementById('broadcastSendBtn');
    const resultEl = document.getElementById('broadcastResult');
    const progressEl = document.getElementById('broadcastProgress');
    const progressBar = document.getElementById('broadcastProgressBar');
    const progressLabel = document.getElementById('broadcastProgressLabel');

    if (!msg) { toast('Напишите сообщение'); return; }
    if (_broadcastRecipients.length === 0) { toast('Нет клиентов в выбранном сегменте с номером телефона'); return; }

    const pace = currentPace();
    const days = Math.ceil(_broadcastRecipients.length / pace.daily_limit);
    // Видео грузится в каждый чат заново — предупреждаем до запуска, иначе
    // человек увидит это только по растянувшемуся на часы прогрессу.
    const videoWarn = (_broadcastMedia && _broadcastMedia.kind === 'video')
      ? ` Внимание: видео загружается в каждый чат заново — это добавит примерно `
        + `${Math.max(1, Math.round(_broadcastRecipients.length * 40 / 60))} мин.`
      : '';
    // Подтверждение — inline-панель, а не confirm(): во встроенном браузере
    // диалоги заблокированы и кнопка выглядит нерабочей.
    const agree = await confirmInline(btn,
      `Отправить ${_broadcastRecipients.length} клиентам (${SEGMENT_LABELS[seg] || seg})? `
      + (_broadcastMedia ? `С вложением (${_broadcastMedia.kind === 'video' ? 'видео' : 'фото'}). ` : '')
      + (days > 1
        ? `При выбранном темпе это займёт около ${days} дн. — рассылка идёт в фоне.`
        : 'Рассылка идёт в фоне, окно можно закрыть.')
      + videoWarn,
      'Запустить рассылку');
    if (!agree) return;

    if (btn) { btn.disabled = true; btn.textContent = 'Отправка…'; }
    if (resultEl) resultEl.hidden = true;
    if (progressEl) progressEl.hidden = false;
    if (progressBar) progressBar.style.width = '0%';
    if (progressLabel) progressLabel.textContent = `0 / ${_broadcastRecipients.length}`;

    const startedAt = new Date();
    try {
      const { ok, data, status } = await apiCall('POST', '/api/whatsapp/broadcast', {
        recipients: _broadcastRecipients,
        message: msg,
        pacing: pace,
        media_id: _broadcastMedia?.media_id || undefined,
      });

      if (!ok) {
        if (progressLabel) progressLabel.textContent = `Ошибка (${status})`;
        if (resultEl) {
          resultEl.hidden = false;
          resultEl.className = 'broadcast-result error';
          resultEl.textContent = data?.error || data?.message || `Ошибка сервера (${status})`;
        }
        if (btn) { btn.disabled = false; btn.textContent = 'Отправить рассылку'; }
        return;
      }

      // Сервер отвечает 202 «принято», а не «отправлено»: рассылка идёт в фоне
      // часами. Раньше этот ответ показывался как «Рассылка завершена», хотя
      // не ушло ещё ни одного сообщения.
      toast(`Рассылка запущена: ${data.total} получателей`);
      void pollBroadcast(seg, startedAt);
    } catch (e) {
      if (resultEl) { resultEl.hidden = false; resultEl.className = 'broadcast-result error'; resultEl.textContent = e.message; }
      if (btn) { btn.disabled = false; btn.textContent = 'Отправить рассылку'; }
    }
  }

  // Слежение за фоновой рассылкой: прогресс, причина долгой паузы и итог.
  let _broadcastPollTimer = null;

  async function pollBroadcast(seg, startedAt) {
    const btn = document.getElementById('broadcastSendBtn');
    const stopBtn = document.getElementById('broadcastStopBtn');
    const resultEl = document.getElementById('broadcastResult');
    const progressBar = document.getElementById('broadcastProgressBar');
    const progressLabel = document.getElementById('broadcastProgressLabel');
    if (stopBtn) stopBtn.hidden = false;

    const tick = async () => {
      const { ok, data } = await apiCall('GET', '/api/whatsapp/broadcast/status');
      if (!ok || !data) return;
      const done = (data.sent || 0) + (data.failed_count || 0);
      const total = data.total || 1;
      if (progressBar) progressBar.style.width = `${Math.round((done / total) * 100)}%`;
      if (progressLabel) {
        // Долгая пауза — штатное состояние: без подписи прогресс выглядит
        // зависшим на десятки минут, и рассылку начинают перезапускать.
        progressLabel.textContent = data.pause_reason
          ? `${done} / ${total} · ${data.pause_reason}`
          : `${done} / ${total}`;
      }

      if (data.running) return;

      clearInterval(_broadcastPollTimer);
      _broadcastPollTimer = null;
      if (stopBtn) stopBtn.hidden = true;
      if (btn) { btn.disabled = false; btn.textContent = 'Отправить рассылку'; }
      if (resultEl) {
        resultEl.hidden = false;
        const hasFail = (data.failed_count || 0) > 0;
        resultEl.className = `broadcast-result ${hasFail ? 'partial' : 'success'}`;
        resultEl.textContent = `Отправлено ${data.sent} из ${data.total}.`
          + (hasFail ? ` Не доставлено: ${data.failed_count}.` : '')
          + (data.stopped_reason ? ` ${data.stopped_reason}.` : '');
      }
      addBroadcastHistory(seg, data.total, data.sent, data.failed_count || 0, startedAt);
    };

    await tick();
    if (_broadcastPollTimer) clearInterval(_broadcastPollTimer);
    _broadcastPollTimer = setInterval(tick, 5000);
  }

  function addBroadcastHistory(seg, total, sent, failedCount, startedAt) {
    const histEl = document.getElementById('broadcastHistory');
    if (!histEl) return;
    const emptyEl = histEl.querySelector('.empty');
    if (emptyEl) emptyEl.remove();

    const timeStr = startedAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const dateStr = startedAt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const item = document.createElement('div');
    item.className = 'broadcast-hist-item';
    item.innerHTML = `
      <div class="broadcast-hist-head">
        <span class="broadcast-hist-seg">${escapeHtml(SEGMENT_LABELS[seg] || seg)}</span>
        <span class="broadcast-hist-time">${dateStr}, ${timeStr}</span>
      </div>
      <div class="broadcast-hist-stats">
        Отправлено: <b>${sent}</b> / ${total}
        ${failedCount > 0 ? `<span class="fail"> · Не доставлено: ${failedCount}</span>` : ''}
      </div>
    `;
    histEl.insertBefore(item, histEl.firstChild);
  }

  // Wire up events
  document.getElementById('broadcastSegment')?.addEventListener('change', () => { void loadBroadcastSegment(); });
  document.getElementById('broadcastMessage')?.addEventListener('input', updateBroadcastPreview);
  // Вложение: клик по кнопке открывает скрытый input, выбор файла сразу его
  // загружает.
  document.getElementById('broadcastMediaBtn')?.addEventListener('click', () => {
    document.getElementById('broadcastMediaInput')?.click();
  });
  document.getElementById('broadcastMediaInput')?.addEventListener('change', (e) => {
    onBroadcastMediaPicked(e.target.files?.[0]);
  });
  document.getElementById('broadcastMediaClearBtn')?.addEventListener('click', resetBroadcastMedia);
  document.getElementById('broadcastPreviewBtn')?.addEventListener('click', updateBroadcastPreview);
  document.getElementById('broadcastSendBtn')?.addEventListener('click', () => { void sendBroadcast(); });
  document.getElementById('broadcastPace')?.addEventListener('change', updateBroadcastEta);
  // Фильтр по дате последнего визита
  document.getElementById('broadcastByVisit')?.addEventListener('change', (e) => {
    const box = document.getElementById('broadcastVisitRange');
    if (box) box.hidden = !e.currentTarget.checked;
    void loadBroadcastSegment();
  });
  document.getElementById('broadcastVisitApply')?.addEventListener('click', () => { void loadBroadcastSegment(); });
  document.querySelectorAll('[data-visit-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      // Готовые диапазоны «был за последние N дней»: самый частый отбор для
      // акции, и набирать две даты руками каждый раз незачем.
      const n = Number(btn.dataset.visitQuick) || 30;
      const today = todayLocalISO();
      const fromEl = document.getElementById('broadcastVisitFrom');
      const toEl = document.getElementById('broadcastVisitTo');
      if (fromEl) fromEl.value = addDaysISO(today, -n);
      if (toEl) toEl.value = today;
      const chk = document.getElementById('broadcastByVisit');
      if (chk && !chk.checked) {
        chk.checked = true;
        const box = document.getElementById('broadcastVisitRange');
        if (box) box.hidden = false;
      }
      void loadBroadcastSegment();
    });
  });
  document.getElementById('broadcastStopBtn')?.addEventListener('click', async (e) => {
    const agree = await confirmInline(e.currentTarget,
      'Остановить рассылку? Уже отправленные сообщения не отзываются.', 'Остановить');
    if (!agree) return;
    const { ok } = await apiCall('POST', '/api/whatsapp/broadcast/stop', {});
    toast(ok ? 'Останавливаю рассылку…' : 'Не удалось остановить');
  });

  // Load WA status badge in messages view
  async function loadWaBroadcastStatus() {
    const badge = document.getElementById('waBroadcastStatusBadge');
    if (!badge) return;
    try {
      const r = await apiCall('GET', '/api/whatsapp/status');
      if (!r.ok) { badge.className = 'pill pill-danger'; badge.textContent = 'WA недоступен'; return; }
      const s = r.data;
      if (s.test_mode) { badge.className = 'pill pill-mute'; badge.textContent = 'Тест-режим'; }
      else if (s.ready) { badge.className = 'pill pill-success'; badge.textContent = 'WhatsApp подключён'; }
      else { badge.className = 'pill pill-warn'; badge.textContent = 'WA не подключён'; }
    } catch { badge.className = 'pill pill-danger'; badge.textContent = 'Ошибка'; }
  }

  // ===== Instagram Direct =====
  //
  // Переписка ведётся прямо из админки: список диалогов, лента и ответ.
  // Данные берутся из базы (instagram.threads/messages), а не со страницы
  // Instagram — чтение страницы занимает секунды и держит единственный
  // сеанс, который в это время не может ни отвечать, ни обходить диалоги.
  let _igThread = null;
  // Загруженный список диалогов целиком: строка поиска фильтрует его на
  // месте, поэтому исходный набор нужно держать отдельно от показанного.
  let _igAllThreads = [];
  let _igTimer = null;

  async function loadIgSession() {
    const badge = document.getElementById('igSessionBadge');
    if (!badge) return null;
    try {
      const r = await apiCall('GET', '/api/instagram/status');
      if (!r.ok) {
        // 404 от Kong означает, что сервис не поднят. Это не «сломалось»,
        // а штатное состояние до запуска контейнера, и подпись должна
        // говорить, что делать, а не показывать ошибку маршрутизации.
        badge.className = 'pill pill-mute';
        badge.textContent = r.status === 404
          ? 'сервис Instagram не запущен'
          : 'сервис недоступен';
        return null;
      }
      const s = r.data;
      // Официальный API главнее браузера: когда работает webhook, живая
      // сессия Chromium не нужна вовсе, и её состояние («нужен вход»)
      // вводило бы в заблуждение.
      if (s.webhook?.verify_token_set && s.webhook?.app_secret_set) {
        badge.className = 'pill pill-success';
        badge.textContent = s.webhook.autoreply
          ? 'через Instagram API, автоответ включён'
          : 'через Instagram API';
        return s;
      }
      // Чекпоинт и требование входа показываем отдельно от обычного «не
      // подключён»: они лечатся не перезапуском, а человеком в живом окне,
      // и администратор должен понимать, что именно от него требуется.
      if (s.status === 'checkpoint') {
        badge.className = 'pill pill-danger';
        badge.textContent = 'Instagram просит подтвердить вход — откройте окно';
      } else if (s.status === 'login_required') {
        badge.className = 'pill pill-warn';
        badge.textContent = 'нужен вход в аккаунт — откройте окно';
      } else if (s.test_mode) {
        badge.className = 'pill pill-mute';
        badge.textContent = 'тест-режим: отправка выключена';
      } else if (s.ready) {
        badge.className = 'pill pill-success';
        badge.textContent = s.account ? '@' + s.account : 'подключён';
      } else {
        badge.className = 'pill pill-warn';
        badge.textContent = 'сеанс поднимается…';
      }
      return s;
    } catch {
      badge.className = 'pill pill-danger';
      badge.textContent = 'ошибка связи';
      return null;
    }
  }

  async function loadIgThreads() {
    // Кнопка живого окна нужна только браузерному пути. При работе через
    // официальный API она открывает мёртвый iframe и показывает ошибку
    // маршрутизации Kong — скрываем, чтобы не предлагать неработающее.
    try {
      const st = await apiCall('GET', '/api/instagram/status');
      const viaApi = st.ok && st.data?.webhook?.verify_token_set && st.data?.webhook?.app_secret_set;
      const liveBtn = document.getElementById('igLiveToggle');
      if (liveBtn) liveBtn.hidden = !!viaApi || !st.ok;
    } catch { /* статус не обязателен для списка диалогов */ }
    return loadIgThreadsInner();
  }

  // Короткая давность как в Direct: «4 мин», «3 ч», «2 д», дальше — дата.
  function igAgo(iso) {
    const d = new Date(iso);
    const min = Math.round((Date.now() - d.getTime()) / 60000);
    if (min < 1) return 'сейчас';
    if (min < 60) return min + ' мин';
    if (min < 60 * 24) return Math.floor(min / 60) + ' ч';
    if (min < 60 * 24 * 7) return Math.floor(min / 1440) + ' д';
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  }

  const IG_AVA_COLORS = ['#c13584', '#5851db', '#e1306c', '#f77737', '#833ab4', '#405de6', '#fd1d1d'];
  function igAvatar(name, ring) {
    const n = String(name || '?');
    let h = 0;
    for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const color = IG_AVA_COLORS[h % IG_AVA_COLORS.length];
    return '<span class="ig-ava' + (ring ? ' is-ring' : '') + '" aria-hidden="true">'
      + '<span style="background:' + color + '">' + escapeHtml(n.replace(/^@/, '').charAt(0).toUpperCase()) + '</span></span>';
  }

  async function loadIgThreadsInner() {
    const box = document.getElementById('igThreads');
    if (!box) return;
    try {
      // Поиск уходит на сервер: диалогов 3000+, а на экран отдаётся сотня
      // последних. Фильтровать только загруженное — значит не находить
      // существующий диалог, который лежит на 215-м месте.
      const q = (document.getElementById('igThreadSearch')?.value || '').trim();
      const r = await apiCall('GET', '/api/instagram/threads' + (q ? '?q=' + encodeURIComponent(q) : ''));
      _igAllThreads = r.data || [];
      renderIgThreads();
    } catch (e) {
      box.innerHTML = '<div class="ig-empty">Не удалось загрузить: ' + escapeHtml(String(e.message || e)) + '</div>';
    }
  }

  /**
   * Отрисовать список диалогов.
   *
   * Отбор делает сервер (см. loadIgThreadsInner), здесь только разметка:
   * фильтровать второй раз на клиенте нельзя — совпадение могло найтись по
   * полю, которого нет в списке (например, по имени карточки клиента).
   */
  function renderIgThreads() {
    const box = document.getElementById('igThreads');
    if (!box) return;
    const q = (document.getElementById('igThreadSearch')?.value || '').trim();
    const items = _igAllThreads;
    if (!items.length) {
      box.innerHTML = '<div class="ig-empty">'
        + (q ? 'По запросу ничего не найдено' : 'Диалогов пока нет') + '</div>';
      return;
    }
    box.innerHTML = items.map((t) => {
        const name = t.client_name || t.full_name || t.username || 'без имени';
        const nick = t.username ? '@' + t.username : '';
        const when = t.last_at ? igAgo(t.last_at) : '';
        // Непривязанный диалог помечаем: без карточки клиента переписка не
        // попадёт в историю клиента и потеряется при следующем визите.
        const unlinked = t.client_id ? '' : '<span class="ig-tag">без карточки</span>';
        const draft = t.ai_draft ? '<span class="ig-tag ig-tag--draft">черновик ИИ</span>' : '';
        const unread = Number(t.unread) > 0;
        // Как в Direct: непрочитанный диалог — жирным, с кольцом вокруг
        // аватарки и синей точкой. Аватарку из Instagram не грузим: CSP
        // админки не пускает внешние картинки, поэтому — инициал на цвете.
        return '<div class="ig-thread' + (t.thread_id === _igThread ? ' is-active' : '') + (unread ? ' is-unread' : '') + '"'
          + ' data-id="' + escapeHtml(t.thread_id) + '" data-name="' + escapeHtml(name) + '" data-nick="' + escapeHtml(nick) + '">'
          + igAvatar(name, unread)
          + '<div class="ig-thread-main">'
          + '<div class="ig-thread-top"><b>' + escapeHtml(name) + '</b>' + unlinked + draft + '</div>'
          + '<div class="ig-thread-last"><span>' + escapeHtml((t.last_body || nick).slice(0, 80)) + '</span>'
          + (when ? '<span>· ' + escapeHtml(when) + '</span>' : '') + '</div>'
          + '</div>'
          + (unread ? '<span class="ig-thread-dot" aria-label="непрочитано"></span>' : '<span></span>')
          + '</div>';
    }).join('');
    box.querySelectorAll('.ig-thread').forEach((el) => {
      el.addEventListener('click', () => void openIgThread(el.dataset.id));
    });
  }

  // Запрос уходит на сервер, поэтому не на каждую букву: ждём паузу в
  // наборе. Без задержки «madina» — это шесть запросов подряд, и ответы
  // могут прийти не в том порядке, в каком отправлены.
  let _igSearchTimer = null;
  document.getElementById('igThreadSearch')?.addEventListener('input', () => {
    clearTimeout(_igSearchTimer);
    _igSearchTimer = setTimeout(() => void loadIgThreadsInner(), 300);
  });

  // Высота ленты меняется и после ответа: появляются черновик, фото и метаданные видео.
  const igList = document.getElementById('igChatList');
  let igFollow = true;
  let igParts = [];
  function resetIgList() {
    igParts = [];
    igResize.disconnect();
    igList.querySelectorAll('[data-media][src]').forEach(el => URL.revokeObjectURL(el.src));
  }
  igList?.addEventListener('scroll', () => {
    igFollow = igList.scrollHeight - igList.scrollTop - igList.clientHeight <= 2;
  });
  const igResize = new ResizeObserver(() => {
    if (igFollow) igList.scrollTop = igList.scrollHeight;
  });

  function renderIgParts(list, parts) {
    if (parts.length === igParts.length && parts.every((html, i) => html === igParts[i])) return;
    // При сдвиге окна сохраняем и сами медиа, и положение первой видимой строки.
    const keep = new Set(parts);
    const rows = Array.from(list.children);
    const top = list.getBoundingClientRect().top;
    const anchor = !igFollow && rows.find((row, i) => keep.has(igParts[i]) && row.getBoundingClientRect().bottom > top);
    const before = anchor && anchor.getBoundingClientRect().top;
    const existing = new Map();
    rows.forEach((row, i) => {
      const html = igParts[i];
      if (keep.has(html) && !existing.has(html)) {
        existing.set(html, row);
        return;
      }
      const media = row.querySelector('[data-media]');
      if (media) {
        igResize.unobserve(media.parentElement);
        if (media.src) URL.revokeObjectURL(media.src);
      }
      row.remove();
    });
    igResize.observe(list);
    const fresh = [];
    parts.forEach((html, i) => {
      const row = existing.get(html);
      const next = list.children[i] || null;
      if (row) {
        existing.delete(html);
        if (row !== next) list.insertBefore(row, next);
      } else {
        if (next) next.insertAdjacentHTML('beforebegin', html);
        else list.insertAdjacentHTML('beforeend', html);
        fresh.push(list.children[i]);
      }
    });
    igParts = parts;
    if (anchor?.isConnected) list.scrollTop += anchor.getBoundingClientRect().top - before;
    void igLoadMedia(fresh);
  }

  let igRequest = 0;
  let igLoading = false;
  async function openIgThread(threadId) {
    _igThread = threadId;
    document.querySelectorAll('.ig-thread').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.id === threadId);
    });
    document.getElementById('igDraft').hidden = true;
    // Пока диалог открыт — подтягиваем новые сообщения. Читаем из базы,
    // поэтому опрос дешёвый и сеанс Instagram не трогает.
    if (_igTimer) clearInterval(_igTimer);
    _igTimer = setInterval(() => void loadIgMessages(true), 7000);
    await loadIgMessages();
  }

  async function loadIgMessages(silent = false) {
    const list = document.getElementById('igChatList');
    const head = document.getElementById('igChatHead');
    if (!list || !_igThread || (silent && igLoading)) return;
    // Даже при A → B → A ответ первого открытия уже не относится к текущей ленте.
    const request = ++igRequest;
    igLoading = true;
    if (!silent) {
      resetIgList();
      list.innerHTML = '<div class="ig-empty">Загрузка…</div>';
    }
    try {
      const r = await apiCall('GET', '/api/instagram/threads/' + encodeURIComponent(_igThread) + '/messages');
      if (request !== igRequest) return;
      const items = r.data || [];
      // Автообновление не должно дёргать администратора вниз, если он
      // отлистал переписку вверх.
      if (!silent) igFollow = true;
      if (!r.ok || !Array.isArray(items)) throw new Error('Ошибка загрузки переписки');
      if (!items.length) {
        resetIgList();
        list.innerHTML = '<div class="ig-empty">Сообщений нет</div>';
      } else {
        let lastDay = '';
        const parts = [];
        for (const m of items) {
          const dt = m.sent_at ? new Date(m.sent_at) : null;
          const day = dt ? dt.toLocaleDateString('ru-RU') : '';
          if (day && day !== lastDay) {
            parts.push('<div class="ig-day">' + escapeHtml(day) + '</div>');
            lastDay = day;
          }
          const out = m.from_me;
          // За аккаунтом работают посменно: у исходящих показываем, кто
          // ответил. У автоответов подписи нет — там остаётся «Мы».
          const who = out ? (m.author_name ? escapeHtml(m.author_name) : 'Мы') : 'Клиент';
          const time = dt ? dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
          // Картинку показываем прямо в переписке, а не значком «Вложение»:
          // администратору нужно увидеть присланное фото зоны, не открывая
          // Instagram. Ссылка ведёт на наш сервис (файл на диске), поэтому
          // работает и через месяцы — ссылки Meta живут часы.
          //
          // Сам src подставляется позже, через fetch с токеном: браузер не
          // добавляет заголовок Authorization к <img>/<video>, и прямая
          // ссылка возвращала бы 401 — картинка выглядела как битая.
          const mediaUrl = m.has_media ? `/api/instagram/media/${encodeURIComponent(m.ig_id)}` : null;
          const isImage = mediaUrl && (!m.media_mime || /^image\//.test(m.media_mime));
          const isVideo = mediaUrl && /^video\//.test(m.media_mime || '');
          let mediaHtml = '';
          if (isImage) {
            mediaHtml = `<img class="ig-msg-pic" data-media="${escapeHtml(mediaUrl)}" alt="Вложение">
              <a class="ig-msg-save" data-save="${escapeHtml(mediaUrl)}" href="#">Сохранить</a>`;
          } else if (isVideo) {
            mediaHtml = `<video class="ig-msg-pic" data-media="${escapeHtml(mediaUrl)}" controls preload="metadata"></video>
              <a class="ig-msg-save" data-save="${escapeHtml(mediaUrl)}" href="#">Сохранить</a>`;
          } else if (mediaUrl) {
            // Голосовые и файлы: проигрывателя не рисуем, но скачать даём.
            mediaHtml = `<a class="ig-msg-save" data-save="${escapeHtml(mediaUrl)}" href="#">Скачать вложение</a>`;
          }

          const text = escapeHtml(m.body || '');
          const body = mediaHtml
            ? mediaHtml + (text ? `<div style="margin-top:6px;">${text}</div>` : '')
            : (text
              // Вложение есть, но файла нет: сообщение пришло до того, как
              // сервис научился их скачивать, либо ссылка Meta уже протухла.
              || (m.msg_type === 'media' || m.msg_type === 'voice'
                ? '<span class="ig-msg-empty">вложение не сохранено — откройте в Instagram</span>'
                // Пустое сообщение без вложения — это стикер, реакция или
                // «поделиться постом»: API Instagram отдаёт их без текста, и
                // без подписи в ленте оставался пустой серый пузырь.
                : '<span class="ig-msg-empty">стикер, реакция или пост — откройте в Instagram</span>'));
          // Подпись — под пузырём, как «Просмотрено» в Direct: кто из
          // администраторов ответил и во сколько.
          parts.push('<div data-ig-id="' + escapeHtml(String(m.ig_id ?? m.id ?? '')) + '" class="ig-msg' + (out ? ' ig-msg--out' : ' ig-msg--in') + '">'
            + '<div class="ig-msg-body">' + body + '</div>'
            + '<div class="ig-msg-time">' + (out ? who + ' · ' : '') + time + '</div></div>');
        }
        renderIgParts(list, parts);

      }
      if (head && !silent) {
        const el = document.querySelector('.ig-thread.is-active');
        const name = el?.dataset.name || 'Диалог';
        const nick = el?.dataset.nick || '';
        head.innerHTML = igAvatar(name, false)
          + '<div>' + escapeHtml(name) + (nick ? '<small>' + escapeHtml(nick) + '</small>' : '') + '</div>';
      }
      if (igFollow) list.scrollTop = list.scrollHeight;
      await loadIgDraft();
    } catch (e) {
      if (silent || request !== igRequest) return;
      list.innerHTML = '<div class="ig-empty">Не удалось загрузить: ' + escapeHtml(String(e.message || e)) + '</div>';
    } finally {
      if (request === igRequest) igLoading = false;
    }
  }

  // Черновик ИИ для текущего диалога. Берём из списка диалогов, а не
  // отдельным запросом: он уже приходит вместе с ними.
  async function loadIgDraft(request = igRequest) {
    const box = document.getElementById('igDraft');
    const text = document.getElementById('igDraftText');
    const safe = document.getElementById('igDraftSafe');
    if (!box || !text) return;
    try {
      const r = await apiCall('GET', '/api/instagram/drafts');
      if (request !== igRequest) return;
      const d = (r.data || []).find((x) => x.thread_id === _igThread);
      if (!d?.ai_draft) { box.hidden = true; return; }
      box.hidden = false;
      text.value = d.ai_draft;
      if (safe) {
        // Показываем вердикт классификатора: администратор должен видеть,
        // что по этой теме автоматика отвечать сама не бралась.
        safe.className = 'pill ' + (d.ai_safe ? 'pill-success' : 'pill-warn');
        safe.textContent = d.ai_safe ? 'простой вопрос' : 'нужен администратор';
      }
    } catch { if (request === igRequest) box.hidden = true; }
  }

  async function sendIg(message, fromDraft = false) {
    const status = document.getElementById('igChatStatus');
    const text = String(message || '').trim();
    if (!text || !_igThread) return;
    const setErr = (why) => {
      // Причину показываем в окне, а не только тостом: тост легко пропустить,
      // и тогда нажатие выглядит как «ничего не произошло».
      if (status) { status.textContent = 'Не отправлено: ' + why; status.className = 'ig-chat-status is-warn'; }
      toast('Не отправлено: ' + why);
    };
    try {
      const url = fromDraft
        ? '/api/instagram/threads/' + encodeURIComponent(_igThread) + '/draft/send'
        : '/api/instagram/send';
      const body = fromDraft ? { message: text } : { thread_id: _igThread, message: text };
      const r = await apiCall('POST', url, body);
      if (!r.ok) { setErr(r.data?.error || ('код ' + r.status)); return false; }
      // Сервис подтверждает, что текст появился в ленте Instagram. Без этой
      // проверки «отправлено» означало бы только «мы нажали Enter»: Direct
      // молча отклоняет сообщения при ограничении аккаунта.
      if (r.data?.confirmed === false) {
        if (status) {
          status.textContent = 'Отправлено, но подтверждения от Instagram нет — проверьте в окне';
          status.className = 'ig-chat-status is-warn';
        }
      } else if (status) {
        status.textContent = 'Отправлено';
        status.className = 'ig-chat-status is-ok';
      }
      await loadIgMessages();
      return true;
    } catch (e) {
      setErr(String(e?.message || e));
      return false;
    }
  }

  // ── Ручная кампания в Direct ──
  // Найденные диалоги и отмеченные галочками получатели. Держим отдельно:
  // снятая галочка не должна теряться при повторной отрисовке списка.
  let _igFound = [];
  let _igPicked = new Set();
  let _igCampaignTimer = null;

  const IG_PACES = {
    safe:   { daily: 15, min: 180, max: 420 },
    normal: { daily: 30, min: 90,  max: 240 },
    brisk:  { daily: 50, min: 45,  max: 120 },
  };

  function igPace() {
    const key = document.getElementById('igCampaignPace')?.value || 'normal';
    return { key, ...(IG_PACES[key] || IG_PACES.normal) };
  }

  function renderIgFound() {
    const list = document.getElementById('igSearchList');
    const wrap = document.getElementById('igSearchResultWrap');
    if (!list || !wrap) return;
    if (!_igFound.length) { wrap.hidden = true; return; }
    wrap.hidden = false;

    list.innerHTML = _igFound.map((t) => {
      const who = t.username ? `@${t.username}` : (t.full_name || t.thread_id);
      const name = t.full_name && t.username ? ` · ${escapeHtml(t.full_name)}` : '';
      const client = t.client_name ? ` · карточка: ${escapeHtml(t.client_name)}` : '';
      const checked = _igPicked.has(t.thread_id) ? 'checked' : '';
      return `<label style="display:flex;gap:10px;align-items:flex-start;padding:8px 10px;border-bottom:1px solid var(--border,#2a2a35);cursor:pointer;">
        <input type="checkbox" class="ig-pick" data-tid="${escapeHtml(t.thread_id)}" ${checked} style="margin-top:3px;">
        <span style="flex:1;min-width:0;">
          <span style="font-weight:600;">${escapeHtml(who)}</span>${name}${client}
          <span class="char-count" style="margin-left:6px;">${t.asked_at ? 'писал(а) ' + escapeHtml(new Date(t.asked_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })) + ' · ' : ''}сообщений ${t.msgs}</span>
          ${t.matched_phrase ? `<div class="hint" style="margin-top:2px;">«${escapeHtml(t.matched_phrase)}»</div>` : ''}
          ${/* Вторая цитата — по условию зоны. Показываем, только если это
                другое сообщение: иначе одна и та же фраза дублировалась бы. */ ''}
          ${t.matched_zone && t.matched_zone !== t.matched_phrase
            ? `<div class="hint" style="margin-top:2px;">«${escapeHtml(t.matched_zone)}»</div>` : ''}
        </span>
      </label>`;
    }).join('');

    list.querySelectorAll('.ig-pick').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const tid = e.target.getAttribute('data-tid');
        if (e.target.checked) _igPicked.add(tid); else _igPicked.delete(tid);
        updateIgSelected();
      });
    });
    updateIgSelected();
  }

  function updateIgSelected() {
    const el = document.getElementById('igSelectedCount');
    if (el) el.textContent = `выбрано ${_igPicked.size}`;
    const pace = igPace();
    const eta = document.getElementById('igCampaignEta');
    if (eta) {
      if (!_igPicked.size) { eta.textContent = ''; return; }
      const days = Math.ceil(_igPicked.size / pace.daily);
      const avgMin = Math.round((pace.min + pace.max) / 2 / 60);
      eta.textContent = `${_igPicked.size} получателей, пауза около ${avgMin} мин — `
        + (days > 1 ? `примерно ${days} дн.` : 'уложится в один день')
        + ` (не больше ${pace.daily} в сутки)`;
    }
  }

  // Период обращения для поиска. null — за всё время, false — свой период
  // не заполнен. Границы — с полуночи, «по» включительно.
  let _igPeriod = 'all';
  function igPeriodRange() {
    if (_igPeriod === 'all') return null;
    if (_igPeriod === 'custom') {
      let f = document.getElementById('igFrom')?.value;
      let t = document.getElementById('igTo')?.value;
      if (!f && !t) return false;
      if (f && t && f > t) [f, t] = [t, f];
      const out = {};
      if (f) out.from = new Date(f + 'T00:00:00').toISOString();
      if (t) { const d = new Date(t + 'T00:00:00'); d.setDate(d.getDate() + 1); out.to = d.toISOString(); }
      return out;
    }
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - Number(_igPeriod) + 1);
    return { from: d.toISOString() };
  }

  document.getElementById('igPeriod')?.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-ig-period]');
    if (!pill) return;
    _igPeriod = pill.dataset.igPeriod;
    document.querySelectorAll('#igPeriod .period-pill').forEach((p) => p.classList.toggle('active', p === pill));
    const rng = document.getElementById('igPeriodRange');
    if (rng) rng.hidden = _igPeriod !== 'custom';
    if (_igPeriod === 'custom') document.getElementById('igFrom')?.focus();
  });

  async function igSearch() {
    const t1 = document.getElementById('igSearchTerm1')?.value?.trim();
    const t2 = document.getElementById('igSearchTerm2')?.value?.trim();
    const terms = [t1, t2].filter(Boolean);
    const countEl = document.getElementById('igSearchCount');
    if (!terms.length) { toast('Заполните хотя бы одно условие'); return; }

    const range = igPeriodRange();
    if (range === false) { toast('Укажите даты периода'); return; }
    if (countEl) countEl.textContent = 'ищу…';
    const { ok, data } = await apiCall('POST', '/api/instagram/search', { terms, ...(range || {}) });
    if (!ok) {
      if (countEl) countEl.textContent = '';
      toast(data?.error || 'Поиск не удался');
      return;
    }
    _igFound = data.threads || [];
    // Заново найденный список не наследует прежние галочки: условия изменились,
    // и молча оставленный выбор отправил бы сообщение не тем людям.
    _igPicked = new Set();
    if (countEl) countEl.textContent = `найдено ${_igFound.length}`;
    renderIgFound();
  }

  async function igCampaignStart() {
    const msg = document.getElementById('igCampaignMessage')?.value?.trim();
    const btn = document.getElementById('igCampaignStart');
    if (!msg) { toast('Напишите текст сообщения'); return; }
    if (!_igPicked.size) { toast('Отметьте получателей галочками'); return; }

    const pace = igPace();
    const days = Math.ceil(_igPicked.size / pace.daily);
    const agree = await confirmInline(btn,
      `Отправить ${_igPicked.size} получателям в Instagram Direct? `
      + (days > 1 ? `При этом темпе — около ${days} дн., ` : '')
      + 'отправка идёт в фоне, только с 10:00 до 20:00 МСК.',
      'Запустить');
    if (!agree) return;

    const recipients = _igFound
      .filter(t => _igPicked.has(t.thread_id))
      .map(t => ({ thread_id: t.thread_id, username: t.username }));

    const { ok, data } = await apiCall('POST', '/api/instagram/campaign/start',
      { recipients, message: msg, pace: pace.key });
    if (!ok) { toast(data?.error || 'Не удалось запустить'); return; }
    toast(`Запущено: ${data.total} получателей`);
    igCampaignPoll();
  }

  /**
   * Отчёт по кампании: кому дошло, кому нельзя писать, где сбой.
   * Администратору нужен поимённый список — по нему он перезванивает и
   * понимает, до кого акция реально дошла.
   */
  function igRenderCampaignReport(data) {
    const box = document.getElementById('igCampaignReport');
    if (!box) return;
    const delivered = data.delivered || [];
    const blocked = data.blocked || [];
    const failed = data.failed || [];
    if (!delivered.length && !blocked.length && !failed.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const who = (r) => (r.username ? `@${esc(r.username)}` : esc(r.thread_id));
    const time = (iso) => (iso
      ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '');

    const group = (title, items, cls, body) => (items.length ? `
      <details class="ig-report-group${cls ? ' ' + cls : ''}">
        <summary>${title}: ${items.length}</summary>
        <ul class="ig-report-list">${items.map(body).join('')}</ul>
      </details>` : '');

    box.hidden = false;
    box.innerHTML = [
      group('Доставлено', delivered, 'ok', (r) => `
        <li><span class="ig-report-who">${who(r)}</span>
            <span class="ig-report-time">${time(r.at)}</span>
            <div class="ig-report-body">${esc(r.body)}</div></li>`),
      group('Нельзя писать первым (окно 24 ч)', blocked, 'muted', (r) => `
        <li><span class="ig-report-who">${who(r)}</span></li>`),
      group('Ошибки отправки', failed, 'bad', (r) => `
        <li><span class="ig-report-who">${who(r)}</span>
            <span class="ig-report-err">${esc(r.error)}</span></li>`),
    ].join('');
  }

  function igCampaignPoll() {
    const progress = document.getElementById('igCampaignProgress');
    const bar = document.getElementById('igCampaignBar');
    const label = document.getElementById('igCampaignLabel');
    const startBtn = document.getElementById('igCampaignStart');
    const stopBtn = document.getElementById('igCampaignStop');
    if (_igCampaignTimer) clearInterval(_igCampaignTimer);

    const tick = async () => {
      const { ok, data } = await apiCall('GET', '/api/instagram/campaign/status');
      if (!ok || !data) return;
      const done = (data.sent || 0) + (data.skipped || 0);
      if (progress) progress.hidden = !(data.running || done);
      if (bar && data.total) bar.style.width = `${Math.round(done / data.total * 100)}%`;
      if (startBtn) startBtn.disabled = !!data.running;
      if (stopBtn) stopBtn.hidden = !data.running;
      // Если кампания идёт, блок отправки должен быть раскрыт — иначе
      // кнопка «Остановить» есть в разметке, но внутри скрытого блока.
      if (data.running) {
        const wrap = document.getElementById('igCampaignWrap');
        if (wrap?.hidden) {
          wrap.hidden = false;
          const tgl = document.getElementById('igCampaignToggle');
          if (tgl) tgl.textContent = 'Скрыть отправку';
        }
      }

      if (label) {
        // Счётчики разведены: «не доставлено» — запрет Instagram (окно
        // 24 часов), «ошибок» — настоящие сбои. Раньше всё валилось в
        // «ошибки», и штатная работа выглядела аварией.
        const blocked = data.blocked_total ?? 0;
        const failed = data.failed_total ?? (data.failed?.length || 0);
        let txt = `отправлено ${data.sent || 0} из ${data.total || 0}`;
        if (blocked) txt += `, нельзя писать ${blocked}`;
        if (failed) txt += `, ошибок ${failed}`;
        // Показываем причину паузы: кампания легально стоит часами (ночь,
        // дневной лимит, перерыв), и без этого она выглядит зависшей.
        if (data.running && data.paused_until) {
          const until = new Date(data.paused_until);
          txt += ` · ${data.pause_reason || 'перерыв'} до `
            + until.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        }
        if (!data.running && data.stopped_reason) txt += ` · ${data.stopped_reason}`;
        else if (!data.running && done) txt += ' · завершено';
        label.textContent = txt;
      }

      igRenderCampaignReport(data);

      if (!data.running) { clearInterval(_igCampaignTimer); _igCampaignTimer = null; }
    };
    void tick();
    _igCampaignTimer = setInterval(tick, 5000);
  }

  document.getElementById('igCampaignToggle')?.addEventListener('click', () => {
    const wrap = document.getElementById('igCampaignWrap');
    const btn = document.getElementById('igCampaignToggle');
    if (!wrap) return;
    wrap.hidden = !wrap.hidden;
    if (btn) btn.textContent = wrap.hidden ? 'Отправка по списку' : 'Скрыть отправку';
    // Кампания могла быть запущена в другой сессии — показываем её состояние.
    if (!wrap.hidden) igCampaignPoll();
  });

  // ── Комментарии к постам ──
  // Ответ под постом — публичный. «В директ» — одно приватное сообщение
  // автору комментария (Instagram разрешает его в течение 7 дней). Никаких
  // prompt/confirm: поле ответа и кнопки прямо в карточке комментария.
  let _igcStatus = 'new';
  function igcMsg(text, kind) {
    const el = document.getElementById('igCommentsMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (kind === 'error' ? ' is-error' : (kind === 'ok' ? ' is-ok' : ''));
  }
  function igcTime(iso) {
    try { return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (_e) { return ''; }
  }
  async function loadIgComments() {
    const list = document.getElementById('igCommentsList');
    if (!list) return;
    const r = await apiCall('GET', `/api/instagram/comments?status=${encodeURIComponent(_igcStatus)}&limit=100`);
    if (!r.ok) { list.innerHTML = `<div class="ig-empty">Не загрузилось: ${escapeHtml(r.data?.error || String(r.status))}</div>`; return; }
    const counts = r.data?.counts || {};
    document.querySelectorAll('#igCommentsWrap [data-count]').forEach((el) => {
      const n = counts[el.dataset.count]; el.textContent = n ? `(${n})` : '';
    });
    const badge = document.getElementById('igCommentsBadge');
    if (badge) { badge.hidden = !counts.new; badge.textContent = String(counts.new || ''); }
    const items = r.data?.items || [];
    if (!items.length) { list.innerHTML = '<div class="ig-empty">Комментариев нет</div>'; return; }
    list.innerHTML = items.map((c) => {
      const post = c.caption ? escapeHtml(String(c.caption).replace(/\s+/g, ' ').slice(0, 80)) : 'пост';
      const replies = (c.our_replies || []).map(x => `<div class="igc-our">↳ ${escapeHtml(x.body)}${x.by ? ` <span class="hint">— ${escapeHtml(x.by)}</span>` : ''}</div>`).join('');
      const marks = [
        c.hidden ? '<span class="pill pill-mute">скрыт</span>' : '',
        c.replied_at ? '<span class="pill pill-mute">ответили под постом</span>' : '',
        c.private_sent_at ? '<span class="pill pill-mute">написали в директ</span>' : '',
        c.status === 'ignored' ? '<span class="pill pill-mute">без ответа</span>' : '',
      ].join(' ');
      return `
      <div class="igc-item" data-id="${escapeHtml(c.comment_id)}">
        <div class="igc-head">
          <b>@${escapeHtml(c.username || 'без ника')}</b>
          <span class="hint">${igcTime(c.commented_at)}</span>
          ${c.permalink ? `<a class="hint" href="${escapeHtml(c.permalink)}" target="_blank" rel="noopener">${post}</a>` : `<span class="hint">${post}</span>`}
          ${marks}
        </div>
        <div class="igc-text">${escapeHtml(c.body)}</div>
        ${replies}
        <div class="igc-actions">
          <input type="text" class="igc-input" placeholder="Ответ…" maxlength="1000" aria-label="Текст ответа">
          <button type="button" class="btn-primary btn-xs" data-act="reply">Ответить под постом</button>
          <button type="button" class="btn-ghost btn-xs" data-act="private" ${c.can_private ? '' : 'disabled title="Уже писали в директ или прошло больше 7 дней"'}>В директ</button>
          <button type="button" class="btn-ghost btn-xs" data-act="${c.hidden ? 'unhide' : 'hide'}">${c.hidden ? 'Показать' : 'Скрыть'}</button>
          ${c.status === 'new'
            ? '<button type="button" class="btn-ghost btn-xs" data-act="ignored">Без ответа</button>'
            : '<button type="button" class="btn-ghost btn-xs" data-act="new">Вернуть в новые</button>'}
          <span class="hint igc-status"></span>
        </div>
      </div>`;
    }).join('');
  }
  document.getElementById('igCommentsToggle')?.addEventListener('click', () => {
    const wrap = document.getElementById('igCommentsWrap');
    if (!wrap) return;
    wrap.hidden = !wrap.hidden;
    if (!wrap.hidden) void loadIgComments();
  });
  document.querySelector('#igCommentsWrap .ig-comments-tabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('.ig-ctab');
    if (!b) return;
    _igcStatus = b.dataset.status;
    document.querySelectorAll('#igCommentsWrap .ig-ctab').forEach(x => x.classList.toggle('is-active', x === b));
    void loadIgComments();
  });
  document.getElementById('igCommentsSync')?.addEventListener('click', async () => {
    igcMsg('Забираю комментарии из Instagram…');
    const r = await apiCall('POST', '/api/instagram/comments/sync');
    if (!r.ok || r.data?.ok === false) { igcMsg('Не удалось: ' + ((r.data?.errors || [])[0] || r.data?.error || r.status), 'error'); return; }
    igcMsg(`Постов: ${r.data.posts}, комментариев: ${r.data.comments}, новых: ${r.data.inserted}`, 'ok');
    void loadIgComments();
  });
  document.getElementById('igCommentsList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = btn.closest('.igc-item');
    const id = item?.dataset.id;
    const st = item?.querySelector('.igc-status');
    const text = item?.querySelector('.igc-input')?.value.trim() || '';
    const act = btn.dataset.act;
    if ((act === 'reply' || act === 'private') && !text) { if (st) st.textContent = 'Напишите текст ответа'; return; }
    const path = {
      reply: ['reply', { text }], private: ['private', { text }],
      hide: ['hide', { hide: true }], unhide: ['hide', { hide: false }],
      ignored: ['status', { status: 'ignored' }], new: ['status', { status: 'new' }],
    }[act];
    if (!path) return;
    btn.disabled = true;
    if (st) st.textContent = 'Отправляю…';
    const r = await apiCall('POST', `/api/instagram/comments/${encodeURIComponent(id)}/${path[0]}`, path[1]);
    btn.disabled = false;
    if (!r.ok || r.data?.ok === false) { if (st) st.textContent = 'Не удалось: ' + (r.data?.error || r.status); return; }
    toast({ reply: 'Ответ опубликован', private: 'Сообщение ушло в директ', hide: 'Комментарий скрыт', unhide: 'Комментарий снова виден', ignored: 'Отмечено: без ответа', new: 'Возвращён в новые' }[act]);
    void loadIgComments();
  });
  document.getElementById('igSearchBtn')?.addEventListener('click', () => { void igSearch(); });
  document.getElementById('igSelectAll')?.addEventListener('click', () => {
    _igPicked = new Set(_igFound.map(t => t.thread_id));
    renderIgFound();
  });
  document.getElementById('igSelectNone')?.addEventListener('click', () => {
    _igPicked = new Set();
    renderIgFound();
  });
  document.getElementById('igCampaignPace')?.addEventListener('change', updateIgSelected);
  document.getElementById('igCampaignMessage')?.addEventListener('input', (e) => {
    const el = document.getElementById('igCampaignChars');
    if (el) el.textContent = `${e.target.value.length} символов`;
  });
  document.getElementById('igCampaignStart')?.addEventListener('click', () => { void igCampaignStart(); });
  document.getElementById('igCampaignStop')?.addEventListener('click', async () => {
    const { ok } = await apiCall('POST', '/api/instagram/campaign/stop');
    if (ok) toast('Останавливаю — текущее сообщение дойдёт до конца');
  });
  document.getElementById('igCampaignPreview')?.addEventListener('click', async () => {
    const box = document.getElementById('igCampaignSamples');
    const msg = document.getElementById('igCampaignMessage')?.value || '';
    if (!msg.trim()) { toast('Сначала напишите текст'); return; }
    const { ok, data } = await apiCall('POST', '/api/instagram/campaign/preview', { message: msg });
    if (!ok || !box) { toast(data?.error || 'Не удалось собрать варианты'); return; }
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const picked = _igPicked.size;
    // Честно предупреждаем, когда вариантов меньше, чем людей: часть
    // получателей всё равно увидит один и тот же текст.
    const warn = data.variants < picked
      ? `<div class="hint" style="color:var(--warn,#e0a44a)">Вариантов ${data.variants}, получателей ${picked} — текст будет повторяться. Добавьте варианты в фигурных скобках.</div>`
      : `<div class="hint">Возможных вариантов текста: ${data.variants}</div>`;
    box.hidden = false;
    box.innerHTML = warn
      + (data.samples || []).map((s) => `<div class="ig-sample">${esc(s)}</div>`).join('');
  });

  // Загрузка вложений Instagram с авторизацией.
  //
  // Файл отдаёт наш сервис за Kong, и запрос требует токена. Браузер не
  // добавляет Authorization к <img src>, поэтому тянем файл сам, кладём в
  // blob и подставляем. Один blob на элемент; созданные ссылки освобождаем
  // при повторной отрисовке списка, иначе за день переписки накопятся
  // десятки мегабайт в памяти вкладки.
  async function igLoadMedia(rows) {
    igBindSave(rows);
    const nodes = rows.map(row => row.querySelector('[data-media]')).filter(Boolean);
    nodes.forEach(el => igResize.observe(el.parentElement));
    for (const el of nodes) {
      // Опрос может удалить часть очереди, не затронув следующие сообщения.
      if (!el.isConnected) continue;
      const src = el.getAttribute('data-media');
      try {
        const res = await fetch(src, { headers: { Authorization: `Bearer ${store.access}` } });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (!el.isConnected) continue;
        el.src = URL.createObjectURL(blob);
      } catch {
        if (!el.isConnected) continue;
        // Файла нет или нет доступа — показываем честную подпись вместо
        // битой картинки.
        const note = document.createElement('span');
        note.className = 'ig-msg-empty';
        note.textContent = 'вложение недоступно';
        el.replaceWith(note);
      }
    }

  }

  // Сохранение в архив: тем же токеном, с принудительным скачиванием.
  function igBindSave(rows) {
    rows.map(row => row.querySelector('[data-save]')).filter(Boolean).forEach((a) => {
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        const src = a.getAttribute('data-save');
        try {
          const res = await fetch(`${src}?download=1`, {
            headers: { Authorization: `Bearer ${store.access}` },
          });
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          // Имя файла берём из заголовка, иначе браузер сохранит его как
          // «media» без расширения.
          const cd = res.headers.get('content-disposition') || '';
          const m = /filename="([^"]+)"/.exec(cd);
          link.download = m ? decodeURIComponent(m[1]) : 'instagram-вложение';
          document.body.appendChild(link);
          link.click();
          link.remove();
          // Отзываем сразу: файл уже отдан на скачивание.
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (err) {
          toast(`Не удалось скачать вложение (${err.message})`);
        }
      });
    });
  }

  document.getElementById('igResolveNames')?.addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    const was = btn.textContent;
    btn.textContent = 'Определяю…';
    const { ok, data } = await apiCall('POST', '/api/instagram/threads/resolve-names', { limit: 50 });
    btn.disabled = false;
    btn.textContent = was;
    if (!ok) { toast(data?.error || 'Не удалось определить имена'); return; }
    // Часть профилей Meta не отдаёт (закрытый аккаунт, человек удалился) —
    // говорим об этом честно, иначе «проверено 50, найдено 12» выглядит сбоем.
    toast(`Проверено ${data.checked}, определено ${data.found}`
      + (data.unresolved ? `, недоступно ${data.unresolved}` : ''));
    void loadIgThreads();
  });

  document.getElementById('igRefresh')?.addEventListener('click', () => {
    void loadIgSession();
    void loadIgThreads();
  });

  document.getElementById('igLiveToggle')?.addEventListener('click', () => {
    const wrap = document.getElementById('igLiveWrap');
    const frame = document.getElementById('igLiveFrame');
    const btn = document.getElementById('igLiveToggle');
    if (!wrap || !frame) return;
    if (wrap.hidden) {
      frame.src = '/api/instagram/live';
      wrap.hidden = false;
      if (btn) btn.textContent = 'Скрыть окно';
    } else {
      // Гасим поток кадров: скрытый iframe продолжал бы опрашивать сервис
      // и занимать сеанс скриншотами.
      frame.src = 'about:blank';
      wrap.hidden = true;
      if (btn) btn.textContent = 'Окно Instagram';
    }
  });

  // Отправка вложения в Direct из админки.
  //
  // Файл уходит сырым телом (не JSON): base64 раздувает видео на треть.
  // Сервис положит его на диск и передаст Meta подписанной ссылкой — Graph
  // API принимает медиа только ссылкой, файлом его не отправить.
  async function sendIgMedia(file) {
    const status = document.getElementById('igChatStatus');
    if (!file || !_igThread) return;

    const LIMIT = 25 * 1024 * 1024; // предел Instagram на вложение
    if (file.size > LIMIT) {
      toast(`Файл слишком большой: ${(file.size / 1048576).toFixed(1)} МБ, предел 25 МБ`);
      return;
    }

    if (status) { status.textContent = 'Отправляю вложение…'; status.className = 'ig-chat-status'; }
    try {
      const res = await fetch(
        '/api/instagram/send-media?thread_id=' + encodeURIComponent(_igThread),
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            Authorization: `Bearer ${store.access}`,
          },
          body: file,
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = data?.error || data?.message || `ошибка ${res.status}`;
        if (status) { status.textContent = 'Не отправлено: ' + why; status.className = 'ig-chat-status is-warn'; }
        toast('Не отправлено: ' + why);
        return;
      }
      if (status) { status.textContent = 'Вложение отправлено'; status.className = 'ig-chat-status'; }
      await loadIgMessages();
    } catch (e) {
      if (status) { status.textContent = 'Не отправлено: ' + e.message; status.className = 'ig-chat-status is-warn'; }
      toast('Не отправлено: ' + e.message);
    }
  }

  document.getElementById('igAttach')?.addEventListener('click', () => {
    if (!_igThread) { toast('Сначала выберите диалог'); return; }
    document.getElementById('igSendFile')?.click();
  });
  document.getElementById('igSendFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // чтобы повторный выбор того же файла сработал
    await sendIgMedia(file);
  });


  // ── Шаблоны по кодам прямо в разделе «Сообщения» ──
  // Менеджер пользуется кодами здесь, здесь же их и правит: уход в
  // Настройки → Ассистент посреди диалога с клиентом означает потерянную
  // мысль. Это та же таблица шаблонов, просто другой вход в неё.
  function scRender() {
    const list = document.getElementById('scList');
    const counter = document.getElementById('scCounter');
    const withCode = aiTemplates.filter(t => t.shortcut);
    if (counter) counter.textContent = String(withCode.length);
    if (!list) return;
    if (!withCode.length) {
      list.innerHTML = '<div class="empty">Шаблонов с кодами пока нет. Их можно завести в Настройках → Ассистент.</div>';
      return;
    }
    // Сортируем по длине кода, потом по самому коду: «0, 1, 2 … 00, 11 …»
    // читается как список кодов, а алфавитный порядок перемешал бы их.
    withCode.sort((a, b) => String(a.shortcut).length - String(b.shortcut).length
      || String(a.shortcut).localeCompare(String(b.shortcut)));
    list.innerHTML = withCode.map(t => `
      <div class="ai-sc-row" data-id="${escapeHtml(t.id)}">
        <span class="ai-sc-code">${escapeHtml(String(t.shortcut))}</span>
        <span class="ai-sc-title">${escapeHtml(t.title)}</span>
        ${t.images ? `<span class="pill pill-mute">фото: ${t.images}</span>` : ''}
        <button type="button" class="btn-ghost btn-xs sc-edit">Изменить</button>
      </div>`).join('');
  }

  function scOpen(id) {
    const t = aiTemplates.find(x => x.id === id);
    if (!t) return;
    document.getElementById('scId').value = t.id;
    document.getElementById('scText').value = t.body || '';
    const ft = document.getElementById('scFormTitle');
    if (ft) ft.textContent = t.title;
    const fc = document.getElementById('scFormCode');
    if (fc) fc.textContent = `код ${t.shortcut}`;
    document.getElementById('scForm').hidden = false;
    scMsg('');
    scRenderImages();
    document.getElementById('scText').focus({ preventScroll: true });
  }

  function scMsg(text, kind) {
    const el = document.getElementById('scMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (kind === 'error' ? ' is-error' : (kind === 'ok' ? ' is-ok' : ''));
  }

  /** Список фотографий шаблона с возможностью убрать. */
  function scRenderImages() {
    const box = document.getElementById('scImages');
    const body = document.getElementById('scText')?.value || '';
    if (!box) return;
    const names = [...body.matchAll(/^\s*---\s*фото:\s*(.+)$/gim)].map(m => m[1].trim());
    if (!names.length) { box.innerHTML = ''; return; }
    box.innerHTML = names.map(n => `
      <span class="ai-sc-img">
        ${escapeHtml(n)}
        <button type="button" class="ai-sc-img-del" data-name="${escapeHtml(n)}" aria-label="Убрать фото ${escapeHtml(n)}">×</button>
      </span>`).join('');
  }

  document.getElementById('scToggle')?.addEventListener('click', (e) => {
    const body = document.getElementById('scBody');
    if (!body) return;
    const show = body.hidden;
    body.hidden = !show;
    e.currentTarget.textContent = show ? 'Скрыть' : 'Показать';
    e.currentTarget.setAttribute('aria-expanded', String(show));
    // Список шаблонов грузим при первом раскрытии: в разделе сообщений он
    // нужен и подсказке по коду, но тянуть его при каждом входе незачем.
    if (show && !aiTemplates.length) void loadAiTemplates().then(scRender);
    else if (show) scRender();
  });

  document.getElementById('scList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.sc-edit');
    if (btn) scOpen(btn.closest('.ai-sc-row')?.dataset.id);
  });

  document.getElementById('scCancel')?.addEventListener('click', () => {
    document.getElementById('scForm').hidden = true;
  });

  document.getElementById('scText')?.addEventListener('input', scRenderImages);

  document.getElementById('scImages')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ai-sc-img-del');
    if (!btn) return;
    const ta = document.getElementById('scText');
    if (!ta) return;
    // Убираем строку разметки, а сам файл не трогаем: он может быть нужен
    // другому шаблону, да и вернуть фото тогда можно одной строкой.
    const name = btn.dataset.name;
    ta.value = ta.value.split(/\r?\n/)
      .filter(l => !new RegExp(`^\\s*---\\s*фото:\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i').test(l))
      .join('\n');
    scRenderImages();
    scMsg('Фото убрано из шаблона. Нажмите «Сохранить».');
  });

  document.getElementById('scAddPhoto')?.addEventListener('click', () => {
    document.getElementById('scFile')?.click();
  });

  document.getElementById('scFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const id = document.getElementById('scId')?.value;
    if (!file || !id) return;
    if (file.size > 25 * 1024 * 1024) { scMsg('Файл больше 25 МБ', 'error'); return; }

    // Фото загружаем СРАЗУ на сервер, а не копим в форме: иначе «Сохранить»
    // стало бы единственным шансом не потерять файл, а при ошибке сети он
    // пропал бы вместе с набранным текстом.
    scMsg('Загружаю фото…');
    try {
      const res = await fetch(`/api/salons/ai/templates/${encodeURIComponent(id)}/image`, {
        method: 'POST',
        headers: { 'Content-Type': file.type, Authorization: `Bearer ${store.access}` },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { scMsg(data?.message || data?.error || `Не удалось: код ${res.status}`, 'error'); return; }
      // Сервер дописал строку «--- фото: имя» в конец тела — показываем его
      // ответ, а не свою догадку о том, что получилось.
      document.getElementById('scText').value = data.body || '';
      scRenderImages();
      scMsg('Фото добавлено в конец шаблона', 'ok');
      await loadAiTemplates();
      scRender();
    } catch (err) {
      scMsg(String(err?.message || err), 'error');
    }
  });

  document.getElementById('scSave')?.addEventListener('click', async () => {
    const id = document.getElementById('scId')?.value;
    const body = document.getElementById('scText')?.value.trim();
    if (!id) return;
    if (!body) { scMsg('Текст не может быть пустым', 'error'); return; }
    scMsg('Сохраняю…');
    const r = await apiCall('PUT', `/api/salons/ai/templates/${id}`, { body });
    if (!r.ok) { scMsg(r.data?.error || r.data?.message || 'Не удалось сохранить', 'error'); return; }
    scMsg('Сохранено', 'ok');
    await loadAiTemplates();
    scRender();
  });

  // ── Быстрые шаблоны по коду ──
  // Менеджер пишет в поле ответа «000» и нажимает «Отправить» — уходит
  // готовый текст шаблона. Коды только цифровые: обычное сообщение клиенту
  // из одних цифр не состоит, а буквенный код срабатывал бы на словах.
  //
  // Отправку делает сервис (/api/instagram/send-shortcut), а не подстановка
  // текста в поле: у части шаблонов в теле есть фотографии (схемы зон ног),
  // и они уходят отдельными сообщениями.
  async function sendIgShortcut(code) {
    const status = document.getElementById('igChatStatus');
    if (!_igThread) return false;
    if (status) { status.textContent = `Отправляю шаблон ${code}…`; status.className = 'ig-chat-status'; }
    const r = await apiCall('POST', '/api/instagram/send-shortcut', { thread_id: _igThread, code });
    if (!r.ok) {
      const why = r.data?.error || ('код ' + r.status);
      if (status) { status.textContent = 'Не отправлено: ' + why; status.className = 'ig-chat-status is-warn'; }
      toast('Не отправлено: ' + why);
      return false;
    }
    const imgs = r.data?.images ? `, фото: ${r.data.images}` : '';
    if (status) {
      status.textContent = `Отправлен шаблон «${r.data?.title || code}» (сообщений: ${r.data?.sent || 1}${imgs})`;
      status.className = 'ig-chat-status is-ok';
    }
    await loadIgMessages();
    return true;
  }

  /**
   * Подсказка под полем: какой шаблон уйдёт по набранному коду.
   *
   * Без неё менеджер узнаёт о промахе только после отправки клиенту —
   * а отозвать сообщение в Direct нельзя.
   */
  function igShortcutHint() {
    const input = document.getElementById('igChatInput');
    const status = document.getElementById('igChatStatus');
    if (!input || !status) return;
    const v = input.value.trim();
    if (!SHORTCUT_RE.test(v)) {
      if (status.dataset.hint === '1') { status.textContent = ''; status.className = 'ig-chat-status'; delete status.dataset.hint; }
      return;
    }
    const t = aiTemplates.find(x => String(x.shortcut || '') === v);
    status.dataset.hint = '1';
    // Пустой список — не повод утверждать, что кода нет: у менеджера может
    // не быть прав на чтение шаблонов, и ложное «кода нет» остановило бы
    // его от отправки работающего шаблона. Проверит сервер.
    const unknown = aiTemplates.length && !t;
    status.className = 'ig-chat-status' + (unknown ? ' is-warn' : '');
    status.textContent = t
      ? `Код ${v} → «${t.title}». Отправить — Enter.`
      : (unknown ? `Кода ${v} нет среди шаблонов` : `Шаблон по коду ${v} — отправить Enter`);
  }

  document.getElementById('igChatSend')?.addEventListener('click', async () => {
    const input = document.getElementById('igChatInput');
    const btn = document.getElementById('igChatSend');
    const value = input?.value.trim();
    if (!value) return;
    if (btn) btn.disabled = true;
    const ok = SHORTCUT_RE.test(value)
      ? await sendIgShortcut(value)
      : await sendIg(value);
    if (ok) input.value = '';
    if (btn) btn.disabled = false;
  });

  document.getElementById('igChatInput')?.addEventListener('input', igShortcutHint);
  document.getElementById('igChatInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('igChatSend')?.click(); }
  });

  document.getElementById('igSuggest')?.addEventListener('click', async (e) => {
    if (!_igThread) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const r = await apiCall('POST', '/api/instagram/threads/' + encodeURIComponent(_igThread) + '/draft', {});
      if (r.ok) await loadIgDraft();
      else toast('Не удалось предложить ответ: ' + (r.data?.error || r.status));
    } finally { btn.disabled = false; }
  });

  document.getElementById('igDraftSend')?.addEventListener('click', async () => {
    const text = document.getElementById('igDraftText')?.value;
    const btn = document.getElementById('igDraftSend');
    if (btn) btn.disabled = true;
    const ok = await sendIg(text, true);
    if (ok) {
      const box = document.getElementById('igDraft');
      if (box) box.hidden = true;
    }
    if (btn) btn.disabled = false;
  });

  document.getElementById('igDraftDrop')?.addEventListener('click', async () => {
    if (!_igThread) return;
    await apiCall('DELETE', '/api/instagram/threads/' + encodeURIComponent(_igThread) + '/draft');
    const box = document.getElementById('igDraft');
    if (box) box.hidden = true;
  });

  // Hook into setView to load data when navigating to messages
  const _origSetView = setView;
  setView = function(v) {
    _origSetView(v);
    if (v === 'messages') {
      void loadWaBroadcastStatus();
      void loadBroadcastSegment();
      void loadWaUnlinked();
      void loadIgSession();
      void loadIgThreads();
      // Шаблоны нужны подсказке по коду в поле ответа: без них менеджер
      // набирает «000» и видит «кода нет» на существующем шаблоне. Раздел
      // переписки и настройки ассистента — разные экраны, и загрузка
      // только в настройках оставляла список пустым именно там, где им
      // пользуются.
      if (!aiTemplates.length) void loadAiTemplates();
    } else if (_igTimer) {
      // Уходим из раздела — гасим опрос диалога: иначе он продолжает
      // стучаться в сервис из любого другого экрана до перезагрузки страницы.
      clearInterval(_igTimer);
      _igTimer = null;
    }
  };

  const inventoryLowStock = createInventoryLowStock({
    apiCall,
    identity: () => {
      const session = store.session;
      const user = store.user;
      const claims = decodeJwt(store.access);
      if (!user?.id || !['owner', 'admin', 'master'].includes(claims?.role)) return null;
      // Привязка к поколению входа не ломается при штатной ротации access-токена.
      return {
        session,
        key: JSON.stringify([session, user.id, claims.sub, claims.company_id, claims.role]),
        canManage: claims.role === 'owner' || (
          claims.role === 'admin' && claims.permissions?.['inventory.view'] === true &&
          claims.permissions?.['inventory.manage'] === true
        ),
      };
    },
    isInventoryOpen: () => currentView === 'inventory',
    openProfile: () => setView('profile'),
  });
  inventoryLowStock.sync();

  // ===== Init =====
  renderAuth();
  // Раздел берём из адресной строки: после F5 (и по прямой ссылке) должен
  // открыться тот же экран, а не профиль. Права проверит applyNavPermissions
  // после загрузки пользователя — если раздел запрещён, уведёт на «Сегодня».
  (function restoreViewFromHash() {
    // Гостю раздел из адреса не открываем: пока нет токена, показывать
    // можно только экран входа, иначе по ссылке #finance мелькнёт пустая
    // вёрстка раздела до редиректа.
    const authed = !!(store.user && store.access);
    const fromHash = (location.hash || '').replace(/^#/, '');
    if (authed && fromHash && VIEW_TITLES[fromHash]) setView(fromHash, { fromHash: true });
    else setView(authed ? 'today' : 'profile');
  })();

  // Навигация «назад/вперёд» и ручная правка адреса.
  window.addEventListener('hashchange', () => {
    if (!(store.user && store.access)) return;
    const v = (location.hash || '').replace(/^#/, '');
    if (v && VIEW_TITLES[v] && v !== currentView) setView(v, { fromHash: true });
  });

  probeBackend();
  setInterval(probeBackend, 10000);
  startWaNotifications();
  startIgDraftNotifications();
})();
