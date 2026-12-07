import { createHash, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

// Контекст создаёт только poller после проверки getUpdates и текущей группы.
// Сервисный body не является источником этой аттестации.
export type TelegramManualIntent = Readonly<{
  companyId: string;
  actorId: number;
  chatId: string;
  messageId: number;
  targetId: string;
}>;

export async function telegramManualProof(
  intent: TelegramManualIntent, operation: string, body: string | Buffer,
): Promise<string> {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('Не настроена подпись ручного ответа');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    company_id: intent.companyId, target_id: intent.targetId, operation,
    content_sha256: createHash('sha256').update(body).digest('hex'),
    tg_chat_id: intent.chatId, tg_message_id: intent.messageId,
  }).setProtectedHeader({ alg: 'HS256' })
    .setIssuer('samaya-salon-telegram').setAudience('samaya-instagram-manual')
    .setSubject(`telegram:${intent.actorId}`).setIssuedAt(now).setExpirationTime(now + 60)
    .setJti(randomUUID()).sign(new TextEncoder().encode(secret));
}
