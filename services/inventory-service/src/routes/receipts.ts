import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isoDate } from '../validators';
import { pool } from '../db';
import { authenticate, requireRole, HttpError } from '../middleware';

const router = Router();
router.use(authenticate);

const itemSchema = z.object({
  product_id: z.string().uuid(),
  qty: z.number().positive(),
  unit_cost: z.number().nonnegative().optional().default(0),
  expires_at: isoDate().nullable().optional(),
});

const createSchema = z.object({
  request_key: z.string().uuid().optional(),
  supplier_id: z.string().uuid().nullable().optional(),
  warehouse_id: z.string().uuid().optional(),
  invoice_number: z.string().max(100).nullable().optional(),
  invoice_number_kind: z.enum(['manual', 'internal']).optional().default('manual'),
  invoice_date: isoDate().optional(),
  notes: z.string().max(2000).nullable().optional(),
  items: z.array(itemSchema).min(1).max(500),
}).refine((value) => value.invoice_number_kind !== 'internal' || !value.invoice_number?.trim(), {
  message: 'Очистите номер поставщика перед выбором внутреннего номера', path: ['invoice_number'],
});

/**
 * POST /api/inventory/receipts — приход партии расходников.
 * Создаёт supplier_invoice + N stock_lots + N stock_movements (type=receipt)
 * в одной транзакции. Если warehouse_id не указан — берётся default склад компании.
 */
