-- Старый код не был закреплён за конкретным аккаунтом Telegram.
-- И код, и завершённая им привязка требуют повторной проверки из CRM.
ALTER TABLE inventory.low_stock_config
  ADD COLUMN link_chat_id bigint CHECK (link_chat_id BETWEEN 1 AND 9007199254740991);

UPDATE inventory.low_stock_config
SET link_hash = NULL, link_bot_hash = NULL, link_expires_at = NULL,
    telegram_chat_id = NULL, telegram_bot_hash = NULL
WHERE link_hash IS NOT NULL OR telegram_chat_id IS NOT NULL;

ALTER TABLE inventory.low_stock_config
  ADD CHECK ((link_hash IS NULL) = (link_chat_id IS NULL));
