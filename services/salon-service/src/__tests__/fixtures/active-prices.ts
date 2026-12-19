import { BUILTIN_ZONES } from '../../ai/price';

// Сценарии с действующей ценой должны явно вернуть её из хранилища.
export function activePrices(sql: string) {
  const zones = [...BUILTIN_ZONES.values()];
  if (sql.includes('FROM ai.price_zones')) return { rows: zones.map(z => ({
    zone_key: z.key, title: z.title, by_weight: z.byWeight, note: z.note,
    price_kaspiysk: z.flat?.[0], price_moscow: z.flat?.[1],
  })) };
  if (sql.includes('FROM ai.price_steps')) return { rows: zones.flatMap(z => (z.steps ?? []).map(step => ({
    zone_key: z.key, max_weight: step.maxWeight, price_kaspiysk: step.price[0], price_moscow: step.price[1],
  }))) };
}
