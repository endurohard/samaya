import { jwtVerify } from 'jose';
import { timingSafeEqual } from 'crypto';

const NODE_ENV = process.env.NODE_ENV || 'development';
const DEFAULT_DEV_TOKEN = 'dev_internal_token';
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN || DEFAULT_DEV_TOKEN;
const JWT_SECRET = process.env.JWT_SECRET || '';

// Constant-time сравнение, чтобы не утекала длина/содержимое токена по времени ответа.
function tokenMatches(provided) {
  if (typeof provided !== 'string' || provided.length === 0) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(INTERNAL_TOKEN);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

if (NODE_ENV === 'production') {
  if (INTERNAL_TOKEN === DEFAULT_DEV_TOKEN) {
    console.error('[auth] FATAL: дефолтный INTERNAL_TOKEN в production');
    process.exit(1);
  }
  if (JWT_SECRET.length < 32) {
    console.error('[auth] FATAL: JWT_SECRET отсутствует или слишком короткий в production');
    process.exit(1);
  }
}

const secret = JWT_SECRET ? new TextEncoder().encode(JWT_SECRET) : null;
const ADMIN_ROLES = ['owner', 'admin'];
const staffRequests = new WeakSet();
const internalRequests = new WeakSet();
export const isVerifiedStaff = req => staffRequests.has(req);
export const isVerifiedInternal = req => internalRequests.has(req);

// Доступ: либо внутренний токен (service-to-service), либо Bearer JWT
// пользователя с правом на переписку.
//
// Проверяем ПРАВО, а не только роль: раньше здесь стоял жёсткий список
// ['owner','admin'], и сотруднику с ролью master переписку нельзя было
// открыть никакой настройкой — раздел молча отдавал пустой список.
// Роли owner/admin своей компании имеют права по умолчанию: отсутствие
// permissions у старого access JWT не снимает проверку tenant.
export async function authenticate(req, res, next) {
  if (tokenMatches(req.headers['x-internal-token'])) {
    internalRequests.add(req);
    return next();
  }

  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ') && secret) {
    try {
      const { payload } = await jwtVerify(h.slice(7), secret, { algorithms: ['HS256'] });
      if (payload.type === 'access' && typeof payload.sub === 'string' && payload.sub) {
        // Сервис обслуживает одну компанию: даже настоящий JWT другого tenant не даёт доступ.
        if (!process.env.DEFAULT_COMPANY_ID || payload.company_id !== process.env.DEFAULT_COMPANY_ID) {
          return res.status(403).json({ error: 'forbidden', message: 'Нет доступа к этой компании' });
        }
        const perms = payload.permissions || {};
        const isAdmin = ADMIN_ROLES.includes(payload.role);
        const canRead = isAdmin || perms['messages.view'] === true;
        if (canRead) {
          // Кто вошёл — нужно роуту отправки, чтобы подписать сообщение автором.
          req.user = {
            id: payload.sub,
            companyId: payload.company_id,
            role: payload.role,
            // Отправка — отдельное право: читать переписку может больше людей,
            // чем писать клиенту от имени клиники.
            canSend: isAdmin || perms['messages.send'] === true,
          };
          staffRequests.add(req);
          return next();
        }
        return res.status(403).json({
          error: 'forbidden',
          message: 'Нет доступа к переписке — требуется право «Переписка: чтение»',
        });
      }
    } catch {
      // невалидный токен → 401 ниже
    }
  }
  return res.status(401).json({ error: 'unauthorized' });
}

/**
 * Запретить изменяющие действия без права на отправку.
 *
 * Ставится на маршруты, которые пишут клиенту: отправка, черновики, кампания.
 */
export function requireSend(req, res, next) {
  // Внутренний токен: req.user не заполняется, это сервис-к-сервису.
  if (isVerifiedInternal(req)) return next();
  if (isVerifiedStaff(req) && req.user?.canSend) return next();
  return res.status(403).json({
    error: 'forbidden',
    message: 'Нет права отправлять сообщения клиентам',
  });
}
