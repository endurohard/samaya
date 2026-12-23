-- Снимок проверки в Instagram Web, не текущее состояние прочтения в CRM.
CREATE TABLE instagram.assistant_unread_results (
  company_id uuid NOT NULL,
  thread_id text NOT NULL,
  ig_id text NOT NULL REFERENCES instagram.messages(ig_id) ON UPDATE CASCADE ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('confirmed','already','unconfirmed','failed','changed')),
  checked_at timestamptz NOT NULL,
  PRIMARY KEY (company_id,thread_id,ig_id)
);
CREATE INDEX ig_assistant_report_idx ON instagram.messages (company_id,sent_at DESC,ig_id DESC)
  WHERE from_me AND author_id IS NULL AND author_name='Ассистент';
