// Отдельный OS-процесс: ни module cache родителя, ни memory fixture владельца.
import { loadScenario } from '../../ai/dialog-scenario';
import { pool } from '../../db';
const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== '127.0.0.1' || url.port !== '56439' || url.pathname !== '/samaya_contour_city_test') throw new Error('Только локальная fixture БД');
// Изолируем только внешние эффекты; router, logDecision, ownership и price SQL — настоящие.
require.cache[require.resolve('../../ai/telegram')] = { exports: {
  notifyNeedsReply: async () => ({ok:true}), sendTelegram: async () => {throw new Error('Отправка запрещена');},
  telegramTarget: async () => null, tgDispatcher: () => undefined,
} } as any;
globalThis.fetch = (async (input: any) => {
  if (!String(input).endsWith('/v1/systemone')) throw new Error('Сеть в restart fixture запрещена');
  return {ok:true,json:async()=>({answers:{theme:{choice:'liposakciya_ruk',confidence:0.99}}})};
}) as any;
(async () => {
  try {
    const [company, thread] = process.argv.slice(2);
    const before = await loadScenario(company,'instagram',thread);
    const router = (await import('../../routes/ai')).default;
    const handler = (router as any).stack.find((s: any) => s.route?.path === '/reply').route.stack.at(-1).handle;
    let decision: any;
    await handler({body:{text:'Москва',channel:'instagram',thread_id:thread},auth:{company_id:company}},
      {json:(result: any) => {decision=result;}}, (error: Error) => {throw error;});
    const after = await loadScenario(company,'instagram',thread);
    console.log(JSON.stringify({before,decision,after}));
  } finally { await pool.end(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
