-- Migration: 00003_indexes_and_triggers.sql
-- KosMate v1.2 — Index performa & FK covering, trigger updated_at/immutability/audit/signup, dan helper private.

-- Optimasi households & profile_sensitive_details (FK covering)
CREATE INDEX idx_households_created_by ON public.households(created_by);
CREATE INDEX idx_psd_active_household ON public.profile_sensitive_details(active_household_id);

-- Optimasi RLS & Membership Lookup
CREATE INDEX idx_hm_user_status ON public.household_members(user_id, status);
CREATE INDEX idx_hm_household_status ON public.household_members(household_id, status);

-- Optimasi Validasi Undangan & FK covering
CREATE INDEX idx_invitations_household_status ON public.household_invitations(household_id, status);
CREATE INDEX idx_invitations_expires_at ON public.household_invitations(expires_at) WHERE status = 'pending';
CREATE INDEX idx_invitations_created_by ON public.household_invitations(created_by);
CREATE INDEX idx_invitations_accepted_by ON public.household_invitations(accepted_by);
CREATE INDEX idx_invitations_revoked_by ON public.household_invitations(revoked_by);

-- Optimasi Pengeluaran, Laporan Bulanan & composite FK covering
CREATE INDEX idx_expenses_hh_status_date ON public.expenses(household_id, status, expense_date DESC);
CREATE INDEX idx_expenses_hh_active_cat_date ON public.expenses(household_id, category, expense_date DESC) WHERE status = 'active';
CREATE INDEX idx_expenses_root_version ON public.expenses(root_expense_id, version DESC);
CREATE INDEX idx_expenses_root_hh ON public.expenses(root_expense_id, household_id);
CREATE INDEX idx_expenses_amends_hh ON public.expenses(amends_expense_id, household_id);
CREATE INDEX idx_expenses_superseded_hh ON public.expenses(superseded_by_id, household_id);
CREATE INDEX idx_expenses_hh_paid_by ON public.expenses(household_id, paid_by);
CREATE INDEX idx_expenses_created_by ON public.expenses(created_by);
CREATE INDEX idx_expenses_voided_by ON public.expenses(voided_by);

-- Optimasi Pembagian Tagihan
CREATE INDEX idx_expense_shares_expense_hh ON public.expense_shares(expense_id, household_id);
CREATE INDEX idx_expense_shares_hh_user ON public.expense_shares(household_id, user_id);

-- Optimasi Ledger, Riwayat, Eskalasi Settlement & FK covering
CREATE INDEX idx_settlements_hh_status_date ON public.settlements(household_id, status, payment_date DESC);
CREATE INDEX idx_settlements_pending_hh ON public.settlements(household_id, payer_id, payee_id) WHERE status = 'pending';
CREATE INDEX idx_settlements_pending_escalated ON public.settlements(household_id, escalated_at DESC) WHERE status = 'pending' AND escalated_at IS NOT NULL;
CREATE INDEX idx_settlements_reversal_hh ON public.settlements(reversal_of_id, household_id);
CREATE INDEX idx_settlements_hh_payer ON public.settlements(household_id, payer_id);
CREATE INDEX idx_settlements_hh_payee ON public.settlements(household_id, payee_id);
CREATE INDEX idx_settlements_created_by ON public.settlements(created_by);
CREATE INDEX idx_settlements_confirmed_by ON public.settlements(confirmed_by);
CREATE INDEX idx_settlements_cancelled_by ON public.settlements(cancelled_by);
CREATE INDEX idx_settlements_reversed_by ON public.settlements(reversed_by);
CREATE INDEX idx_settlements_escalated_by ON public.settlements(escalated_by);

-- Optimasi Jadwal Piket, Indikator Overdue & FK covering
CREATE INDEX idx_chores_hh_active ON public.chores(household_id, is_active);
CREATE INDEX idx_chores_created_by ON public.chores(created_by);
CREATE INDEX idx_chore_assign_chore_hh ON public.chore_assignments(chore_id, household_id);
CREATE INDEX idx_chore_assign_hh_status_due ON public.chore_assignments(household_id, status, due_at ASC);
CREATE INDEX idx_chore_assign_hh_user_status_due ON public.chore_assignments(household_id, assigned_to, status, due_at ASC);
CREATE INDEX idx_chore_assign_completed_by ON public.chore_assignments(completed_by);

