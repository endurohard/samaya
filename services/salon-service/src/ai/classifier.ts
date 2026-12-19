// Классификатор тем для шаблонных ответов.
//
// Почему Jev, а не обычная языковая модель: Jev — System One модель от
// TypeSafe AI, она не генерирует текст вообще, только выбирает вариант из
// закрытого списка и возвращает калиброванную вероятность. Для клиники это
// и есть гарантия «не выходить за шаблоны»: генератора текста в системе
// нет, поэтому выдумать цену или показание физически нечем. Ответ приходит
// за 150-500 мс и стоит доли цента, так что вызов на каждое входящее
// сообщение не требует ни своего железа, ни оглядки на бюджет.
//
// Вторая причина — вероятность. Обычная модель уверенно отвечает всегда;
// Jev на спорном сообщении («а липосакцию делаете? цена и кто врач»)
// возвращает низкую уверенность, и такое сообщение уходит человеку, а не
// получает шаблон не по теме.
import { pool } from '../db';
import { Agent, ProxyAgent } from 'undici';
// Цены для подстановки в тексты шаблонов. price-dialog классификатор не
// импортирует, поэтому цикла здесь нет.
import { renderPrices } from './price';
import { loadZoneCatalog } from './price-dialog';

const JEV_URL = (process.env.JEV_BASE_URL || 'https://api.typesafe.ai').replace(/\/$/, '');
const JEV_KEY = process.env.TYPESAFE_API_KEY || '';
const JEV_MODEL = process.env.JEV_MODEL || 'jev-latest';
const JEV_TIMEOUT_MS = Number(process.env.JEV_TIMEOUT_MS || 20_000);

// Классификатор ходит через egress-proxy (прямой выход), а НЕ через
// egress-proxy-vless, которым идут запросы к Meta. Требования двух внешних
// сервисов прямо противоположны:
//   Meta     — домены недоступны с прямого маршрута, и российский аккаунт
//              обязан выходить местным адресом, иначе блокировка;
//   TypeSafe — наоборот, отвечает 451 «not available in your region» на
//              российский адрес и штатно работает с адреса сервера.
// Замерено на бою: через порт 1080 (прямой) — HTTP 200 с 212.28.178.215,
// через 1087 (VLESS) — HTTP 451 с 176.98.155.17.
//
// Прокси обязателен, несмотря на слово «прямой»: у контейнеров этого
// сервера нет своего выхода в интернет, весь их трафик уходит российским
// адресом 176.98.155.17. Голландский адрес доступен только через мост
// egress-proxy, живущий в сети хоста.
//
// Отдельная ловушка: в окружении контейнера заданы системные HTTPS_PROXY и
// http_proxy, и undici подхватывает их молча, без единой строки в коде.
// Поэтому диспетчер задаётся ЯВНО — он перекрывает переменные окружения, а
// не полагается на их значение.
const JEV_PROXY = process.env.JEV_HTTP_PROXY || '';
const jevAgent = JEV_PROXY
  ? new ProxyAgent(JEV_PROXY)
  : new Agent({ connect: { timeout: 10_000 } });

// Порог уверенности для автоответа. 0.85 — значение по умолчанию самого
// Jev для «решать автоматически». Ниже порога сообщение уходит
// администратору, даже если тема формально определена.
const AUTO_MIN = Number(process.env.AI_AUTO_CONFIDENCE || 0.85);

export interface Template {
  id: string;
  topic: string;
  title: string;
  matcher: string;
  body: string;
  autosend: boolean;
  // false — тему по-прежнему распознаём, но не отвечаем вовсе.
  enabled: boolean;
}

/** Только подтверждённый доставкой вопрос; не решение вместо Jev. */
export interface DeliveredQuestionContext {
  topic: string;
  previousQuestion: string;
  expectedField: 'none' | 'city' | 'zone' | 'weight';
}

