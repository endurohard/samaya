import { pool } from './store.js';

// Called only with a provider response from the real sink, never from an HTTP
// request. Synthetic DOM messageKey is not proof of provider acceptance.
export async function persistScenarioPart(threadId, part, providerId, clientId, media) {
  if (typeof providerId !== 'string' || !providerId.trim() || providerId.length > 2048) throw new Error('Instagram не вернул id сообщения');
  const company = process.env.DEFAULT_COMPANY_ID || '';
  if (!company || !['text', 'image'].includes(part?.type) || (part.type === 'image' && !media?.rel)) throw new Error('неполное подтверждение части');
  const r = await pool.query(`INSERT INTO instagram.messages
      (ig_id,company_id,thread_id,client_id,from_me,body,msg_type,sent_at,author_name,
       media_path,media_name,media_mime,media_size)
    SELECT $1,$2,$3,$4,true,$5,$6,clock_timestamp(),'Ассистент',$7,$8,$9,$10
    WHERE EXISTS (SELECT 1 FROM instagram.threads WHERE company_id=$2 AND thread_id=$3)
    ON CONFLICT (ig_id) DO NOTHING RETURNING ig_id`,
  [providerId,company,threadId,clientId || null,part.type === 'text' ? part.text : '',
    part.type === 'text' ? 'text' : 'media',media?.rel || null,part.type === 'image' ? part.asset : null,
    media?.mime || null,media?.size || null]);
  if (r.rowCount !== 1) throw new Error('часть Instagram не сохранена с id провайдера');
}

export async function confirmScenarioDelivery(threadId, permit, parts, providerIds) {
  try {
    if (!Array.isArray(providerIds) || providerIds.length !== parts.length || !parts.length
        || !providerIds.every(id => typeof id === 'string' && !!id.trim())
        || new Set(providerIds).size !== providerIds.length) return false;
    const token = process.env.SALON_INTERNAL_TOKEN || process.env.INTERNAL_TOKEN || '';
    if (!token) return false;
    const r = await fetch(`${process.env.SALON_SERVICE_URL || 'http://salon-service:3002'}/api/salons/ai/scenario-delivered`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ permit,thread_id:threadId,channel:'instagram',parts,provider_ids:providerIds }),
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}
