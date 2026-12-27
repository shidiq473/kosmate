-- Migration: 00002_core_tables_and_constraints.sql
-- KosMate v1.2 — 11 tabel inti dalam urutan linear bebas siklus ALTER TABLE.

-- 1. profiles (identitas dasar publik intra-kos; TANPA PII & TANPA avatar_url pada MVP)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. households (kelompok kos / kontrakan)
CREATE TABLE public.households (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  address TEXT CHECK (address IS NULL OR char_length(address) <= 300),
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta' CHECK (char_length(trim(timezone)) BETWEEN 3 AND 64),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. profile_sensitive_details (RLS self-only; active_household_id tidak bocor ke rekan kos)
CREATE TABLE public.profile_sensitive_details (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  phone TEXT CHECK (phone IS NULL OR char_length(trim(phone)) BETWEEN 8 AND 24),
  payment_info TEXT CHECK (payment_info IS NULL OR char_length(trim(payment_info)) <= 200),
  active_household_id UUID REFERENCES public.households(id) ON DELETE SET NULL,
  phone_visibility public.contact_visibility_type NOT NULL DEFAULT 'private',
  payment_info_visibility public.payment_visibility_type NOT NULL DEFAULT 'household_active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. household_members (M:N pengguna <-> kelompok kos; target composite FK seluruh modul)
CREATE TABLE public.household_members (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role public.household_role NOT NULL DEFAULT 'member',
  status public.member_status NOT NULL DEFAULT 'active',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT household_members_unique UNIQUE (household_id, user_id),
  CONSTRAINT household_members_left_at_check CHECK (
    (status = 'active' AND left_at IS NULL) OR
    (status = 'inactive' AND left_at IS NOT NULL)
  )
);

-- 5. household_invitations (hanya simpan hash SHA-256 kode & token; plaintext tampil sekali)
CREATE TABLE public.household_invitations (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  code_hint TEXT NOT NULL CHECK (char_length(trim(code_hint)) BETWEEN 4 AND 20),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  invited_email TEXT CHECK (invited_email IS NULL OR char_length(trim(invited_email)) BETWEEN 5 AND 254),
  role public.household_role NOT NULL DEFAULT 'member',
  status public.invitation_status NOT NULL DEFAULT 'pending',
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1 AND max_uses <= 50),
  use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0 AND use_count <= max_uses),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  accepted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. expenses (immutable versioned ledger: active | superseded | voided; TANPA DELETE)
CREATE TABLE public.expenses (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 150),
  category public.expense_category NOT NULL DEFAULT 'other',
  amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= private.max_transaction_amount_idr()),
  paid_by UUID NOT NULL,
  split_method public.split_method_type NOT NULL DEFAULT 'equal',
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 1000),
  status public.expense_status NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  root_expense_id UUID NOT NULL,
  amends_expense_id UUID UNIQUE,
  superseded_by_id UUID UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  voided_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  voided_at TIMESTAMPTZ,
  void_reason TEXT CHECK (void_reason IS NULL OR char_length(trim(void_reason)) BETWEEN 3 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expenses_id_household_unique UNIQUE (id, household_id),
  CONSTRAINT expenses_paid_by_member_fk
    FOREIGN KEY (household_id, paid_by)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_root_household_fk
    FOREIGN KEY (root_expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_amends_household_fk
    FOREIGN KEY (amends_expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_superseded_household_fk
    FOREIGN KEY (superseded_by_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_lifecycle_check CHECK (
    (status = 'active' AND voided_at IS NULL AND superseded_by_id IS NULL) OR
    (status = 'superseded' AND voided_at IS NOT NULL AND voided_by IS NOT NULL AND superseded_by_id IS NOT NULL) OR
    (status = 'voided' AND voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL AND superseded_by_id IS NULL)
  )
);

-- 7. expense_shares (immutable per versi expense; TANPA is_paid, UPDATE, maupun DELETE)
CREATE TABLE public.expense_shares (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  expense_id UUID NOT NULL,
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  share_amount BIGINT NOT NULL CHECK (share_amount >= 0 AND share_amount <= private.max_transaction_amount_idr()),
  percentage_bps INTEGER CHECK (percentage_bps IS NULL OR (percentage_bps >= 0 AND percentage_bps <= 10000)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expense_shares_expense_household_fk
    FOREIGN KEY (expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expense_shares_member_fk
    FOREIGN KEY (household_id, user_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT expense_shares_unique_member UNIQUE (expense_id, user_id)
);

-- 8. settlements (satu-satunya ledger pembayaran; mendukung payment, reversal, pengingat & eskalasi)
CREATE TABLE public.settlements (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  entry_type public.settlement_entry_type NOT NULL DEFAULT 'payment',
  reversal_of_id UUID UNIQUE,
  payer_id UUID NOT NULL,
  payee_id UUID NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= private.max_transaction_amount_idr()),
  status public.settlement_status NOT NULL DEFAULT 'pending',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT CHECK (payment_method IS NULL OR char_length(payment_method) <= 50),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  idempotency_key UUID NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR char_length(trim(cancel_reason)) BETWEEN 3 AND 500),
  reversed_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reversed_at TIMESTAMPTZ,
  reversal_reason TEXT CHECK (reversal_reason IS NULL OR char_length(trim(reversal_reason)) BETWEEN 3 AND 500),
  last_reminded_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ,
  escalated_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  escalation_note TEXT CHECK (escalation_note IS NULL OR char_length(trim(escalation_note)) BETWEEN 3 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT settlements_id_household_unique UNIQUE (id, household_id),
  CONSTRAINT settlements_reversal_household_fk
    FOREIGN KEY (reversal_of_id, household_id)
    REFERENCES public.settlements(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_payer_member_fk
    FOREIGN KEY (household_id, payer_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_payee_member_fk
    FOREIGN KEY (household_id, payee_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_distinct_parties CHECK (payer_id <> payee_id),
  CONSTRAINT settlements_entry_type_check CHECK (
    (entry_type = 'payment' AND reversal_of_id IS NULL) OR
    (entry_type = 'reversal' AND reversal_of_id IS NOT NULL AND status = 'completed')
  ),
  CONSTRAINT settlements_status_audit_check CHECK (
    (status = 'pending' AND confirmed_at IS NULL AND cancelled_at IS NULL) OR
    (status = 'completed' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND cancelled_at IS NULL) OR
    (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND confirmed_at IS NULL)
  ),
  CONSTRAINT settlements_escalation_check CHECK (
    (escalated_at IS NULL AND escalated_by IS NULL AND escalation_note IS NULL) OR
    (escalated_at IS NOT NULL AND escalated_by IS NOT NULL AND escalation_note IS NOT NULL)
  )
);

-- 9. chores (definisi master tugas rumah / piket)
CREATE TABLE public.chores (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 120),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  frequency public.chore_frequency NOT NULL DEFAULT 'weekly',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chores_id_household_unique UNIQUE (id, household_id)
);

-- 10. chore_assignments (penjadwalan unik per siklus & riwayat pelaksanaan piket)
CREATE TABLE public.chore_assignments (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  chore_id UUID NOT NULL,
  assigned_to UUID NOT NULL,
  scheduled_date DATE NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status public.chore_status NOT NULL DEFAULT 'pending',
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chore_assignments_chore_household_fk
    FOREIGN KEY (chore_id, household_id)
    REFERENCES public.chores(id, household_id) ON DELETE CASCADE,
  CONSTRAINT chore_assignments_member_fk
    FOREIGN KEY (household_id, assigned_to)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT chore_assignments_unique_cycle UNIQUE (chore_id, scheduled_date),
  CONSTRAINT chore_assignments_completion_check CHECK (
    (status = 'pending' AND completed_at IS NULL) OR
    (status = 'completed' AND completed_at IS NOT NULL)
  )
);

-- 11. audit_logs (append-only; tanpa PII sensitif atau raw token undangan)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (char_length(trim(action)) BETWEEN 3 AND 80),
  entity_type TEXT NOT NULL CHECK (char_length(trim(entity_type)) BETWEEN 2 AND 40),
  entity_id UUID NOT NULL,
  before_state JSONB,
  after_state JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
