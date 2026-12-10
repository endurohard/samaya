// Порядок и defaults должны совпадать с createSchema inventory-service (не с порядком полей формы).
export function canonicalReceipt(input) {
  const out = {};
  for (const key of ['request_key','supplier_id','warehouse_id','invoice_number']) if (input[key] !== undefined) out[key] = input[key];
  out.invoice_number_kind = input.invoice_number_kind ?? 'manual';
  for (const key of ['invoice_date','notes']) if (input[key] !== undefined) out[key] = input[key];
  out.items = input.items.map(item => {
    const result = {product_id:item.product_id, qty:item.qty, unit_cost:item.unit_cost ?? 0};
    if (item.expires_at !== undefined) result.expires_at = item.expires_at;
    return result;
  });
  return JSON.stringify(out);
}
export async function receiptFingerprint(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalReceipt(input)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
}
// PostgreSQL numeric округляет десятичную запись к ближайшему, половину — от нуля.
// toFixed/Math.round на двоичном float дают другой результат, например для 1.005.
function pgNumeric(value, scale) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = BigInt(whole + fraction);
  const shift = scale + Number(exponent) - fraction.length;
  const rounded = shift >= 0 ? digits * 10n ** BigInt(shift) : (digits + 10n ** BigInt(-shift) / 2n) / 10n ** BigInt(-shift);
  return Number(rounded) / 10 ** scale;
}
export function receiptPrecisionValid(items) {
  return items.every(it => [[it.qty,3],[it.unit_cost ?? 0,2]].every(([value,scale]) => {
    const [mantissa,exponent='0'] = String(value).toLowerCase().split('e');
    return Number.isFinite(value) && value >= 0 && (mantissa.split('.')[1]?.length ?? 0) - Number(exponent) <= scale;
  }));
}
function receiptTotal(items) {
  const total = items.reduce((sum,it) => sum + BigInt(Math.round(pgNumeric(it.qty,3)*1000)) * BigInt(Math.round(pgNumeric(it.unit_cost ?? 0,2)*100)),0n);
  return Number((total+500n)/1000n)/100;
}
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
function requireProof(condition) { if (!condition) throw new Error('Сохранённое поступление не соответствует исходному запросу'); }
export function savedReceiptProof(response, payload, identity) {
  const invoice = response?.invoice, lots = response?.lots;
  const [company,user] = identity.split(':');
  requireProof(invoice && uuid(invoice.id) && invoice.company_id === company && invoice.created_by === user && uuid(invoice.warehouse_id));
  requireProof(invoice.supplier_id === (payload.supplier_id ?? null) && invoice.notes === (payload.notes ?? null));
  if (payload.warehouse_id) requireProof(invoice.warehouse_id === payload.warehouse_id);
  requireProof(day(invoice.invoice_date) && (!payload.invoice_date || invoice.invoice_date === payload.invoice_date));
  requireProof(invoice.invoice_number_kind === (payload.invoice_number_kind ?? 'manual'));
  if (invoice.invoice_number_kind === 'internal') {
    requireProof(typeof invoice.invoice_number === 'string' && new RegExp('^ВН-' + invoice.invoice_date.replaceAll('-','') + '-[0-9]{6,}$').test(invoice.invoice_number));
  } else requireProof(invoice.invoice_number === (payload.invoice_number ?? null));
  requireProof(receiptPrecisionValid(payload.items));
  requireProof(typeof invoice.total_amount === 'number' && invoice.total_amount === receiptTotal(payload.items));
  requireProof(Array.isArray(lots) && lots.length === payload.items.length && new Set(lots.map(l=>l.id)).size === lots.length);
  const actual = lots.map(lot => {
    requireProof(uuid(lot.id) && lot.company_id === company && lot.source_invoice_id === invoice.id && lot.warehouse_id === invoice.warehouse_id && lot.supplier_id === invoice.supplier_id);
    requireProof(typeof lot.qty_received === 'number' && lot.qty_received > 0 && typeof lot.unit_cost === 'number' && lot.unit_cost >= 0);
    requireProof(lot.expires_at === null || day(lot.expires_at));
    return JSON.stringify([lot.product_id,lot.qty_received,lot.unit_cost,lot.expires_at]);
  }).sort();
  const expected = payload.items.map(it=>JSON.stringify([it.product_id,pgNumeric(it.qty,3),pgNumeric(it.unit_cost ?? 0,2),it.expires_at ?? null])).sort();
  requireProof(JSON.stringify(actual) === JSON.stringify(expected));
  // Сравниваем весь канонический снимок, а не лишь id/номер двух ответов.
  return JSON.stringify({invoice:[invoice.id,company,user,invoice.warehouse_id,invoice.supplier_id,invoice.notes,invoice.invoice_number,invoice.invoice_number_kind,invoice.invoice_date,invoice.total_amount],lots:lots.map(l=>[l.id,l.product_id,l.qty_received,l.unit_cost,l.expires_at]).sort((a,b)=>a[0].localeCompare(b[0]))});
}
export async function boundReceiptProof(response, payload, identity) {
  requireProof(response?.request?.key === payload.request_key);
  requireProof(response.request.fingerprint === await receiptFingerprint(payload));
  return savedReceiptProof(response,payload,identity);
}
