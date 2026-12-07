import { createHash } from 'node:crypto';
import { jwtVerify } from 'jose';
import { isVerifiedStaff, isVerifiedInternal } from './auth.js';
import { createManualContext } from './auto-reply-policy.js';

const PROOF_HEADER = 'x-instagram-manual-proof';
const TELEGRAM_OPERATIONS = new Set([
  '/api/instagram/send', '/api/instagram/send-media', '/api/instagram/send-shortcut',
]);
const secret = process.env.JWT_SECRET ? new TextEncoder().encode(process.env.JWT_SECRET) : null;

// Attestation связывает именно исходное тело, а не изменённый route/schema объект.
async function telegramActor(req, target) {
  const proof = req.headers[PROOF_HEADER];
  if (!isVerifiedInternal(req) || typeof proof !== 'string' || !secret
      || !TELEGRAM_OPERATIONS.has(req.path) || target.kind !== 'dm') throw new Error('proof');
  const { payload: p } = await jwtVerify(proof, secret, {
    algorithms: ['HS256'], issuer: 'samaya-salon-telegram', audience: 'samaya-instagram-manual',
    maxTokenAge: '60s', requiredClaims: ['iat', 'exp', 'jti', 'sub'],
  });
  const now = Math.floor(Date.now() / 1000);
  const hash = createHash('sha256').update(Buffer.isBuffer(req.body)
    ? req.body : Buffer.from(JSON.stringify(req.body))).digest('hex');
  if (!Number.isInteger(p.iat) || !Number.isInteger(p.exp) || p.iat > now || p.exp <= p.iat
      || p.exp - p.iat > 60 || !/^telegram:[0-9]+$/.test(p.sub)
      || typeof p.jti !== 'string' || !p.jti.trim()
      || !/^-?[0-9]+$/.test(String(p.tg_chat_id ?? ''))
      || !/^[0-9]+$/.test(String(p.tg_message_id ?? ''))
      || !process.env.DEFAULT_COMPANY_ID || p.company_id !== process.env.DEFAULT_COMPANY_ID
      || p.operation !== req.path || p.target_id !== target.id || p.content_sha256 !== hash) {
    throw new Error('proof');
  }
  return p.sub;
}

// Внешние source/manual/author не являются human intent. Наличие плохого proof
// всегда означает отказ, даже если у caller есть другой рабочий способ доступа.
export function manualRequest(targetOf, { staffOnly = false } = {}) {
  return async (req, res, next) => {
    try {
      const target = targetOf(req);
      if (!target || typeof target.id !== 'string' || !target.id || target.id.trim() !== target.id) {
        return res.status(400).json({ error: 'invalid_target', message: 'Нужен точный идентификатор получателя' });
      }
      let actorId;
      if (Object.hasOwn(req.headers, PROOF_HEADER)) {
        if (staffOnly) throw new Error('proof');
        actorId = await telegramActor(req, target);
      } else if (isVerifiedStaff(req) && req.user?.canSend
          && req.user.companyId === process.env.DEFAULT_COMPANY_ID && process.env.DEFAULT_COMPANY_ID) {
        actorId = req.user.id;
      } else if (!staffOnly && isVerifiedInternal(req)) {
        // Внутренние автоматические вызовы идут дальше БЕЗ manual capability.
        return next();
      } else {
        throw new Error('staff');
      }
      // source не может расширять доступ, но campaign намеренно только сужает его.
      if (req.body?.source === 'campaign') return next();
      req.manualContext = createManualContext({
        companyId: process.env.DEFAULT_COMPANY_ID, actorId, target,
      });
      return next();
    } catch {
      return res.status(403).json({
        error: 'manual_intent_forbidden',
        message: 'Ручное действие не подтверждено: войдите с правом отправки сообщений',
      });
    }
  };
}

// Proof имеет смысл лишь на трёх подписываемых маршрутах, не на campaign/admin API.
export function rejectUnsupportedManualProof(req, res, next) {
  const operation = req.originalUrl.split('?')[0];
  if (Object.hasOwn(req.headers, PROOF_HEADER) && !TELEGRAM_OPERATIONS.has(operation)) {
    return res.status(403).json({ error: 'manual_intent_forbidden' });
  }
  return next();
}

export const manualDM = manualRequest(req => ({ kind: 'dm', id: req.body?.thread_id }));
export const manualMedia = manualRequest(req => ({ kind: 'dm', id: req.query.thread_id }));
export const manualDraft = manualRequest(req => ({ kind: 'dm', id: req.params.id }));
export const manualComment = manualRequest(req => ({ kind: 'comment', id: req.params.id }));
export const manualLive = manualRequest(() => ({ kind: 'live', id: 'page' }), { staffOnly: true });
