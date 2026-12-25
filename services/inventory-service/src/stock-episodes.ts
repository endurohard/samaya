import type { PoolClient } from 'pg';

// Сканер и все складские транзакции берут одни и те же строки товаров
// в порядке id ДО чтения и блокировки партий. NO KEY UPDATE совместим
// с FK-проверками партий и предупреждений; SKIP LOCKED не задерживает сканер.
export async function lockStockProducts(
  client: PoolClient, productIds: readonly string[], companyId: string | null,
): Promise<string[]> {
  if (!productIds.length) return [];
  const { rows } = await client.query<{ id: string }>(`SELECT id FROM inventory.products
    WHERE id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR company_id = $2)
    ORDER BY id FOR NO KEY UPDATE ${companyId === null ? 'SKIP LOCKED' : ''}`, [productIds, companyId]);
  return rows.map(({ id }) => id);
}

// Проверяем итог операции один раз перед COMMIT. Временный избыток между
// строками инвентаризации и откат всей операции не должны гасить уведомление.
export async function closeReplenishedEpisodes(
  client: PoolClient, companyId: string, productIds: readonly string[],
): Promise<void> {
  if (!productIds.length) return;
  await client.query(`UPDATE inventory.low_stock_alerts a SET resolved_at = clock_timestamp()
    FROM inventory.products p
    WHERE a.company_id = $1 AND a.product_id = ANY($2::uuid[]) AND a.resolved_at IS NULL
      AND p.id = a.product_id AND p.company_id = a.company_id
      AND p.min_stock > 0 AND p.min_stock <> 'NaN'::numeric
      AND p.min_stock <= COALESCE((SELECT SUM(l.qty_remaining) FROM inventory.stock_lots l
        WHERE l.company_id = p.company_id AND l.product_id = p.id AND l.qty_remaining > 0), 0)`, [companyId, productIds]);
}