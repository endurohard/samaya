// Отсутствующий бит старого JWT не даёт нового ограниченного доступа к оплате.
export function canAcceptBookingPayment(claims) {
  if (claims?.role === 'owner') return true;
  if (!['admin', 'master'].includes(claims?.role)) return false;
  const permissions = claims.permissions;
  return permissions?.['bookings.edit'] === true
    && (permissions['bookings.accept_payment'] === true
      || (permissions['finance.view'] === true && permissions['finance.manage'] === true));
}

export const BOOKING_PAYMENT_PERMISSION_MESSAGE = 'Для оплаты записи нужно право «Принимать оплату записи». Обратитесь к владельцу.';
