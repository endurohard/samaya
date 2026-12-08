// Opaque permit is only a lookup key, never caller approval. Salon rechecks
// current tenant/owner/settings/payload and atomically claims each wire part.
const companyId = () => process.env.DEFAULT_COMPANY_ID || '';
const salonURL = () => process.env.SALON_SERVICE_URL || 'http://salon-service:3002';
const token = () => process.env.SALON_INTERNAL_TOKEN || process.env.INTERNAL_TOKEN || '';

export async function authorizeScenario(target, scenario, payload, consume = false) {
  try {
    if (target?.kind !== 'dm' || process.env.INSTAGRAM_AUTOREPLY !== 'true' || !companyId() || !token()
        || typeof scenario?.permit !== 'string' || !/^[a-f0-9]{64}$/.test(scenario.permit)
        || !Number.isSafeInteger(scenario.part_index) || scenario.part_index < 0
        || !payload || !['text', 'photo'].includes(payload.type)) return false;
    if (payload.type === 'text' && (typeof payload.text !== 'string' || !payload.text || payload.text.length > 1000)) return false;
    if (payload.type === 'photo' && (typeof payload.asset !== 'string'
        || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(payload.asset)
        || !/^[a-f0-9]{64}$/.test(payload.sha256))) return false;
    const r = await fetch(`${salonURL()}/api/salons/ai/scenario-authorize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ permit: scenario.permit, company_id: companyId(), channel: 'instagram',
        thread_id: target.id, recipient_id: target.id, part_index: scenario.part_index, payload, consume }),
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}