router.post('/', requireRole(['owner', 'admin']), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const input = createSchema.parse(req.body);
    const companyId = req.auth!.company_id;

    if (input.invoice_number_kind === 'internal' && !input.request_key) {
      throw new HttpError(400, 'request_key required for internal receipt');
    }
    await client.query('BEGIN');
    if (input.request_key) {
      // ON CONFLICT ждёт незавершённый запрос с тем же ключом. Ответ виден только после COMMIT.
      const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const reserved = await client.query(
        `INSERT INTO inventory.receipt_requests(company_id, request_key, fingerprint)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING request_key`,
        [companyId, input.request_key, fingerprint],
      );
      if (!reserved.rowCount) {
        const previous = await client.query(
          `SELECT fingerprint, response FROM inventory.receipt_requests WHERE company_id = $1 AND request_key = $2`,
          [companyId, input.request_key],
        );
        if (previous.rows[0].fingerprint !== fingerprint) throw new HttpError(409, 'request key payload mismatch', 'IDEMPOTENCY_CONFLICT');
        await client.query('COMMIT');
        return res.status(201).json(previous.rows[0].response);
      }
    }

    // Определяем склад
    let warehouseId = input.warehouse_id;
    if (!warehouseId) {
      const wh = await client.query(
        `SELECT id FROM inventory.warehouses WHERE company_id = $1 AND is_default = TRUE LIMIT 1`,
        [companyId],
      );
      if (!wh.rows[0]) throw new HttpError(400, 'no default warehouse for company', 'NO_DEFAULT_WAREHOUSE');
      warehouseId = wh.rows[0].id;
    } else {
      const wh = await client.query(
        `SELECT id FROM inventory.warehouses WHERE company_id = $1 AND id = $2`,
        [companyId, warehouseId],
      );
      if (!wh.rows[0]) throw new HttpError(400, 'warehouse not found', 'INVALID_WAREHOUSE');
    }

    if (input.supplier_id) {
      const supplier = await client.query(
        `SELECT id FROM inventory.suppliers WHERE company_id = $1 AND id = $2`,
        [companyId, input.supplier_id],
      );
      if (!supplier.rows[0]) throw new HttpError(400, 'supplier not found', 'INVALID_SUPPLIER');
    }

    // Проверка product_ids принадлежат компании
    const productIds = input.items.map((i) => i.product_id);
    const productsRes = await client.query(
      `SELECT id FROM inventory.products WHERE company_id = $1 AND id = ANY($2::uuid[])`,
      [companyId, productIds],
    );
    if (productsRes.rows.length !== new Set(productIds).size) {
      throw new HttpError(400, 'some product ids invalid', 'INVALID_PRODUCTS');
    }

    const totalAmount = input.items.reduce((acc, it) => acc + it.qty * (it.unit_cost ?? 0), 0);

    // День по Москве совпадает с invoice_date; счётчик откатывается вместе с приёмкой.
    const dateRes = await client.query(
      `SELECT COALESCE($1::date, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Moscow')::date)::text AS day`,
      [input.invoice_date ?? null],
    );
    const invoiceDate = dateRes.rows[0].day;
    let invoiceNumber = input.invoice_number ?? null;
    if (input.invoice_number_kind === 'internal') {
      const counter = await client.query(
        `INSERT INTO inventory.receipt_number_counters(company_id, invoice_date, last_number)
         VALUES ($1, $2::date, 1)
         ON CONFLICT (company_id, invoice_date) DO UPDATE
           SET last_number = inventory.receipt_number_counters.last_number + 1
         RETURNING last_number::text AS number`,
        [companyId, invoiceDate],
      );
      invoiceNumber = `ВН-${invoiceDate.replace(/-/g, '')}-${counter.rows[0].number.padStart(6, '0')}`;
    }

    // Накладная
    const invRes = await client.query(
      `INSERT INTO inventory.supplier_invoices
         (company_id, supplier_id, warehouse_id, invoice_number, invoice_date, total_amount, notes, created_by, invoice_number_kind)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9)
       RETURNING id, invoice_number, invoice_number_kind, invoice_date::text, total_amount::float8 AS total_amount`,
      [
        companyId,
        input.supplier_id ?? null,
        warehouseId,
        invoiceNumber,
        invoiceDate,
        totalAmount,
        input.notes ?? null,
        req.auth!.sub,
        input.invoice_number_kind,
      ],
    );
    const invoice = invRes.rows[0];

    // Партии + движения
    const lotResults: unknown[] = [];
    for (const it of input.items) {
      const lotRes = await client.query(
        `INSERT INTO inventory.stock_lots
           (company_id, product_id, warehouse_id, supplier_id, source_invoice_id,
            qty_received, qty_remaining, unit_cost, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8::date)
         RETURNING id, product_id, qty_received::float8 AS qty_received, unit_cost::float8 AS unit_cost`,
        [
          companyId, it.product_id, warehouseId,
          input.supplier_id ?? null, invoice.id,
          it.qty, it.unit_cost ?? 0, it.expires_at ?? null,
        ],
      );
      const lot = lotRes.rows[0];
      lotResults.push(lot);

      await client.query(
        `INSERT INTO inventory.stock_movements
           (company_id, product_id, lot_id, warehouse_id, movement_type, qty,
            unit_cost, source_type, source_id, created_by)
         VALUES ($1, $2, $3, $4, 'receipt', $5, $6, 'supplier_invoice', $7, $8)`,
        [
          companyId, it.product_id, lot.id, warehouseId,
          it.qty, it.unit_cost ?? 0, invoice.id, req.auth!.sub,
        ],
      );
    }

    const response = { invoice, lots: lotResults };
    if (input.request_key) {
      await client.query(
        `UPDATE inventory.receipt_requests SET response = $3::jsonb WHERE company_id = $1 AND request_key = $2`,
        [companyId, input.request_key, JSON.stringify(response)],
      );
    }
    await client.query('COMMIT');
    res.status(201).json(response);
  } catch (e) {
    await client.query('ROLLBACK');
    next(e);
  } finally {
    client.release();
  }
});

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         si.id, si.invoice_number, si.invoice_number_kind, si.invoice_date::text, si.total_amount::float8 AS total_amount,
         si.notes, si.created_at,
         s.name AS supplier_name,
         w.name AS warehouse_name,
         (SELECT COUNT(*)::int FROM inventory.stock_lots sl WHERE sl.source_invoice_id = si.id) AS items_count
       FROM inventory.supplier_invoices si
       LEFT JOIN inventory.suppliers s ON s.id = si.supplier_id
       LEFT JOIN inventory.warehouses w ON w.id = si.warehouse_id
       WHERE si.company_id = $1
       ORDER BY si.invoice_date DESC, si.created_at DESC
       LIMIT 100`,
      [req.auth!.company_id],
    );
    res.json({ items: rows });
  } catch (e) { next(e); }
});

router.get('/by-request/:key', async (req, res, next) => {
  try {
    const key = z.string().uuid().parse(req.params.key);
    const result = await pool.query(
      `SELECT response FROM inventory.receipt_requests WHERE company_id = $1 AND request_key = $2`,
      [req.auth!.company_id, key],
    );
    if (!result.rows[0]?.response) throw new HttpError(404, 'receipt request not found');
    res.json(result.rows[0].response);
  } catch (e) { next(e); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const invoice = await pool.query(
      `SELECT id, invoice_number, invoice_number_kind, invoice_date::text,
              total_amount::float8 AS total_amount
       FROM inventory.supplier_invoices WHERE company_id = $1 AND id = $2`,
      [req.auth!.company_id, id],
    );
    if (!invoice.rows[0]) throw new HttpError(404, 'receipt not found');
    const lots = await pool.query(
      `SELECT id, product_id, qty_received::float8 AS qty_received, unit_cost::float8 AS unit_cost
       FROM inventory.stock_lots WHERE company_id = $1 AND source_invoice_id = $2 ORDER BY id`,
      [req.auth!.company_id, id],
    );
    res.json({ invoice: invoice.rows[0], lots: lots.rows });
  } catch (e) { next(e); }
});

export default router;