export interface Decision {
  ok: boolean;
  topic: string | null;
  template: Template | null;
  confidence: number;
  // sent — можно отправлять без человека; draft — черновик администратору;
  // skipped — отвечать не нужно; failed — классификация не удалась.
  action: 'sent' | 'draft' | 'skipped' | 'failed';
  reply: string | null;
  reason: string | null;
  probabilities?: Record<string, number>;
  /** Цена круговой липосакции ног: перед ней уходят схемы зон и текст про 7 зон. */
  legsIntro?: boolean;
  /** Приветствие первого ответа — уходит раньше всего остального. */
  greeting?: string;
}

/**
 * Загрузить шаблоны, ВКЛЮЧАЯ выключенные.
 *
 * Выключенная тема остаётся в списке вариантов для модели, и это главное.
 * Если убрать её совсем, сообщение не исчезнет — оно попадёт в ближайшую
 * по смыслу тему или в manual_review, и администратор получит черновик на
 * каждое «спасибо». То есть «выключить» дало бы ровно обратный эффект:
 * больше работы вместо тишины.
 *
 * Хуже того, пропажа темы портит разбор СОСЕДНИХ сообщений: модель
 * раскладывает вероятности по тому набору, который ей дали, и без «спасибо»
 * благодарность начнёт притягиваться к «записи» или «жалобе».
 *
 * Поэтому тему оставляем, а молчим уже на этапе решения.
 */
/**
 * Служебные темы: это НЕ варианты ответа, а хранилище кусков текста для
 * ценового опросника. Классификатору их показывать нельзя — модель выберет
 * «тему» вида «заголовок: …» на обычном вопросе о цене, и клиент получит
 * размеченную рыбу вместо ответа. В админке они видны и правятся как
 * обычные шаблоны, и это правильно: владельцу нужно их редактировать.
 */
const SERVICE_TOPICS = [
  process.env.AI_PRICE_TEXTS_TOPIC || 'price_quote_texts',
  // Вступление про липосакцию ног: тексты плюс строки разметки «--- фото:».
  // Как вариант ответа модели его показывать нельзя — размеченная рыба
  // уйдёт клиенту вместо ответа.
  process.env.AI_LEGS_INTRO_TOPIC || 'legs_intro',
  process.env.AI_LEGS_METHOD_TOPIC || 'legs_method',
  // Ручной шаблон с готовым текстом про холку не является отдельным
  // намерением клиента. Если показать его Jev вместе с общей темой цены,
  // фраза «Сколько стоит холка» подходит сразу под три варианта, уверенность
  // падает ниже порога и ответ уходит администратору. Цену холки считает
  // общий опросник по тому же каталогу, что и остальные зоны.
  process.env.AI_HOLKA_TOPIC || 'holka_shoulders',
];

export async function loadTemplates(companyId: string): Promise<Template[]> {
  const { rows } = await pool.query(
    `SELECT id, topic, title, matcher, body, autosend, enabled
       FROM ai.reply_templates t
      WHERE company_id = $1
        AND NOT EXISTS (SELECT 1 FROM ai.retired_services r WHERE r.company_id=t.company_id
                        AND t.topic IN (r.zone_key,'price_' || r.zone_key))
        AND topic <> ALL ($2::text[])
      ORDER BY sort_order, title`,
    [companyId, SERVICE_TOPICS],
  );
  return rows;
}

/**
 * Определить тему входящего сообщения и подобрать ответ.
 *
 * clientName — имя клиента, если диалог связан с карточкой: подставляется
 * в {name}. Когда имени нет, плейсхолдер убирается вместе с лишним
 * пробелом, иначе клиент получит буквальное «Здравствуйте, {name}».
 */
