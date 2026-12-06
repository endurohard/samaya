-- История добавляется только для новых действий: существующие проводки не переписываем.
CREATE TABLE finance.operation_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id UUID NOT NULL,
  operation_id UUID NOT NULL REFERENCES finance.operations(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  actor_user_id UUID NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  before JSONB,
  after JSONB NOT NULL
);
CREATE INDEX idx_operation_audit_history
  ON finance.operation_audit(company_id, operation_id, id);
CREATE INDEX idx_operation_audit_report
  ON finance.operation_audit(company_id, changed_at DESC, id DESC);

CREATE FUNCTION finance.reject_audit_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Финансовую историю нельзя изменять или удалять';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER operation_audit_immutable BEFORE UPDATE OR DELETE ON finance.operation_audit
  FOR EACH ROW EXECUTE FUNCTION finance.reject_audit_mutation();
-- TRUNCATE не вызывает row-триггеры; отдельный запрет действует и при CASCADE.
CREATE TRIGGER operation_audit_no_truncate BEFORE TRUNCATE ON finance.operation_audit
  FOR EACH STATEMENT EXECUTE FUNCTION finance.reject_audit_mutation();

CREATE FUNCTION finance.record_operation_audit() RETURNS TRIGGER AS $$
DECLARE
  actor UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Проводки нельзя удалять физически: используйте сторно';
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) = to_jsonb(NEW) THEN
    RETURN NEW;
  END IF;
  actor := NULLIF(current_setting('finance.actor_user_id', TRUE), '')::uuid;
  IF TG_OP = 'INSERT' THEN
    actor := COALESCE(actor, NEW.created_by_user_id);
  END IF;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Не указан сотрудник, изменяющий финансовую проводку';
  END IF;
  INSERT INTO finance.operation_audit(company_id, operation_id, action, actor_user_id, before, after)
  VALUES (NEW.company_id, NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'create'
         WHEN NOT OLD.is_deleted AND NEW.is_deleted THEN 'delete'
         ELSE 'update' END,
    actor, CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END, to_jsonb(NEW));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER operation_audit_record AFTER INSERT OR UPDATE ON finance.operations
  FOR EACH ROW EXECUTE FUNCTION finance.record_operation_audit();
CREATE TRIGGER operation_no_hard_delete BEFORE DELETE ON finance.operations
  FOR EACH ROW EXECUTE FUNCTION finance.record_operation_audit();
