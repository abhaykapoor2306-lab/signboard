-- Tenant isolation. Applied after every migration; safe to run repeatedly.
-- Request handlers read and write tenant data as the role app_tenant, which can only
-- see rows whose workspace_id matches the transaction's app.workspace_id setting.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    CREATE ROLE app_tenant NOLOGIN;
  END IF;
END $$;

DO $$ BEGIN
  EXECUTE format('GRANT app_tenant TO %I', current_user);
END $$;

GRANT USAGE ON SCHEMA public TO app_tenant;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM app_tenant;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables i USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id' AND i.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO app_tenant
         USING (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid)
         WITH CHECK (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_tenant', t);
  END LOOP;
END $$;

-- Money and audit history are read-only for tenants; the billing service writes them.
REVOKE INSERT, UPDATE, DELETE ON ledger, wallets, payments, invoices, provider_costs, audit_logs FROM app_tenant;
REVOKE ALL ON memberships, invites, api_keys FROM app_tenant;
GRANT SELECT ON memberships TO app_tenant;

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self ON workspaces;
CREATE POLICY tenant_self ON workspaces TO app_tenant
  USING (id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT ON workspaces TO app_tenant;

-- Names only, for assignee and author labels. Password hashes stay out of reach.
GRANT SELECT (id, name, email) ON users TO app_tenant;

CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
DROP TRIGGER IF EXISTS ledger_append_only ON ledger;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION forbid_change();
DROP TRIGGER IF EXISTS audit_append_only ON audit_logs;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_change();
