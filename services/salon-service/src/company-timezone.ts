// Как в booking-service: зона безопасна, только если её приняли и PostgreSQL, и Intl.
export function intlCompanyTimezone(timezone?: string | null): string | null {
  if (!timezone) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return timezone;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}