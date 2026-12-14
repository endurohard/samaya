import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { verifyAccess, type AccessPayload } from './jwt';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessPayload;
    }
  }
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'missing bearer token' });
  try {
    req.auth = await verifyAccess(h.slice(7));
    return next();
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }
}

export function requireRole(roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'unauthenticated' });
    if (!roles.includes(req.auth.role)) {
      return res.status(403).json({ error: 'forbidden', required: roles });
    }
    return next();
  };
}

// RBAC: доступ по гранулярному праву (owner всегда). Fail-closed: нет claim permissions в токене → 403.
export function requirePermission(...keys: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'unauthenticated' });
    if (req.auth.role === 'owner') return next();
    const perms = req.auth.permissions;
    if (!perms) return res.status(403).json({ error: 'forbidden', code: 'PERMISSION_DENIED', required: keys });
    if (keys.some((k) => perms[k] === true)) return next();
    return res.status(403).json({ error: 'forbidden', code: 'PERMISSION_DENIED', required: keys });
  };
}

// Обычное редактирование не даёт кассу; старые full-finance JWT совместимы явно.
export function requireBookingPayment(req: Request, res: Response, next: NextFunction) {
  const auth = req.auth;
  if (!auth) return res.status(401).json({ error: 'unauthenticated' });
  const p = auth.permissions;
  if (auth.role === 'owner' || (['admin', 'master'].includes(auth.role) && p?.['bookings.edit'] === true
    && (p['bookings.accept_payment'] === true || (p['finance.view'] === true && p['finance.manage'] === true)))) return next();
  return res.status(403).json({ error: 'Для проведения записи нужно право «Принимать оплату записи» и редактирование записей',
    code: 'PAYMENT_PERMISSION_DENIED', required: 'bookings.accept_payment' });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'validation', details: err.flatten().fieldErrors });
  }
  // Невалидный JSON в теле запроса (body-parser) → 400, а не 500
  if (err instanceof SyntaxError && 'body' in (err as object)) {
    return res.status(400).json({ error: 'invalid_json' });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  // eslint-disable-next-line no-console
  console.error('[unhandled]', err);
  return res.status(500).json({ error: 'internal' });
}