export async function classify(
  companyId: string,
  text: string,
  clientName?: string | null,
  context?: DeliveredQuestionContext,
  scenarioMatchers?: Record<string,string>,
): Promise<Decision> {
  const fail = (reason: string): Decision => ({
    ok: false, topic: null, template: null, confidence: 0,
    action: 'failed', reply: null, reason,
  });

  const message = String(text || '').trim();
  if (!message) return fail('пустое сообщение');
  if (!JEV_KEY) return fail('TYPESAFE_API_KEY не задан — классификатор недоступен');

  // price_chin заменён владельцем на Contour Lift: это alias услуги, а не
  // обычная выключенная тема. Остальные disabled-темы остаются вариантами Jev.
  const templates = (await loadTemplates(companyId)).filter(t => t.topic !== 'price_chin');
  if (!templates.length) return fail('нет ни одного включённого шаблона');

  // Варианты для модели: ключ темы -> описание из шаблона. Плюс два
  // служебных, которых нет среди шаблонов.
  const criteria: Record<string, string> = {};
  for (const t of templates) criteria[t.topic] = t.matcher;
  // Это бизнес-замена каталога, не переоценка выбора модели. Не добавляем
  // старый matcher: в БД он мог называть эту тему служебной и ручной.
  // Вариант нужен и без строки шаблона: Jev выберет намерение, но ответ
  // останется черновиком без текста, а не вернётся к старой цене подбородка.
  criteria.contour_lift = 'Клиент интересуется Contour Lift или прежней услугой подбородка, которую теперь заменяет Contour Lift: подбородок, второй подбородок, овал лица, липосакция подбородка, лазерная липосакция подбородка (овала лица), в том числе спрашивает стоимость. Запрос записи и медицинские вопросы относятся к своим темам, а не к этому описанию услуги.';

  for (const [topic,matcher] of Object.entries(scenarioMatchers??{})) {
    if (topic in criteria) criteria[topic] += `\nУтверждённые описания городских вариантов этой же темы: ${matcher}`;
  }
  const validDeliveredQuestionContext = !!context && context.topic in criteria
    && ((context.topic==='contour_lift' && context.expectedField==='city') || Object.hasOwn(scenarioMatchers??{},context.topic))
    && ['none','city','zone','weight'].includes(context.expectedField) && typeof context.previousQuestion === 'string'
    && context.previousQuestion.trim().length > 0;
  if (validDeliveredQuestionContext && Object.hasOwn(scenarioMatchers??{},context!.topic)) criteria[context!.topic] += ` Также учитывай доставленный вопрос в state: короткий ответ поля ${context!.expectedField} может продолжать эту тему. Это не предписанный выбор: новое намерение, запись и медицина относятся к своим темам, сомнение — manual_review.`;
  if (validDeliveredQuestionContext && context?.topic==='contour_lift' && context.expectedField==='city') {
    // Без разведения критериев служебный matcher города перетягивал ответ
    // на Contour-вопрос даже при корректном контексте в state.
    criteria.contour_lift += ' Также сюда относится ответ на ожидаемое поле города после доставленного вопроса Contour Lift: «Москва», «Каспийск», «в Москве», «в Каспийске». Клиент продолжает обсуждение стоимости Contour Lift, а не задаёт новый вопрос о географии приёма. Новый самостоятельный вопрос о месте приёма относится к which_city, запись, медицина и другие услуги — к своим темам.';
    if ('which_city' in criteria) {
      criteria.which_city = 'Клиент задаёт новый самостоятельный вопрос о географии приёма: в каком городе принимаете, где проходит приём, принимаете ли в Москве или Каспийске. Это не ответ на ожидаемое поле города после доставленного вопроса Contour Lift: короткое указание своего города продолжает contour_lift. При сомнении — manual_review.';
    }
  }

  // Спам отвечать не нужно вовсе — без этого варианта реклама попадёт в
  // ближайшую по смыслу тему и получит вежливый ответ клиники.
  criteria.spam = 'Реклама, предложение услуг клинике, продвижение, массовая рассылка, сотрудничество от чужих компаний. Отвечать не нужно.';
  // Явный запасной вариант. Без него модель вынуждена выбрать хоть
  // что-то и выбирает ближайшее по смыслу — ровно то, чего нельзя
  // допускать в клинике.
  criteria.manual_review = 'Сообщение не подходит ни под одну тему, непонятно сформулировано, содержит несколько разных вопросов сразу, или есть любое сомнение.';

  let answer: { choice?: string; confidence?: number; probabilities?: Record<string, number> };
  const body = JSON.stringify({
    model: JEV_MODEL,
    state: `Сообщение клиента в Instagram Direct клиники косметологии: "${message.slice(0, 1500)}"`
      + (validDeliveredQuestionContext ? `\nКонтекст последнего доставленного вопроса ассистента: ${JSON.stringify(context)}. Короткий ответ города может продолжать эту тему. Это не предписанный выбор: новый вопрос о городе приёма, запись, медицина или другая услуга относятся к своим темам; при сомнении выбери manual_review.` : ''),
    questions: { theme: { type: 'choice', criteria } },
  });

  // Повтор при СЕТЕВОМ сбое: мост до TypeSafe моргает, и одна неудачная
  // попытка стоит клиенту ответа — сообщение молча уходит в черновик, а в
  // журнале остаётся «классификатор недоступен: fetch failed». Так за один
  // вечер без ответа остались «Хочу записаться на ЛЛ» и «Запись».
  //
  // Повторяем только обрыв связи и таймаут. Отказ самого сервиса (4xx/5xx)
  // при повторе ответит то же самое — три одинаковых отказа лишь задержат
  // передачу администратору, а клиент всё это время ждёт.
  //
  // Весь цикл обязан укладываться в таймаут ВЫЗЫВАЮЩЕЙ стороны: канал ждёт
  // ответа 60 с, поэтому на попытку отводится не полный JEV_TIMEOUT_MS, а
  // доля от оставшегося бюджета. Иначе вторая попытка обрывается снаружи,
  // и повтор не успевает ничего дать.
  const RETRIES = [700, 2000];
  const BUDGET_MS = Number(process.env.JEV_BUDGET_MS || 50_000);
  const startedAt = Date.now();
  let lastErr = '';
  for (let attempt = 0; ; attempt++) {
    const left = BUDGET_MS - (Date.now() - startedAt);
    const perTry = Math.min(JEV_TIMEOUT_MS, Math.max(3_000, left - 1_000));
    try {
      const r = await fetch(`${JEV_URL}/v1/systemone`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${JEV_KEY}`,
          'Content-Type': 'application/json',
        },
        body,
        signal: AbortSignal.timeout(perTry),
        // @ts-expect-error — dispatcher не описан в типах DOM fetch,
        // но поддерживается рантаймом Node (undici).
        dispatcher: jevAgent,
      });
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        return fail(`классификатор ответил ${r.status}: ${text.slice(0, 200)}`);
      }
      const json = await r.json() as any;
      answer = json?.answers?.theme ?? {};
      if (attempt) console.log(`[AI] классификатор: ответил с попытки ${attempt + 1}`);
      break;
    } catch (e) {
      lastErr = (e as Error).message;
      const spent = Date.now() - startedAt;
      // Бюджет исчерпан — повторять бессмысленно: вызывающая сторона уже
      // почти оборвала запрос, и новая попытка просто не успеет.
      if (attempt >= RETRIES.length || spent + RETRIES[attempt] + 3_000 > BUDGET_MS) {
        // Сбой классификатора не должен превращаться в молчание: сообщение
        // уходит администратору, просто без подсказки по теме.
        return fail(`классификатор недоступен: ${lastErr}`);
      }
      console.warn(`[AI] классификатор недоступен (${lastErr}) — попытка ${attempt + 2} из ${RETRIES.length + 1}`);
      await new Promise(res => setTimeout(res, RETRIES[attempt]));
    }
  }

  const topic = answer.choice ?? null;
  const confidence = Number(answer.confidence ?? 0);
  const probabilities = answer.probabilities;

  if (!topic) return fail('классификатор не вернул тему');

  if (topic === 'spam') {
    return {
      ok: true, topic, template: null, confidence, probabilities,
      action: 'skipped', reply: null, reason: 'реклама — ответ не требуется',
    };
  }

  if (topic === 'manual_review') {
    return {
      ok: true, topic, template: null, confidence, probabilities,
      action: 'draft', reply: null,
      reason: 'тема не определена — нужен администратор',
    };
  }

  const template = templates.find(t => t.topic === topic) ?? null;
  if (!template) {
    // Модель вернула тему, которой нет среди шаблонов. Такое возможно,
    // если шаблон выключили между загрузкой и ответом.
    return {
      ok: true, topic, template: null, confidence, probabilities,
      action: 'draft', reply: null, reason: `шаблон темы «${topic}» не найден`,
    };
  }

  // Тема выключена — молчим. Проверка стоит до уверенности и до autosend:
  // владелец сказал «на это не отвечать», и черновик администратору здесь
  // тоже лишний — он означал бы ту же работу вручную.
  if (template.enabled === false) {
    return {
      ok: true, topic, template, confidence, probabilities,
      action: 'skipped', reply: null,
      reason: `тема «${template.title}» выключена — ответ не отправляется`,
    };
  }

  // Цены в тексте шаблона берём из прайса: написанная руками сумма —
  // это второй источник правды, который разъезжается с прайсом молча.
  const reply = render(renderPrices(template.body, await loadZoneCatalog(companyId)), clientName);

  // Низкая уверенность — черновик, даже если тема разрешена к автоответу.
  // Порядок проверок важен: сначала уверенность, потом права темы, иначе
  // в причине окажется «тема требует администратора» там, где на самом
  // деле модель сомневалась.
  if (confidence < AUTO_MIN) {
    return {
      ok: true, topic, template, confidence, probabilities,
      action: 'draft', reply,
      reason: `низкая уверенность (${confidence.toFixed(2)}) — нужна проверка`,
    };
  }

  if (!template.autosend) {
    return {
      ok: true, topic, template, confidence, probabilities,
      action: 'draft', reply, reason: 'тема требует подтверждения администратором',
    };
  }

  return {
    ok: true, topic, template, confidence, probabilities,
    action: 'sent', reply, reason: null,
  };
}

/**
 * Подставить имя клиента. Единственная поддерживаемая подстановка: всё
 * остальное должно быть написано в шаблоне буквально, иначе теряется смысл
 * «бот не выходит за одобренный текст».
 */
export function render(body: string, clientName?: string | null): string {
  const name = (clientName || '').trim();
  if (name) return body.replace(/\{name\}/g, name);
  // Имени нет: убираем плейсхолдер вместе с запятой и лишним пробелом
  // перед ним, чтобы не осталось «Здравствуйте, !». Схлопываем только
  // пробелы, не переносы: \s{2,} склеивал абзацы в одну строку, а вместе с
  // ними и разметку «--- фото: имя» — фото шаблона терялись.
  return body.replace(/,?[ \t]*\{name\}/g, '').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Записать решение в журнал. Ошибка записи не должна ломать ответ клиенту. */
export async function logDecision(
  companyId: string,
  d: Decision,
  opts: { channel?: string; threadId?: string | null; incoming: string },
): Promise<string|null> {
  try {
    const {rows}=await pool.query(
      `INSERT INTO ai.reply_log
         (company_id, channel, thread_id, incoming, topic, template_id,
          confidence, action, reply, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::text`,
      [
        companyId, opts.channel ?? 'instagram', opts.threadId ?? null,
        opts.incoming.slice(0, 4000), d.topic, d.template?.id ?? null,
        Number.isFinite(d.confidence) ? d.confidence : null,
        d.action, d.reply, d.reason,
      ],
    );
    return rows[0]?.id??null;
  } catch (e) {
    console.error('[ai] не удалось записать журнал:', (e as Error).message);
    return null;
  }
}