-- Optimasi Audit Logs & FK covering
CREATE INDEX idx_audit_logs_hh_created ON public.audit_logs(household_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs(household_id, entity_type, entity_id);
CREATE INDEX idx_audit_logs_actor_id ON public.audit_logs(actor_id);

-- ---------------------------------------------------------------------------
-- Helper Keamanan & Konkurensi (schema private; non-exposed HTTP)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.is_household_member(p_household_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = (SELECT auth.uid())
      AND hm.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION private.is_household_admin(p_household_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = (SELECT auth.uid())
      AND hm.status = 'active'
      AND hm.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION private.acquire_household_ledger_lock(p_household_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_household_id::TEXT, 202601)
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.today_in_household_tz(p_household_id UUID)
RETURNS DATE
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT (pg_catalog.now() AT TIME ZONE COALESCE(
    (SELECT h.timezone FROM public.households h WHERE h.id = p_household_id),
    'Asia/Jakarta'
  ))::DATE;
$$;

-- ---------------------------------------------------------------------------
-- Trigger updated_at otomatis
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_psd_updated_at
  BEFORE UPDATE ON public.profile_sensitive_details
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_households_updated_at
  BEFORE UPDATE ON public.households
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_hm_updated_at
  BEFORE UPDATE ON public.household_members
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_invitations_updated_at
  BEFORE UPDATE ON public.household_invitations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_expenses_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_settlements_updated_at
  BEFORE UPDATE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_chores_updated_at
  BEFORE UPDATE ON public.chores
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TRIGGER trg_chore_assignments_updated_at
  BEFORE UPDATE ON public.chore_assignments
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- Trigger Immutability Ledger (anti-DELETE & anti-mutasi ilegal)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.prevent_immutable_ledger_delete_or_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: permanent delete is forbidden on %.%', TG_TABLE_SCHEMA, TG_TABLE_NAME;
  END IF;

  IF TG_TABLE_NAME IN ('expense_shares', 'audit_logs') THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: update is forbidden on %.%', TG_TABLE_SCHEMA, TG_TABLE_NAME;
  END IF;

  IF TG_TABLE_NAME = 'expenses' THEN
    IF OLD.status <> 'active' THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: cannot modify non-active expense row';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.household_id IS DISTINCT FROM OLD.household_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.paid_by IS DISTINCT FROM OLD.paid_by
       OR NEW.split_method IS DISTINCT FROM OLD.split_method
       OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.root_expense_id IS DISTINCT FROM OLD.root_expense_id
       OR NEW.amends_expense_id IS DISTINCT FROM OLD.amends_expense_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: core financial fields on expenses cannot be overwritten; use amend_expense_with_shares';
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'settlements' THEN
    IF OLD.status = 'cancelled' THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: cannot modify cancelled settlement row';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.household_id IS DISTINCT FROM OLD.household_id
       OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
       OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id
       OR NEW.payer_id IS DISTINCT FROM OLD.payer_id
       OR NEW.payee_id IS DISTINCT FROM OLD.payee_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: core financial fields on settlements cannot be overwritten';
    END IF;
    IF OLD.status = 'completed' AND (
      NEW.status IS DISTINCT FROM OLD.status
      OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
      OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by
      OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
      OR NEW.cancelled_by IS DISTINCT FROM OLD.cancelled_by
      OR OLD.reversed_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: completed settlement can only be stamped once for reversal';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_expenses_immutable
  BEFORE UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION private.prevent_immutable_ledger_delete_or_mutation();

CREATE TRIGGER trg_expense_shares_immutable
  BEFORE UPDATE OR DELETE ON public.expense_shares
  FOR EACH ROW EXECUTE FUNCTION private.prevent_immutable_ledger_delete_or_mutation();

CREATE TRIGGER trg_settlements_immutable
  BEFORE UPDATE OR DELETE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION private.prevent_immutable_ledger_delete_or_mutation();

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.prevent_immutable_ledger_delete_or_mutation();

-- ---------------------------------------------------------------------------
-- Auto-create public.profiles & public.profile_sensitive_details saat signup
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name TEXT;
BEGIN
  v_full_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'Pengguna'
  );
  IF pg_catalog.char_length(v_full_name) < 2 THEN
    v_full_name := 'Pengguna KosMate';
  END IF;

  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, v_full_name)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profile_sensitive_details (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Trigger audit otomatis mutasi admin pada households & household_invitations
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.trg_audit_admin_tables()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_action TEXT;
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF TG_TABLE_NAME = 'households' AND TG_OP = 'UPDATE' THEN
    v_action := 'household.updated';
    v_before := pg_catalog.jsonb_build_object(
      'name', OLD.name,
      'description', OLD.description,
      'address', OLD.address,
      'timezone', OLD.timezone
    );
    v_after := pg_catalog.jsonb_build_object(
      'name', NEW.name,
      'description', NEW.description,
      'address', NEW.address,
      'timezone', NEW.timezone
    );
    INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
    VALUES (NEW.id, (SELECT auth.uid()), v_action, 'household', NEW.id, v_before, v_after);
  ELSIF TG_TABLE_NAME = 'household_invitations' THEN
    IF TG_OP = 'INSERT' THEN
      v_action := 'invitation.created';
      v_after := pg_catalog.jsonb_build_object(
        'code_hint', NEW.code_hint,
        'role', NEW.role,
        'max_uses', NEW.max_uses,
        'expires_at', NEW.expires_at
      );
      INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
      VALUES (NEW.household_id, (SELECT auth.uid()), v_action, 'invitation', NEW.id, v_after);
    ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'revoked' THEN
      v_action := 'invitation.revoked';
      v_before := pg_catalog.jsonb_build_object('code_hint', OLD.code_hint, 'status', OLD.status);
      v_after := pg_catalog.jsonb_build_object('code_hint', NEW.code_hint, 'status', NEW.status);
      INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
      VALUES (NEW.household_id, (SELECT auth.uid()), v_action, 'invitation', NEW.id, v_before, v_after);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_households_audit
  AFTER UPDATE ON public.households
  FOR EACH ROW EXECUTE FUNCTION private.trg_audit_admin_tables();

CREATE TRIGGER trg_invitations_audit
  AFTER INSERT OR UPDATE ON public.household_invitations
  FOR EACH ROW EXECUTE FUNCTION private.trg_audit_admin_tables();
