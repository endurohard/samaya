-- Последнее наблюдение входящего независимо от результата действия над меткой ответа.
CREATE TABLE instagram.assistant_incoming_results (
  company_id uuid NOT NULL,
  thread_id text NOT NULL,
  ig_id text NOT NULL REFERENCES instagram.messages(ig_id) ON UPDATE CASCADE ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('incoming_unread','incoming_read','incoming_unknown')),
  checked_at timestamptz NOT NULL,
  PRIMARY KEY (company_id,thread_id,ig_id)
);
