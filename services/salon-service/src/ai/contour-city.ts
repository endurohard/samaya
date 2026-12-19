import { pool } from '../db';
import { render } from './classifier';
import type { Decision, DeliveredQuestionContext } from './classifier';
import { loadAskParts, loadZoneCatalog } from './price-dialog';
import { parseCity, parsePriceZones } from './price';

const CITY_ONLY = /^\s*(?:а\s+)?(?:в\s+)?(?:москв[ае]?|каспийск[е]?)\s*[!.?]*\s*$/iu;

/** Меняем ровно один денежный токен, а не цифры в описании Morpheus 8. */
export function renderContourCity(body: string, amount: number): string | null {
  const money = /\{цена:contour_lift\}|(?<![\d.,])\d+(?:[ .,\u00a0\u202f]\d{3})*\s*(?:₽|руб(?:лей|ля|ль)?\.?)(?![а-яё])/giu;
  if ((body.match(money) ?? []).length !== 1) return null;
  return body.replace(money, `${amount.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} ₽`);
}

/** Здесь не выбирается услуга: эта ветка применяется только к решению Jev. */
export async function contourCityDecision(companyId: string, text: string, d: Decision, clientName?: string | null, continuation = false): Promise<Decision> {
  if (!d.ok || d.topic !== 'contour_lift' || !d.template || d.action === 'skipped') return d;
  // Не меняем выбранную тему, но запрещаем частичный ответ на смешанный запрос.
  const zones = parsePriceZones(text);
  if (zones.some(z => z === 'chin' || z === 'contour_lift') && zones.some(z => z !== 'chin' && z !== 'contour_lift')) {
    return { ...d, action: 'draft', reply: null, reason: 'смешанный запрос Contour Lift требует администратора — частичная цена запрещена' };
  }
  if (CITY_ONLY.test(text) && !continuation) return { ...d, action: 'draft', reply: null, reason: 'нет доставленного вопроса Contour Lift — нужен администратор' };
  const city = parseCity(text);
  if (!city) return { ...d, reply: (await loadAskParts(companyId)).city };
  // Для новой услуги встроенный прайс запрещён: отсутствие DB-цены — человек.
  const zone = (await loadZoneCatalog(companyId)).get('contour_lift');
  const amount = zone?.flat?.[city === 'kaspiysk' ? 0 : 1];
  const reply = zone && !zone.byWeight && amount != null && Number.isFinite(amount) && amount > 0
    ? renderContourCity(d.template.body, amount) : null;
  if (!reply) return { ...d, action: 'draft', reply: null, reason: 'городская цена Contour Lift или формат шаблона недоступны — нужен администратор' };
  return { ...d, reply: render(reply, clientName) };
}

/** Последнее РЕАЛЬНОЕ исходящее, а не draft или одно решение action=sent.
 * Оба времени строго после решения: поздний импорт старого вопроса и сдвиг
 * часов провайдера не доказывают новую доставку. При равенстве — fail closed.
 */
export const CONTOUR_CITY_CONTEXT_SQL = `SELECT l.topic, l.action, l.reply,
       COALESCE((SELECT (m.body = l.reply OR (
                          -- Только склейка из Graph: ключи DOM и входящих не доказывают отправку.
                          l.channel='instagram' AND l.topic='contour_lift' AND l.action='sent'
                          AND m.author_name='Ассистент' AND m.author_id IS NULL AND m.msg_type='text'
                          AND length(m.ig_id) BETWEEN 1 AND 2048 AND m.ig_id !~ '[[:space:]]|^dm:'
                          AND NOT starts_with(m.ig_id, m.thread_id || '_')
                          AND EXISTS (
                            SELECT 1 FROM ai.welcome_settings w
                            JOIN instagram.welcome_claims c ON c.company_id=w.company_id
                            WHERE w.company_id=l.company_id AND c.thread_id=l.thread_id
                              AND c.claimed_at > l.created_at AND c.claimed_at < m.sent_at AND c.claimed_at < m.created_at
                              AND btrim(w.approved_body) <> ''
                              AND m.body = w.approved_body || chr(10) || chr(10) || l.reply
                          )))
                        AND m.sent_at > l.created_at AND m.created_at > l.created_at
                        AND m.sent_at > now() - interval '30 minutes'
                   FROM instagram.messages m
                  WHERE m.company_id = l.company_id AND m.thread_id = l.thread_id AND m.from_me
                  ORDER BY m.sent_at DESC, m.created_at DESC, m.ig_id DESC LIMIT 1), false) AS delivered
  FROM ai.reply_log l
 WHERE l.company_id = $1 AND l.channel = $2 AND l.thread_id = $3
   AND l.created_at > now() - interval '30 minutes'
   AND (NOT EXISTS (SELECT 1 FROM ai.dialog_scenario s WHERE s.company_id=$1 AND s.channel=$2 AND s.thread_id=$3)
     OR EXISTS (SELECT 1 FROM ai.dialog_scenario s WHERE s.company_id=$1 AND s.channel=$2 AND s.thread_id=$3
       AND s.owner='contour' AND NOT s.historical AND s.expires_at > clock_timestamp()
       AND l.topic='contour_lift' AND l.reply IS NOT NULL AND l.created_at >= s.activated_at))
 ORDER BY l.created_at DESC LIMIT 1`;

export async function contextualContourCity(companyId: string, channel: string, threadId: string, text: string): Promise<DeliveredQuestionContext | 'undelivered' | null> {
  // Только поле города: новый живот/ноги, запись и медицина не перехватываются.
  if (channel !== 'instagram' || !CITY_ONLY.test(text)) return null;
  const { rows } = await pool.query(CONTOUR_CITY_CONTEXT_SQL, [companyId, channel, threadId]);
  const previous = rows[0];
  if (previous?.topic !== 'contour_lift'
    || previous.reply !== (await loadAskParts(companyId)).city) return null;
  // Наличие текущего Contour-вопроса без доставки — не отсутствие сценария:
  // иначе короткий город воскресит оставшийся в price_dialog опрос ног.
  if (previous.action !== 'sent' || previous.delivered !== true) return 'undelivered';
  // История — данные для выбора Jev, а не синтетическое решение confidence=1.
  return { topic: 'contour_lift', previousQuestion: previous.reply, expectedField: 'city' };
}
