-- Migration: 00004_rls_and_privileges.sql
-- KosMate v1.2 — Least-privilege GRANT/REVOKE matrix & RLS TO authenticated pada seluruh 11 tabel.

-- Default privileges ketat
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Schema access: private TIDAK diekspos PostgREST; USAGE hanya bagi role internal & authenticated
-- untuk evaluasi ekspresi RLS & CHECK constraint (bukan akses HTTP langsung)
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role, supabase_auth_admin;

REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA public FROM anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- Cabut seluruh default privileges tabel/sequence/fungsi
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- Khusus trigger auth & helper RLS / konstanta CHECK di schema private
GRANT EXECUTE ON FUNCTION private.handle_new_user() TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.is_household_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_household_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.max_transaction_amount_idr() TO authenticated;

-- Hak minimum tabel (penegakan baris tetap oleh RLS)
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profile_sensitive_details TO authenticated;
GRANT SELECT, UPDATE ON public.households TO authenticated;
GRANT SELECT ON public.household_members TO authenticated; -- mutasi role/status WAJIB via RPC
GRANT SELECT, INSERT, UPDATE ON public.household_invitations TO authenticated; -- tanpa DELETE
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chores, public.chore_assignments TO authenticated;

-- Tabel finansial & audit: READ-ONLY langsung (tanpa INSERT/UPDATE/DELETE langsung)
GRANT SELECT ON public.expenses, public.expense_shares, public.settlements, public.audit_logs TO authenticated;

-- Aktifkan RLS pada seluruh 11 tabel
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_sensitive_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chore_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 1. profiles (tanpa PII; rekan satu household saja bagi anggota aktif)
CREATE POLICY "profiles_select_self_or_comember" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.household_members hm_me
      JOIN public.household_members hm_other
        ON hm_me.household_id = hm_other.household_id
      WHERE hm_me.user_id = (SELECT auth.uid())
        AND hm_me.status = 'active'
        AND hm_other.user_id = profiles.id
    )
  );

CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- 1b. profile_sensitive_details (STRICT self-only; rekan aktif lewat get_household_member_directory)
CREATE POLICY "psd_select_self" ON public.profile_sensitive_details
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "psd_insert_self" ON public.profile_sensitive_details
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "psd_update_self" ON public.profile_sensitive_details
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 2. households
CREATE POLICY "households_select_member" ON public.households
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(id)));

CREATE POLICY "households_update_admin" ON public.households
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(id)))
  WITH CHECK ((SELECT private.is_household_admin(id)));

-- 3. household_members (READ-ONLY langsung; perubahan role & keluar/nonaktif WAJIB lewat RPC)
CREATE POLICY "hm_select_member" ON public.household_members
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

-- 4. household_invitations (hanya admin; tanpa DELETE permanen — gunakan status='revoked')
CREATE POLICY "inv_select_admin" ON public.household_invitations
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_admin(household_id)));

CREATE POLICY "inv_insert_admin" ON public.household_invitations
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND created_by = (SELECT auth.uid())
  );

CREATE POLICY "inv_update_admin" ON public.household_invitations
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)))
  WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND status IN ('pending', 'revoked')
  );

-- 5-7 & 10. Tabel finansial & audit: READ-ONLY langsung (tanpa INSERT/UPDATE/DELETE langsung)
CREATE POLICY "expenses_select_member" ON public.expenses
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

CREATE POLICY "shares_select_member" ON public.expense_shares
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

CREATE POLICY "settlements_select_member" ON public.settlements
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

CREATE POLICY "audit_logs_select_member" ON public.audit_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

-- 8. chores
CREATE POLICY "chores_select_member" ON public.chores
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

CREATE POLICY "chores_insert_admin" ON public.chores
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND created_by = (SELECT auth.uid())
  );

CREATE POLICY "chores_update_admin" ON public.chores
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)))
  WITH CHECK ((SELECT private.is_household_admin(household_id)));

CREATE POLICY "chores_delete_admin" ON public.chores
  FOR DELETE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)));

-- 9. chore_assignments
CREATE POLICY "chore_assign_select_member" ON public.chore_assignments
  FOR SELECT TO authenticated
  USING ((SELECT private.is_household_member(household_id)));

CREATE POLICY "chore_assign_insert_admin" ON public.chore_assignments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_household_admin(household_id)));

CREATE POLICY "chore_assign_update_assignee_or_admin" ON public.chore_assignments
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_household_member(household_id))
    AND (
      assigned_to = (SELECT auth.uid())
      OR (SELECT private.is_household_admin(household_id))
    )
  )
  WITH CHECK (
    (SELECT private.is_household_member(household_id))
    AND (
      assigned_to = (SELECT auth.uid())
      OR (SELECT private.is_household_admin(household_id))
    )
  );

CREATE POLICY "chore_assign_delete_admin" ON public.chore_assignments
  FOR DELETE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)));
